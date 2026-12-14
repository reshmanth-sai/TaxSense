import { neon, NeonQueryFunction } from '@neondatabase/serverless';
import dotenv from 'dotenv';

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
  transaction?(statements: SqlStatement[]): Promise<unknown[][]>;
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

let cachedUrl: string | null = null;
let cachedNeonClient: NeonQueryFunction<false, false> | null = null;
let testExecutorOverride: SqlExecutor | null = null;

export function isDatabaseConfigured(): boolean {
  if (testExecutorOverride) return true;
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

/**
 * Pooling and Vercel serverless guidance:
 * Uses `@neondatabase/serverless`'s HTTP `neon()` driver, which executes SQL over
 * stateless HTTPS requests through Neon's built-in proxy rather than opening
 * per-isolate TCP connection pools. Always configure `DATABASE_URL` with Neon's
 * pooled endpoint (`-pooler` hostname, `sslmode=require`) if any tooling or
 * WebSocket `Pool` is later introduced.
 */
export function getDbExecutor(): SqlExecutor {
  if (testExecutorOverride) {
    return testExecutorOverride;
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new DatabaseNotConfiguredError();
  }

  if (!cachedNeonClient || cachedUrl !== databaseUrl) {
    cachedNeonClient = neon(databaseUrl);
    cachedUrl = databaseUrl;
  }

  const client = cachedNeonClient;

  return {
    async query<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
      try {
        const rows = await client.query(sql, params);
        return (rows ?? []) as T[];
      } catch (err: any) {
        if (err instanceof DatabaseNotConfiguredError) {
          throw err;
        }
        throw new DatabaseUnavailableError(err?.message || 'Database query failed.');
      }
    },
    async transaction(statements: SqlStatement[]): Promise<unknown[][]> {
      if (statements.length === 0) return [];
      try {
        const results = await client.transaction((txn) =>
          statements.map((stmt) => txn.query(stmt.sql, stmt.params ?? []))
        );
        return results as unknown[][];
      } catch (err: any) {
        if (err instanceof DatabaseNotConfiguredError) {
          throw err;
        }
        throw new DatabaseUnavailableError(err?.message || 'Database transaction failed.');
      }
    },
  };
}

export function setDbExecutorForTests(executor: SqlExecutor | null): void {
  testExecutorOverride = executor;
}

export function resetDbClientForTests(): void {
  testExecutorOverride = null;
  cachedNeonClient = null;
  cachedUrl = null;
}
