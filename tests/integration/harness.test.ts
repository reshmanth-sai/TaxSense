import { afterAll, describe, expect, it } from 'vitest';
import {
  assertTestDatabaseIdentity,
  assertTestDatabaseUrl,
  createRedisTestNamespace,
  TestSafetyError,
} from './guards';

describe('database guard', () => {
  const env = {
    TEST_DB_EXPECTED_ENDPOINT: 'ep-holy-night-biiolezu',
    TEST_DB_FORBIDDEN_ENDPOINT: 'ep-quiet-bonus-bi1qh0zr',
  } as NodeJS.ProcessEnv;

  it('rejects the production endpoint, pooled or direct', () => {
    expect(() => assertTestDatabaseUrl('postgres://u:p@ep-quiet-bonus-bi1qh0zr-pooler.c-5.example/neondb', env)).toThrow(TestSafetyError);
    expect(() => assertTestDatabaseUrl('postgres://u:p@ep-quiet-bonus-bi1qh0zr.c-5.example/neondb', env)).toThrow(TestSafetyError);
  });

  it('rejects any endpoint that is not the expected test endpoint', () => {
    expect(() => assertTestDatabaseUrl('postgres://u:p@ep-some-other-123.c-5.example/neondb', env)).toThrow(TestSafetyError);
  });

  it('rejects a missing URL or missing guard configuration', () => {
    expect(() => assertTestDatabaseUrl(undefined, env)).toThrow(TestSafetyError);
    expect(() => assertTestDatabaseUrl('postgres://u:p@ep-holy-night-biiolezu.c-5.example/neondb', {} as NodeJS.ProcessEnv)).toThrow(TestSafetyError);
  });

  it('accepts the test endpoint', () => {
    expect(assertTestDatabaseUrl('postgres://u:p@ep-holy-night-biiolezu-pooler.c-5.example/neondb', env)).toContain('ep-holy-night-biiolezu');
  });

  it('confirms the live test branch through its identity marker', async () => {
    const sql = await assertTestDatabaseIdentity();
    const rows = (await sql`SELECT current_database() AS db`) as Array<{ db: string }>;
    expect(rows[0].db).toBe('neondb');
  });
});

describe('redis namespace guard', () => {
  const ns = createRedisTestNamespace();

  afterAll(async () => {
    const result = await ns.cleanup();
    expect(result.remaining).toBe(0);
  });

  it('uses a unique tstest: namespace per run', () => {
    const other = createRedisTestNamespace();
    expect(ns.prefix.startsWith('tstest:')).toBe(true);
    expect(other.prefix).not.toBe(ns.prefix);
  });

  it('refuses application keys and keys from other namespaces', async () => {
    await expect(ns.set('taxsense:rl:auth:someone', 'x')).rejects.toThrow(TestSafetyError);
    await expect(ns.get('tstest:another-run:key')).rejects.toThrow(TestSafetyError);
    await expect(ns.getdel(ns.prefix)).rejects.toThrow(TestSafetyError);
  });

  it('round-trips, consumes atomically, and cleans up to zero keys', async () => {
    await ns.set(ns.key('a'), '1', 60);
    await ns.set(ns.key('b'), '2', 60);
    expect(await ns.get(ns.key('a'))).toBe('1');
    expect(await ns.getdel(ns.key('b'))).toBe('2');
    expect(await ns.getdel(ns.key('b'))).toBeNull();
    expect((await ns.listKeys()).sort()).toEqual([ns.key('a')]);
    const result = await ns.cleanup();
    expect(result).toEqual({ deleted: 1, remaining: 0 });
  });
});
