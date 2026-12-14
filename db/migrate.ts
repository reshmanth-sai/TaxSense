import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path, { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDbExecutor, SqlExecutor, SqlStatement } from '../services/db/neonClient.js';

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
  executor: SqlExecutor = getDbExecutor()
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

    if (typeof executor.transaction === 'function') {
      await executor.transaction(migrationOps);
    } else {
      for (const op of migrationOps) {
        await executor.query(op.sql, op.params);
      }
    }
    applied.push(file);
  }

  return { applied, skipped };
}

export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (!inSingleQuote && ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (!inSingleQuote && ch === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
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
