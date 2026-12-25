import { neon, NeonQueryFunction } from '@neondatabase/serverless';
import dotenv from 'dotenv';
import { logEvent } from '../log.js';

dotenv.config();

/**
 * Minimal parameterized SQL query interface so repositories and endpoints
 * work identically with Neon's serverless HTTP driver in production and
 * deterministic mock executors in tests.
 */
export interface SqlStatement {
  sql: string;
  params?: unknown[];
}

export interface SqlExecutor {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  transaction(statements: SqlStatement[]): Promise<unknown[][]>;
}

export class DatabaseNotConfiguredError extends Error {
  readonly status = 503;
  readonly category = 'DB_NOT_CONFIGURED';

  constructor(message = 'Database persistence service is not configured.') {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

export class DatabaseUnavailableError extends Error {
  readonly status = 503;
  readonly category = 'DB_UNAVAILABLE';

  constructor(message = 'Database service is temporarily unavailable.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

/** SQLSTATE 22023 from public.taxsense_login: the Google profile failed the database's shape checks. */
export class InvalidLoginInputError extends Error {
  readonly status = 400;
  readonly category = 'INVALID_LOGIN_INPUT';

  constructor(message = 'Google account details were rejected.') {
    super(message);
    this.name = 'InvalidLoginInputError';
  }
}

/** SQLSTATE 42501, or a runtime role that could bypass RLS: a deployment or code bug, not an outage. */
export class DatabasePermissionError extends Error {
  readonly status = 500;
  readonly category = 'DB_PERMISSION';

  constructor(message = 'Database permission denied.') {
    super(message);
    this.name = 'DatabasePermissionError';
  }
}

function mapDbError(err: any, fallback: string): Error {
  if (err instanceof DatabaseNotConfiguredError || err instanceof DatabasePermissionError) return err;
  if (err?.code === '22023') return new InvalidLoginInputError();
  if (err?.code === '42501') {
    logEvent('error', 'Database permission denied (bug, not outage)', { errorMessage: err?.message });
    return new DatabasePermissionError();
  }
  return new DatabaseUnavailableError(err?.message || fallback);
}

let cachedUrl: string | null = null;
let cachedExecutor: SqlExecutor | null = null;
let testExecutorOverride: SqlExecutor | null = null;

/**
 * The runtime connects as the least-privilege `taxsense_app` login (APP_DATABASE_URL),
 * which is subject to RLS. DATABASE_URL (the owner) is for migrations only.
 */
export function isDatabaseConfigured(): boolean {
  if (testExecutorOverride) return true;
  return Boolean(process.env.APP_DATABASE_URL && process.env.APP_DATABASE_URL.trim().length > 0);
}

/**
 * Pooling and Vercel serverless guidance:
 * Uses `@neondatabase/serverless`'s HTTP `neon()` driver, which executes SQL over
 * stateless HTTPS requests through Neon's built-in proxy rather than opening
 * per-isolate TCP connection pools. Always configure the URLs with Neon's
 * pooled endpoint (`-pooler` hostname, `sslmode=require`) if any tooling or
 * WebSocket `Pool` is later introduced.
 *
 * checkRole: before the first statement, refuse to run if the login is a superuser
 * or has BYPASSRLS, since RLS would then protect nothing.
 */
export function createDbExecutor(databaseUrl: string, options: { checkRole?: boolean } = {}): SqlExecutor {
  const client: NeonQueryFunction<false, false> = neon(databaseUrl);
  let roleChecked: Promise<void> | null = null;
  const ensureRole = () => {
    if (!options.checkRole) return Promise.resolve();
    roleChecked ??= (async () => {
      let row: { rolsuper: boolean; rolbypassrls: boolean } | undefined;
      try {
        [row] = (await client.query(
          'SELECT r.rolsuper, r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname = current_user'
        )) as Array<{ rolsuper: boolean; rolbypassrls: boolean }>;
      } catch (err: any) {
        roleChecked = null; // a network blip must not disable the database for this instance
        throw mapDbError(err, 'Database role check failed.');
      }
      if (!row || row.rolsuper || row.rolbypassrls) {
        logEvent('error', 'Refusing database role that bypasses RLS');
        throw new DatabasePermissionError('Runtime database role bypasses row-level security.');
      }
    })();
    return roleChecked;
  };

  return {
    async query<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
      await ensureRole();
      try {
        const rows = await client.query(sql, params);
        return (rows ?? []) as T[];
      } catch (err: any) {
        throw mapDbError(err, 'Database query failed.');
      }
    },
    async transaction(statements: SqlStatement[]): Promise<unknown[][]> {
      if (statements.length === 0) return [];
      await ensureRole();
      try {
        const results = await client.transaction((txn) =>
          statements.map((stmt) => txn.query(stmt.sql, stmt.params ?? []))
        );
        return results as unknown[][];
      } catch (err: any) {
        throw mapDbError(err, 'Database transaction failed.');
      }
    },
  };
}

/** Runtime executor: the least-privilege app login, role-checked. */
export function getDbExecutor(): SqlExecutor {
  if (testExecutorOverride) {
    return testExecutorOverride;
  }

  const databaseUrl = process.env.APP_DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new DatabaseNotConfiguredError();
  }

  if (!cachedExecutor || cachedUrl !== databaseUrl) {
    cachedExecutor = createDbExecutor(databaseUrl, { checkRole: true });
    cachedUrl = databaseUrl;
  }
  return cachedExecutor;
}

export async function pingDatabase(): Promise<void> {
  await getDbExecutor().query('SELECT 1');
}

export function setDbExecutorForTests(executor: SqlExecutor | null): void {
  testExecutorOverride = executor;
}

export function resetDbClientForTests(): void {
  testExecutorOverride = null;
  cachedExecutor = null;
  cachedUrl = null;
}
