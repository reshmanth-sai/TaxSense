import crypto from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { runMigrations } from '../../db/migrate';
import { createDbExecutor } from '../../services/db/neonClient';
import { assertTestDatabaseIdentity, assertTestDatabaseUrl } from './guards';

/**
 * Runs the real db/migrations on a throwaway database on the hardening-test
 * branch, starting where production is: only 001 applied, with data in it.
 * Roles are shared by the whole branch, so CREATE ROLE itself is not exercised
 * when taxsense_owner and taxsense_app already exist.
 */

const scratchDb = `tstest_migrate_${crypto.randomUUID().slice(0, 8)}`;
const onScratch = (url: string) => {
  const u = new URL(url);
  u.pathname = `/${scratchDb}`;
  return u.toString();
};
const ownerUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
const appUrl = assertTestDatabaseUrl(process.env.TEST_APP_DATABASE_URL);
const main = neon(ownerUrl);
const scratch = neon(onScratch(ownerUrl));
const app = neon(onScratch(appUrl));

const all = readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).sort();
const hex = () => crypto.randomBytes(32).toString('hex');

// Everything the migrations control, one text line per fact.
const SNAPSHOT = `
  WITH rel AS (
    SELECT c.* FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'i') AND c.relname NOT LIKE '\\_taxsense\\_branch%'
  )
  SELECT format('rel %s owner=%s rls=%s force=%s', relname, relowner::regrole, relrowsecurity, relforcerowsecurity) AS line FROM rel
  UNION ALL SELECT format('acl %s %s %s', r.relname, a.grantee::regrole, a.privilege_type) FROM rel r, aclexplode(r.relacl) a
  UNION ALL SELECT format('column %s.%s %s notnull=%s default=%s', r.relname, t.attname, format_type(t.atttypid, t.atttypmod), t.attnotnull, pg_get_expr(d.adbin, d.adrelid))
    FROM rel r JOIN pg_attribute t ON t.attrelid = r.oid AND t.attnum > 0 AND NOT t.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = r.oid AND d.adnum = t.attnum WHERE r.relkind = 'r'
  UNION ALL SELECT format('column acl %s.%s %s %s', r.relname, t.attname, a.grantee::regrole, a.privilege_type)
    FROM rel r JOIN pg_attribute t ON t.attrelid = r.oid, aclexplode(t.attacl) a
  UNION ALL SELECT format('constraint %s %s', conname, pg_get_constraintdef(oid)) FROM pg_constraint WHERE conrelid IN (SELECT oid FROM rel)
  UNION ALL SELECT format('index %s', indexdef) FROM pg_indexes WHERE schemaname = 'public' AND tablename NOT LIKE '\\_taxsense\\_branch%'
  UNION ALL SELECT format('policy %s %s %s %s %s %s', tablename, policyname, roles, cmd, qual, with_check) FROM pg_policies WHERE schemaname = 'public'
  UNION ALL SELECT format('function owner=%s %s', p.proowner::regrole, pg_get_functiondef(p.oid)) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'taxsense%'
  UNION ALL SELECT format('function acl %s %s', p.proname, a.grantee::regrole) FROM pg_proc p, aclexplode(p.proacl) a
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'taxsense%'
  UNION ALL SELECT format('schema acl %s %s', a.grantee::regrole, a.privilege_type) FROM pg_namespace n, aclexplode(n.nspacl) a WHERE n.nspname = 'public'
  UNION ALL SELECT format('database acl %s %s', a.grantee::regrole, a.privilege_type) FROM pg_database d, aclexplode(d.datacl) a
    WHERE d.datname = current_database() AND a.grantee IN (0, 'taxsense_app'::regrole, 'taxsense_owner'::regrole)
  UNION ALL SELECT format('default acl %s %s %s', x.defaclrole::regrole, x.defaclobjtype, x.defaclacl) FROM pg_default_acl x WHERE x.defaclrole = 'taxsense_owner'::regrole
  UNION ALL SELECT format('role setting %s', s.setconfig) FROM pg_db_role_setting s
    WHERE s.setrole = 'taxsense_app'::regrole AND s.setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
  ORDER BY 1`;
