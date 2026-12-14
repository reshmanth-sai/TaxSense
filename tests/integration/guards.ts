import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { Redis } from '@upstash/redis';

/**
 * Safety guards for integration tests.
 *
 * Database: tests may only connect to the Neon `hardening-test` branch. Identity
 * is checked twice: the URL's endpoint id must match the expected dev endpoint
 * (and must not be the production endpoint), and the database itself must hold
 * the `_taxsense_branch_identity` marker row, which exists only on that branch.
 *
 * Redis: the Upstash database is shared with the application. Tests get a
 * per-run namespace `tstest:<uuid>-<timestamp>:` and a client that refuses to
 * touch any key outside it. Cleanup deletes exactly the run's keys and asserts
 * none remain. FLUSHDB/FLUSHALL are never exposed.
 */

export class TestSafetyError extends Error {}

function endpointIdOf(url: string): string {
  return new URL(url).hostname.split('.')[0].replace(/-pooler$/, '');
}

export function assertTestDatabaseUrl(url: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const expected = env.TEST_DB_EXPECTED_ENDPOINT;
  const forbidden = env.TEST_DB_FORBIDDEN_ENDPOINT;
  if (!url) throw new TestSafetyError('TEST_DATABASE_URL is not set.');
  if (!expected || !forbidden) {
    throw new TestSafetyError('TEST_DB_EXPECTED_ENDPOINT and TEST_DB_FORBIDDEN_ENDPOINT must both be set.');
  }
  const actual = endpointIdOf(url);
  if (actual === forbidden) {
    throw new TestSafetyError(`Refusing to run: ${actual} is the production endpoint.`);
  }
  if (actual !== expected) {
    throw new TestSafetyError(`Refusing to run: endpoint ${actual} is not the expected test endpoint ${expected}.`);
  }
  return url;
}

export async function assertTestDatabaseIdentity(env: NodeJS.ProcessEnv = process.env) {
  const url = assertTestDatabaseUrl(env.TEST_DATABASE_URL, env);
  const marker = env.TEST_DB_EXPECTED_BRANCH_MARKER;
  if (!marker) throw new TestSafetyError('TEST_DB_EXPECTED_BRANCH_MARKER is not set.');
  const sql = neon(url);
  let rows: Array<{ branch_name: string }>;
  try {
    rows = (await sql`SELECT branch_name FROM _taxsense_branch_identity`) as Array<{ branch_name: string }>;
  } catch {
    throw new TestSafetyError('Branch identity marker table is missing: this is not the test branch.');
  }
  if (!rows.some((r) => r.branch_name === marker)) {
    throw new TestSafetyError(`Branch identity marker "${marker}" not found.`);
  }
  return sql;
}

export interface RedisTestNamespace {
  readonly prefix: string;
  key(suffix: string): string;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  listKeys(): Promise<string[]>;
  cleanup(): Promise<{ deleted: number; remaining: number }>;
}

const MAX_TEST_KEY_TTL_SECONDS = 600;

export function createRedisTestNamespace(env: NodeJS.ProcessEnv = process.env): RedisTestNamespace {
  const root = env.TEST_REDIS_NAMESPACE_ROOT;
  if (root !== 'tstest:') {
    throw new TestSafetyError('TEST_REDIS_NAMESPACE_ROOT must be exactly "tstest:".');
  }
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new TestSafetyError('Upstash credentials are not configured.');

  const prefix = `${root}${crypto.randomUUID()}-${Date.now()}:`;
  // Raw strings in, raw strings out: the SDK's default JSON auto-deserialisation
  // would turn "1" into 1 and hide type bugs.
  const redis = new Redis({ url, token, automaticDeserialization: false });

  const assertOwned = (key: string) => {
    if (!key.startsWith(prefix) || key.length === prefix.length) {
      throw new TestSafetyError(`Refusing to touch key outside this run's namespace: ${key}`);
    }
  };

  const listKeys = async () => {
    const found: string[] = [];
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, { match: `${prefix}*`, count: 200 });
      cursor = String(next);
      for (const k of keys) {
        assertOwned(k);
        found.push(k);
      }
    } while (cursor !== '0');
    return found;
  };

  return {
    prefix,
    key: (suffix: string) => `${prefix}${suffix}`,
    async set(key, value, ttlSeconds = 120) {
      assertOwned(key);
      const ttl = Math.min(MAX_TEST_KEY_TTL_SECONDS, Math.max(1, Math.ceil(ttlSeconds)));
      await redis.set(key, value, { ex: ttl });
    },
    async get(key) {
      assertOwned(key);
      return (await redis.get<string>(key)) ?? null;
    },
    async getdel(key) {
      assertOwned(key);
      return (await redis.getdel<string>(key)) ?? null;
    },
    listKeys,
    async cleanup() {
      const keys = await listKeys();
      if (keys.length > 0) await redis.del(...keys);
      const remaining = (await listKeys()).length;
      return { deleted: keys.length, remaining };
    },
  };
}
