import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path, { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbExecutor, DatabaseNotConfiguredError, SqlExecutor, SqlStatement } from '../services/db/neonClient.js';

// Migrations run as the owner (DATABASE_URL); the app itself uses the least-privilege APP_DATABASE_URL.
function getOwnerExecutor(): SqlExecutor {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new DatabaseNotConfiguredError('DATABASE_URL (owner) is required to run migrations.');
  return createDbExecutor(url);
}

function resolveDefaultMigrationsDir(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const adjacentDir = resolve(moduleDir, 'migrations');
  if (existsSync(adjacentDir)) {
    return adjacentDir;
  }
  return join(process.cwd(), 'db', 'migrations');
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Applies SQL migrations in lexical order and records applied versions in
 * `schema_migrations`.
 */
export async function runMigrations(
  migrationsDir = resolveDefaultMigrationsDir(),
  executor: SqlExecutor = getOwnerExecutor()
): Promise<MigrationResult> {
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  await executor.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`
  );

  const existing = await executor.query<{ version: string }>('SELECT version FROM schema_migrations');
  const alreadyApplied = new Set(existing.map((row) => row.version));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    if (alreadyApplied.has(file)) {
      skipped.push(file);
      continue;
    }

    const sql = readFileSync(join(migrationsDir, file), 'utf8').trim();
    const statements = sql.length > 0 ? splitSqlStatements(sql) : [];
    const migrationOps: SqlStatement[] = [
      ...statements.map((stmt): SqlStatement => ({ sql: stmt })),
      {
        sql: 'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
        params: [file],
      },
    ];

    await executor.transaction(migrationOps);
    applied.push(file);
  }

  return { applied, skipped };
}

const DOLLAR_TAG_RE = /\$(?:[\p{L}_][\p{L}0-9_]*)?\$/uy;
const IDENT_CHAR_RE = /[\p{L}\p{N}_$]/u;

function needsCommentSeparator(prev: string, next: string): boolean {
  if (IDENT_CHAR_RE.test(prev) && IDENT_CHAR_RE.test(next)) return true;
  if ((prev === 'E' || prev === 'e') && next === "'") return true;
  return (
    (prev === '-' && next === '-') ||
    (prev === '/' && next === '*') ||
    (prev === '*' && next === '/') ||
    (prev === "'" && next === "'") ||
    (prev === '"' && next === '"')
  );
}

/**
 * Splits a PostgreSQL migration script into trimmed, non-empty SQL statements.
 * Respects PostgreSQL dollar-quoted bodies, nested block comments, line comments,
 * single-quoted strings (including E'...' escapes), and double-quoted identifiers.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inEscapeString = false;
  let inDoubleQuote = false;
  let inLineComment = false;
  let blockCommentDepth = 0;
  let skippedComment = false;

  const pushStatement = () => {
    const trimmed = current.trim();
    if (trimmed.length > 0) statements.push(trimmed);
    current = '';
    skippedComment = false;
  };

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (blockCommentDepth > 0) {
      if (ch === '/' && next === '*') {
        blockCommentDepth++;
        i++;
      } else if (ch === '*' && next === '/') {
        blockCommentDepth--;
        i++;
      }
      continue;
    }

    if (inSingleQuote) {
      if (inEscapeString && ch === '\\' && i + 1 < sql.length) {
        current += ch + next;
        i++;
        continue;
      }
      current += ch;
      if (ch === "'" && next === "'") {
        current += next;
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
        inEscapeString = false;
      }
      continue;
    }

    if (inDoubleQuote) {
      current += ch;
      if (ch === '"' && next === '"') {
        current += next;
        i++;
      } else if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      skippedComment = true;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      blockCommentDepth = 1;
      skippedComment = true;
      i++;
      continue;
    }

    if (ch === ';') {
      pushStatement();
      continue;
    }

    if (/\s/.test(ch)) {
      skippedComment = false;
      current += ch;
      continue;
    }

    // Keep adjacent tokens separated when a comment bridged them without whitespace.
    if (skippedComment) {
      if (current.length > 0 && needsCommentSeparator(current[current.length - 1], ch)) {
        current += ' ';
      }
      skippedComment = false;
    }

    if (ch === "'") {
      const prev = i > 0 ? sql[i - 1] : '';
      const beforePrev = i > 1 ? sql[i - 2] : '';
      inEscapeString = (prev === 'E' || prev === 'e') && (i === 1 || !IDENT_CHAR_RE.test(beforePrev));
      inSingleQuote = true;
      current += ch;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = true;
      current += ch;
      continue;
    }

    if (ch === '$') {
      if (next !== undefined && next >= '0' && next <= '9') {
        // Positional parameter ($1, $2, ...), not a dollar-quote delimiter.
        current += ch;
        while (i + 1 < sql.length && sql[i + 1] >= '0' && sql[i + 1] <= '9') {
          i++;
          current += sql[i];
        }
        continue;
      }

      DOLLAR_TAG_RE.lastIndex = i;
      const tagMatch = DOLLAR_TAG_RE.exec(sql);
      if (tagMatch) {
        const tag = tagMatch[0];
        const closeIdx = sql.indexOf(tag, i + tag.length);
        if (closeIdx === -1) {
          current += sql.slice(i);
          break;
        }
        current += sql.slice(i, closeIdx + tag.length);
        i = closeIdx + tag.length - 1;
        continue;
      }
    }

    current += ch;
  }

  pushStatement();
  return statements;
}

const isMainExecution =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMainExecution) {
  runMigrations()
    .then((result) => {
      console.log('Migrations complete:', JSON.stringify(result));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err?.message || err);
      process.exit(1);
    });
}