const snapshot = async (sql: typeof main) => ((await sql.query(SNAPSHOT)) as Array<{ line: string }>).map((r) => r.line);

let created = false;
let userId: string;
let first: Awaited<ReturnType<typeof runMigrations>>;

beforeAll(async () => {
  await assertTestDatabaseIdentity();
  await main.query(`CREATE DATABASE ${scratchDb}`);
  created = true;

  const only001 = mkdtempSync(join(tmpdir(), 'tstest-migrations-'));
  try {
    copyFileSync(`db/migrations/${all[0]}`, join(only001, all[0]));
    await runMigrations(only001, createDbExecutor(onScratch(ownerUrl)));
  } finally {
    rmSync(only001, { recursive: true });
  }
  [{ id: userId }] = (await scratch.query(
    `INSERT INTO users (google_sub, email) VALUES ('before', 'before@test.invalid') RETURNING id`
  )) as Array<{ id: string }>;
  await scratch.query(`INSERT INTO tax_workspaces (user_id, workspace_data) VALUES ($1, '{"kept":true}')`, [userId]);

  first = await runMigrations(undefined, createDbExecutor(onScratch(ownerUrl)));
});

afterAll(async () => {
  if (created) await main.query(`DROP DATABASE ${scratchDb} WITH (FORCE)`);
});

describe('db/migrations from a production-like start', () => {
  it('applies every pending file once and records it', async () => {
    expect(first).toEqual({ applied: all.slice(1), skipped: [all[0]] });
    expect(await runMigrations(undefined, createDbExecutor(onScratch(ownerUrl)))).toEqual({ applied: [], skipped: all });
  });

  it('keeps existing data', async () => {
    expect(await scratch.query('SELECT user_id, workspace_data, version FROM tax_workspaces')).toEqual([
      { user_id: userId, workspace_data: { kept: true }, version: 1 },
    ]);
  });

  it('ends in the same state as the main test database', async () => {
    const got = await snapshot(scratch);
    expect(got.length).toBeGreaterThan(50);
    expect(got).toEqual(await snapshot(main));
  });

  it('has an index the account clean-up can use instead of reading every user', async () => {
    const [, plan] = await scratch.transaction([
      // The test table is tiny, so the planner would otherwise read it whole.
      scratch.query('SET LOCAL enable_seqscan = off'),
      scratch.query(`EXPLAIN SELECT 1 FROM public.users
        WHERE last_login_at < now() - interval '24 months'
          AND deletion_warned_at > last_login_at
          AND deletion_warned_at < now() - interval '30 days'`),
    ]);
    expect(JSON.stringify(plan)).toContain('idx_users_cleanup');
  });

  it('lets the app role sign in, save and delete, and nothing outside its own rows', async () => {
    const token = hex();
    const [login] = (await app.query('SELECT * FROM public.taxsense_login($1, $2, NULL, NULL, $3, NULL)', [
      'after', 'after@test.invalid', token,
    ])) as Array<{ user_id: string; session_id: string }>;
    expect(await app.query('SELECT user_id FROM public.taxsense_find_and_touch_session($1)', [token])).toEqual([
      { user_id: login.user_id },
    ]);
    const [, , updated, visible] = await app.transaction([
      app.query("SELECT pg_catalog.set_config('app.user_id', $1, true)", [login.user_id]),
      app.query(`INSERT INTO public.tax_workspaces (user_id, workspace_data) VALUES ($1, '{}')`, [login.user_id]),
      app.query('UPDATE public.tax_workspaces SET version = version + 1 RETURNING version'),
      app.query('SELECT user_id FROM public.tax_workspaces'),
    ]);
    expect(updated).toEqual([{ version: 2 }]);
    expect(visible).toEqual([{ user_id: login.user_id }]);
    await expect(app.query('SELECT * FROM public.users')).rejects.toMatchObject({ code: '42501' });
    expect(await app.query('SELECT public.taxsense_delete_account($1, $2) AS gone', [login.session_id, login.user_id])).toEqual([{ gone: true }]);
  });
});
