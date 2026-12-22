import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { assertTestDatabaseIdentity, assertTestDatabaseUrl } from './guards';

/**
 * Proofs for db/proposed/002 + 003 (rev 2) + 004 (rev 3, login option B) on the
 * Neon hardening-test branch. Test ids follow the independent reviews (R1 Claude
 * architect, R2 and R3 Gemini).
 *
 *   owner = neondb_owner on the test branch (TEST_DATABASE_URL)
 *   app   = taxsense_app on the test branch (TEST_APP_DATABASE_URL)
 *
 * All rows are synthetic, keyed by a per-run id, and removed in afterAll.
 * T11 (rewritten AuthRepository against the branch) is post-checkpoint work.
 */

const run = crypto.randomUUID().slice(0, 8);
const A = crypto.randomUUID();
const B = crypto.randomUUID();
const C = crypto.randomUUID();
const hash = (label: string) => `tstest-${run}-${label}-${crypto.randomBytes(8).toString('hex')}`;
const HASH_A = hash('A');
const HASH_B = hash('B');
const HASH_REVOKED = hash('revoked');
const HASH_EXPIRED = hash('expired');
// Real-shaped token hash (sha256 hex), as api/auth/google.ts produces.
const hexHash = () => crypto.randomBytes(32).toString('hex');

const ownerUrl = process.env.TEST_DATABASE_URL!;
const appUrl = assertTestDatabaseUrl(process.env.TEST_APP_DATABASE_URL);
const owner = neon(ownerUrl);
const app = neon(appUrl);

type Sql = ReturnType<typeof neon>;

async function inContext(sql: Sql, uid: string, statements: Array<[string, unknown[]?]>) {
  const results = await sql.transaction([
    sql.query("SELECT pg_catalog.set_config('app.user_id', $1, true)", [uid]),
    ...statements.map(([text, params]) => sql.query(text, params ?? [])),
  ]);
  return results.slice(1) as Array<Array<Record<string, unknown>>>;
}

const denied = { code: '42501' };

beforeAll(async () => {
  await assertTestDatabaseIdentity();
  const [who] = (await app`SELECT current_user AS u`) as Array<{ u: string }>;
  expect(who.u).toBe('taxsense_app');

  await owner.transaction([
    owner.query(
      `INSERT INTO public.users (id, google_sub, email) VALUES
        ($1, $4, 'a@test.invalid'), ($2, $5, 'b@test.invalid'), ($3, $6, 'c@test.invalid')`,
      [A, B, C, `tstest-${run}-subA`, `tstest-${run}-subB`, `tstest-${run}-subC`]
    ),
    owner.query(
      `INSERT INTO public.user_sessions (user_id, token_hash, expires_at, revoked_at, last_seen_at) VALUES
        ($1, $3, now() + interval '1 day', NULL, now() - interval '10 minutes'),
        ($2, $4, now() + interval '1 day', NULL, now()),
        ($1, $5, now() + interval '1 day', now(), now()),
        ($1, $6, now() - interval '1 minute', NULL, now())`,
      [A, B, HASH_A, HASH_B, HASH_REVOKED, HASH_EXPIRED]
    ),
    owner.query(
      `INSERT INTO public.tax_workspaces (user_id, workspace_data) VALUES
        ($1, '{"owner":"A"}'), ($2, '{"owner":"B"}'), ($3, '{"owner":"C"}')`,
      [A, B, C]
    ),
  ]);
});

afterAll(async () => {
  await owner.query('DELETE FROM public.users WHERE id = ANY($1::uuid[])', [[A, B, C]]);
  await owner.query(`DELETE FROM public.users WHERE google_sub LIKE $1`, [`tstest-${run}-%`]);
  const [left] = (await owner.query(
    `SELECT (SELECT count(*) FROM public.users WHERE google_sub LIKE $1)::int AS users,
            (SELECT count(*) FROM public.user_sessions WHERE token_hash LIKE $2)::int AS sessions`,
    [`tstest-${run}-%`, `tstest-${run}-%`]
  )) as Array<{ users: number; sessions: number }>;
  expect(left).toEqual({ users: 0, sessions: 0 });
});

describe('T0 roles, ownership and function configuration', () => {
  it('taxsense_app has no dangerous attributes and no memberships', async () => {
    const [r] = (await owner`
      SELECT rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolinherit, rolcanlogin
      FROM pg_roles WHERE rolname = 'taxsense_app'`) as Array<Record<string, boolean>>;
    expect(r).toEqual({
      rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false,
      rolbypassrls: false, rolinherit: false, rolcanlogin: true,
    });
    const [m] = (await owner`SELECT count(*)::int AS n FROM pg_auth_members WHERE member = 'taxsense_app'::regrole`) as Array<{ n: number }>;
    expect(m.n).toBe(0);
  });

  it('only neondb_owner is a member of taxsense_owner: can SET, never INHERITs', async () => {
    // PG16+ adds an automatic creator grant (ADMIN, no SET, no INHERIT) next to
    // the explicit SET grant from 002, so expect up to two rows, both neondb_owner.
    const rows = (await owner`
      SELECT member::regrole::text AS member, inherit_option, set_option
      FROM pg_auth_members WHERE roleid = 'taxsense_owner'::regrole`) as Array<{ member: string; inherit_option: boolean; set_option: boolean }>;
    expect(new Set(rows.map((r) => r.member))).toEqual(new Set(['neondb_owner']));
    expect(rows.some((r) => r.inherit_option)).toBe(false);
    expect(rows.some((r) => r.set_option)).toBe(true);
  });

  it('tables are owned by taxsense_owner with RLS enabled, not forced', async () => {
    const rows = await owner`
      SELECT relname, relowner::regrole::text AS owner, relrowsecurity, relforcerowsecurity
      FROM pg_class WHERE relname IN ('users', 'user_sessions', 'tax_workspaces') AND relnamespace = 'public'::regnamespace
      ORDER BY relname`;
    for (const row of rows) {
      expect(row).toMatchObject({ owner: 'taxsense_owner', relrowsecurity: true, relforcerowsecurity: false });
    }
    expect(rows).toHaveLength(3);
  });

  it('definer functions are owner-owned, pinned search_path, no PUBLIC execute', async () => {
    const rows = (await owner`
      SELECT proname, proowner::regrole::text AS owner, prosecdef, proconfig, proacl::text[] AS acl
      FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'taxsense_%'
      ORDER BY proname`) as Array<{ proname: string; owner: string; prosecdef: boolean; proconfig: string[]; acl: string[] }>;
    expect(rows.map((r) => r.proname)).toEqual([
      'taxsense_cleanup', 'taxsense_current_user_id', 'taxsense_delete_account', 'taxsense_find_and_touch_session', 'taxsense_login',
    ]);
    for (const r of rows) {
      expect(r.owner).toBe('taxsense_owner');
      expect(r.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
      expect(r.acl.some((entry) => entry.startsWith('='))).toBe(false);
      expect(r.acl.some((entry) => entry.startsWith('taxsense_app=X/'))).toBe(true);
    }
    expect(rows.find((r) => r.proname === 'taxsense_current_user_id')!.prosecdef).toBe(false);
    expect(rows.filter((r) => r.prosecdef).map((r) => r.proname)).toEqual([
      'taxsense_cleanup', 'taxsense_delete_account', 'taxsense_find_and_touch_session', 'taxsense_login',
    ]);
  });
});

describe('T1 no context fails closed', () => {
  it('reads return zero rows', async () => {
    const [r] = (await app`SELECT count(*)::int AS n FROM public.tax_workspaces`) as Array<{ n: number }>;
    expect(r.n).toBe(0);
  });

  it('writes violate the policy', async () => {
    await expect(
      app.query(`INSERT INTO public.tax_workspaces (user_id, workspace_data) VALUES ($1, '{}')`, [A])
    ).rejects.toMatchObject({ ...denied, message: expect.stringContaining('row-level security') });
  });
});

describe('T2 context is transaction-scoped', () => {
  it('sees only the context user, and nothing afterwards', async () => {
    const [rows] = await inContext(app, A, [['SELECT user_id::text AS u FROM public.tax_workspaces']]);
    expect(rows).toEqual([{ u: A }]);
    const [after] = (await app`SELECT current_setting('app.user_id', true) AS v`) as Array<{ v: string | null }>;
    expect(after.v === null || after.v === '').toBe(true);
    const [r] = (await app`SELECT count(*)::int AS n FROM public.tax_workspaces`) as Array<{ n: number }>;
    expect(r.n).toBe(0);
  });
});

describe('T3 cross-user writes are blocked', () => {
  it('cannot move a row to another user (user_id is not updatable)', async () => {
    await expect(
      inContext(app, A, [['UPDATE public.tax_workspaces SET user_id = $1 WHERE user_id = $2', [B, A]]])
    ).rejects.toMatchObject(denied);
  });

  it("update and delete of another user's row affect zero rows", async () => {
    const [upd, del] = await inContext(app, A, [
      [`UPDATE public.tax_workspaces SET workspace_data = '{}' WHERE user_id = $1 RETURNING user_id`, [B]],
      ['DELETE FROM public.tax_workspaces WHERE user_id = $1 RETURNING user_id', [B]],
    ]);
    expect(upd).toHaveLength(0);
    expect(del).toHaveLength(0);
    const [still] = (await owner.query('SELECT workspace_data FROM public.tax_workspaces WHERE user_id = $1', [B])) as Array<{ workspace_data: unknown }>;
    expect(still.workspace_data).toEqual({ owner: 'B' });
  });

  it('cannot insert a session for anyone (rev 3), or a workspace for another user', async () => {
    for (const target of [B, A]) {
      await expect(
        inContext(app, A, [[
          "INSERT INTO public.user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
          [target, hash('forged')],
        ]])
      ).rejects.toMatchObject({ ...denied, message: expect.stringContaining('permission denied') });
    }
    await expect(
      inContext(app, A, [[`INSERT INTO public.tax_workspaces (user_id, assessment_year, workspace_data) VALUES ($1, '2030-31', '{}')`, [B]]])
    ).rejects.toMatchObject(denied);
  });

  it('can still do its own work', async () => {
    const [ins, upd] = await inContext(app, A, [
      [`INSERT INTO public.tax_workspaces (user_id, assessment_year, workspace_data) VALUES ($1, '2030-31', '{"x":1}') RETURNING user_id::text AS u`, [A]],
      [`UPDATE public.tax_workspaces SET workspace_data = '{"x":2}', updated_at = now() WHERE user_id = $1 AND assessment_year = '2030-31' RETURNING workspace_data`, [A]],
    ]);
    expect(ins).toEqual([{ u: A }]);
    expect(upd).toEqual([{ workspace_data: { x: 2 } }]);
  });
});

describe('T4 malformed and empty context fail closed with zero rows', () => {
  for (const value of ['not-a-uuid', ' ', '', 'undefined', `${A}x`]) {
    it(`value ${JSON.stringify(value)}`, async () => {
      const [rows] = await inContext(app, value, [['SELECT count(*)::int AS n FROM public.tax_workspaces']]);
      expect(rows).toEqual([{ n: 0 }]);
    });
  }
});

describe('T5 HTTP requests are stateless', () => {
  it('a set_config(..., true) in one request does not reach the next', async () => {
    const attempts = Array.from({ length: 50 }, async () => {
      await app.query("SELECT set_config('app.user_id', $1, true)", [A]);
      const [r] = (await app`SELECT count(*)::int AS n FROM public.tax_workspaces`) as Array<{ n: number }>;
      return r.n;
    });
    expect(new Set(await Promise.all(attempts))).toEqual(new Set([0]));
  });
});

describe('T6 pre-auth definer functions', () => {
  it('find_and_touch returns the live session and touches a stale last_seen_at', async () => {
    const rows = (await app.query('SELECT * FROM public.taxsense_find_and_touch_session($1)', [HASH_A])) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: A, email: 'a@test.invalid', google_sub: `tstest-${run}-subA` });
    const [after] = (await owner.query(
      `SELECT last_seen_at > now() - interval '1 minute' AS touched FROM public.user_sessions WHERE token_hash = $1`,
      [HASH_A]
    )) as Array<{ touched: boolean }>;
    expect(after.touched).toBe(true);
  });

  it('returns nothing for unknown, revoked or expired sessions', async () => {
    for (const h of [hash('nope'), HASH_REVOKED, HASH_EXPIRED]) {
      const rows = await app.query('SELECT * FROM public.taxsense_find_and_touch_session($1)', [h]);
      expect(rows).toHaveLength(0);
    }
  });

  it('ignores any context the caller set', async () => {
    const [rows] = await inContext(app, B, [['SELECT user_id::text AS u FROM public.taxsense_find_and_touch_session($1)', [HASH_A]]]);
    expect(rows).toEqual([{ u: A }]);
  });

  it('the app has no direct access to users or token hashes', async () => {
    await expect(app`SELECT * FROM public.users`).rejects.toMatchObject(denied);
    await expect(inContext(app, A, [['SELECT token_hash FROM public.user_sessions']])).rejects.toMatchObject(denied);
  });
});

describe('T7 no privilege escalation', () => {
  const attempts: Array<[string, string]> = [
    ['SET ROLE', 'SET ROLE taxsense_owner'],
    ['SET SESSION AUTHORIZATION', 'SET SESSION AUTHORIZATION taxsense_owner'],
    ['disable RLS', 'ALTER TABLE public.tax_workspaces DISABLE ROW LEVEL SECURITY'],
    ['drop policy', 'DROP POLICY tax_workspaces_owner ON public.tax_workspaces'],
    ['create table', 'CREATE TABLE public.tstest_x (i int)'],
    ['replace definer function', "CREATE OR REPLACE FUNCTION public.taxsense_find_and_touch_session(text) RETURNS void LANGUAGE sql AS 'select'"],
    ['grant owner role to self', 'GRANT taxsense_owner TO taxsense_app'],
    ['truncate', 'TRUNCATE public.tax_workspaces'],
    ['read schema_migrations', 'SELECT * FROM public.schema_migrations'],
    ['read branch marker', 'SELECT * FROM public._taxsense_branch_identity'],
    ['create temp table', 'CREATE TEMP TABLE tstest_t (i int)'],
    ['delete users', 'DELETE FROM public.users'],
  ];
  for (const [label, statement] of attempts) {
    it(`denies: ${label}`, async () => {
      await expect(app.query(statement)).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|0LP01|42P01)$/) });
    });
  }
});

describe('T8 search_path and pg_temp cannot hijack definer functions', () => {
  it('a temp shadow table is ignored by the definer function', async () => {
    await owner.query(`SELECT 1`);
    const db = 'neondb';
    await owner.query(`GRANT TEMPORARY ON DATABASE ${db} TO taxsense_app`);
    try {
      const forged = hash('forged');
      const results = await app.transaction([
        app.query(`CREATE TEMP TABLE user_sessions (id uuid, user_id uuid, token_hash text, expires_at timestamptz,
                     revoked_at timestamptz, last_seen_at timestamptz) ON COMMIT DROP`),
        app.query(`INSERT INTO pg_temp.user_sessions VALUES (gen_random_uuid(), $1, $2, now() + interval '1 day', NULL, now())`, [B, forged]),
        app.query(`SET LOCAL search_path = pg_temp, public`),
        app.query('SELECT * FROM public.taxsense_find_and_touch_session($1)', [forged]),
        app.query('SELECT user_id::text AS u FROM public.taxsense_find_and_touch_session($1)', [HASH_A]),
      ]);
      expect(results[3]).toHaveLength(0);
      expect(results[4]).toEqual([{ u: A }]);
    } finally {
      await owner.query(`REVOKE TEMPORARY ON DATABASE ${db} FROM taxsense_app`);
    }
  });
});

describe('T9 role-level context planting (documents a known limit)', () => {
  it('records whether taxsense_app can plant a default, and monitoring detects it', async () => {
    let planted = false;
    try {
      await app.query(`ALTER ROLE taxsense_app SET app.user_id = '${A}'`);
      planted = true;
    } catch (err: any) {
      expect(err.code).toBe('42501');
    }
    try {
      const settings = (await owner`
        SELECT unnest(setconfig) AS s FROM pg_db_role_setting WHERE setrole = 'taxsense_app'::regrole`) as Array<{ s: string }>;
      const hasPlant = settings.some((r) => r.s.startsWith('app.user_id='));
      expect(hasPlant).toBe(planted);
      console.log(`[T9] taxsense_app ${planted ? 'CAN' : 'cannot'} plant a role-level app.user_id default; monitoring query ${hasPlant ? 'detects it' : 'shows only expected settings'}.`);
    } finally {
      await owner.query('ALTER ROLE taxsense_app RESET app.user_id');
    }
    const after = (await owner`
      SELECT unnest(setconfig) AS s FROM pg_db_role_setting WHERE setrole = 'taxsense_app'::regrole`) as Array<{ s: string }>;
    expect(after.map((r) => r.s)).toEqual(['search_path=public, pg_temp']);
  });
});

describe('T10 no cross-request contamination over the HTTP driver', () => {
  it('100 concurrent context transactions each see only their own user (pooled and direct)', async () => {
    const direct = neon(appUrl.replace('-pooler.', '.'));
    const jobs = Array.from({ length: 100 }, async (_, i) => {
      const sql = i % 4 < 2 ? app : direct;
      const uid = i % 2 === 0 ? A : B;
      const [rows] = await inContext(sql, uid, [['SELECT user_id::text AS u FROM public.tax_workspaces']]);
      return rows.every((r) => r.u === uid) && rows.length >= 1;
    });
    expect((await Promise.all(jobs)).every(Boolean)).toBe(true);
  });

  it('characterises session-level state across HTTP requests (records, then cleans up)', async () => {
    // Platform property, not a design property: on Neon's HTTP path a
    // session-level setting made in one request was observed in later requests
    // (13/200 on 2026-12-14). The design therefore never uses session-level
    // settings (enforced by the static test below) and revokes TEMP (T7, T13).
    try {
      await Promise.all(Array.from({ length: 200 }, () => app.query("SELECT set_config('app.user_id', $1, false)", [A])));
      const counts = await Promise.all(
        Array.from({ length: 200 }, async () => {
          const [r] = (await app`SELECT count(*)::int AS n FROM public.tax_workspaces`) as Array<{ n: number }>;
          return r.n;
        })
      );
      const leaked = counts.filter((n) => n !== 0).length;
      console.log(`[T10c] ${leaked}/200 later requests saw a session-level context set by an earlier request.`);
      // A leaked context can only ever expose the planted user's own rows.
      const [own] = (await owner.query('SELECT count(*)::int AS n FROM public.tax_workspaces WHERE user_id = $1', [A])) as Array<{ n: number }>;
      expect(counts.every((n) => n === 0 || n === own.n)).toBe(true);
    } finally {
      const [t] = (await owner`
        SELECT count(*) FILTER (WHERE pg_terminate_backend(pid))::int AS terminated
        FROM pg_stat_activity WHERE usename = 'taxsense_app' AND pid <> pg_backend_pid()`) as Array<{ terminated: number }>;
      console.log(`[T10c] cleanup: terminated ${t.terminated} taxsense_app backends`);
      // Termination is asynchronous. Wait until the backends are gone, or the
      // next test can land on a dying connection (57P01) and fail spuriously.
      for (let i = 0; i < 50; i++) {
        const [left] = (await owner`
          SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = 'taxsense_app'`) as Array<{ n: number }>;
        if (left.n === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  it('the codebase never sets session-level context (static guard)', async () => {
    const { execSync } = await import('node:child_process');
    const hits = execSync(
      "grep -rnE \"set_config\\([^)]*,[[:space:]]*false\\)|SET[[:space:]]+(SESSION[[:space:]]+)?app\\.\" api services src server.ts || true",
      { encoding: 'utf8' }
    ).trim();
    expect(hits).toBe('');
  });
});

describe('T12 cascade under RLS', () => {
  it('deleting a user removes only that user’s rows; the app cannot delete users', async () => {
    await expect(app.query('DELETE FROM public.users WHERE id = $1', [C])).rejects.toMatchObject(denied);
    await owner.query('DELETE FROM public.users WHERE id = $1', [C]);
    const [r] = (await owner.query(
      `SELECT (SELECT count(*) FROM public.tax_workspaces WHERE user_id = $1)::int AS c_rows,
              (SELECT count(*) FROM public.tax_workspaces WHERE user_id = ANY($2::uuid[]))::int AS ab_rows`,
      [C, [A, B]]
    )) as Array<{ c_rows: number; ab_rows: number }>;
    expect(r.c_rows).toBe(0);
    expect(r.ab_rows).toBeGreaterThanOrEqual(2);
  });
});

describe('T13 grants audit', () => {
  it('privileges match the design exactly', async () => {
    const [p] = (await owner`
      SELECT
        has_table_privilege('taxsense_app', 'public.tax_workspaces', 'TRUNCATE')   AS truncate,
        has_table_privilege('taxsense_app', 'public.tax_workspaces', 'REFERENCES') AS refs,
        has_table_privilege('taxsense_app', 'public.tax_workspaces', 'TRIGGER')    AS trig,
        has_table_privilege('taxsense_app', 'public.users', 'SELECT')              AS users_select,
        has_schema_privilege('taxsense_app', 'public', 'CREATE')                   AS schema_create,
        has_database_privilege('taxsense_app', current_database(), 'TEMPORARY')    AS temp,
        has_function_privilege('taxsense_app', 'public.taxsense_find_and_touch_session(text)', 'EXECUTE') AS fn_exec,
        has_function_privilege('taxsense_app', 'public.taxsense_login(text,text,text,text,text,text)', 'EXECUTE') AS login_exec,
        has_table_privilege('taxsense_app', 'public.user_sessions', 'INSERT')       AS session_insert,
        has_any_column_privilege('taxsense_app', 'public.user_sessions', 'INSERT')  AS session_insert_any_column,
        has_column_privilege('taxsense_app', 'public.user_sessions', 'token_hash', 'SELECT')  AS read_token_hash,
        has_column_privilege('taxsense_app', 'public.user_sessions', 'expires_at', 'UPDATE')  AS extend_expiry,
        has_column_privilege('taxsense_app', 'public.tax_workspaces', 'user_id', 'UPDATE')    AS move_workspace`) as Array<Record<string, boolean>>;
    expect(p).toEqual({
      truncate: false, refs: false, trig: false, users_select: false, schema_create: false, temp: false,
      fn_exec: true, login_exec: true, session_insert: false, session_insert_any_column: false,
      read_token_hash: false, extend_expiry: false, move_workspace: false,
    });
    // information_schema.role_table_grants hides grants whose grantor is not an
    // enabled role of the caller (neondb_owner does not INHERIT taxsense_owner),
    // so read the ACLs directly.
    const tableGrants = (await owner`
      SELECT c.relname::text AS table_name, a.privilege_type
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.relnamespace = 'public'::regnamespace AND a.grantee = 'taxsense_app'::regrole
      ORDER BY 1, 2`) as Array<{ table_name: string; privilege_type: string }>;
    expect(tableGrants).toEqual([
      { table_name: 'tax_workspaces', privilege_type: 'DELETE' },
      { table_name: 'tax_workspaces', privilege_type: 'INSERT' },
      { table_name: 'tax_workspaces', privilege_type: 'SELECT' },
    ]);
  });
});

describe('T14 documented owner bypass', () => {
  it('the owner role sees every row (RLS not forced); reachable only by an administrator', async () => {
    const [, rows] = await owner.transaction([
      owner.query('SET LOCAL ROLE taxsense_owner'),
      owner.query('SELECT count(*)::int AS n FROM public.tax_workspaces WHERE user_id = ANY($1::uuid[])', [[A, B]]),
    ]);
    expect((rows as Array<{ n: number }>)[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe('T15 login option B (rev 3): one definer function creates user and session', () => {
  const LOGIN = 'SELECT * FROM public.taxsense_login($1, $2, $3, $4, $5, $6)';
  const login = (sub: string, email: string, tokenHash: string, opts: { name?: string | null; avatar?: string | null; ua?: string | null } = {}) =>
    app.query(LOGIN, [sub, email, opts.name ?? 'Test User', opts.avatar ?? null, tokenHash, opts.ua ?? null]) as Promise<Array<Record<string, any>>>;

  it('creates the user and a usable session in one call', async () => {
    const sub = `tstest-${run}-login1`;
    const token = hexHash();
    const [r] = await login(sub, 'l1@test.invalid', token, { ua: hexHash().slice(0, 32), avatar: 'https://example.invalid/a.png' });
    expect(r).toMatchObject({ google_sub: sub, email: 'l1@test.invalid', display_name: 'Test User', avatar_url: 'https://example.invalid/a.png' });
    expect(r.user_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.session_id).toMatch(/^[0-9a-f-]{36}$/);
    const found = (await app.query('SELECT user_id::text AS u, session_id::text AS s FROM public.taxsense_find_and_touch_session($1)', [token])) as Array<{ u: string; s: string }>;
    expect(found).toEqual([{ u: r.user_id, s: r.session_id }]);
  });

  it('the database sets the expiry: exactly 168 hours, even under a DST time zone', async () => {
    for (const tz of ['UTC', 'America/New_York', 'Australia/Lord_Howe', 'Asia/Kolkata']) {
      const [, rows] = await app.transaction([
        app.query(`SELECT pg_catalog.set_config('TimeZone', $1, true)`, [tz]),
        app.query(
          `SELECT (l.expires_at - now()) = interval '168 hours' AS exact FROM public.taxsense_login($1, $2, $3, $4, $5, $6) l`,
          [`tstest-${run}-tz-${tz.replace(/\W/g, '')}`, 'tz@test.invalid', null, null, hexHash(), null]
        ),
      ]);
      expect(rows, tz).toEqual([{ exact: true }]);
    }
  });

  it('a second login keeps the same user, updates the profile, adds a session', async () => {
    const sub = `tstest-${run}-login2`;
    const [first] = await login(sub, 'old@test.invalid', hexHash());
    const [second] = await login(sub, 'new@test.invalid', hexHash());
    expect(second.user_id).toBe(first.user_id);
    expect(second.email).toBe('new@test.invalid');
    expect(second.session_id).not.toBe(first.session_id);
    const [n] = (await owner.query('SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id = $1', [first.user_id])) as Array<{ n: number }>;
    expect(n.n).toBe(2);
  });

  const bad: Array<[string, () => Promise<unknown>]> = [
    ['blank google_sub', () => login('  ', 'x@test.invalid', hexHash())],
    ['null google_sub', () => login(null as any, 'x@test.invalid', hexHash())],
    ['google_sub with surrounding spaces', () => login(` tstest-${run}-bad0 `, 'x@test.invalid', hexHash())],
    ['google_sub with a newline', () => login(`tstest-${run}-bad1\n`, 'x@test.invalid', hexHash())],
    ['google_sub over 255 chars', () => login(`tstest-${run}-` + 'x'.repeat(260), 'x@test.invalid', hexHash())],
    ['blank email', () => login(`tstest-${run}-bad2`, ' ', hexHash())],
    ['email without @', () => login(`tstest-${run}-bad3`, 'not-an-email', hexHash())],
    ['email with a space', () => login(`tstest-${run}-bad4`, 'a b@test.invalid', hexHash())],
    ['display name with a control character', () => login(`tstest-${run}-bad5`, 'x@test.invalid', hexHash(), { name: 'A\u0007B' })],
    ['avatar url not https', () => login(`tstest-${run}-bad6`, 'x@test.invalid', hexHash(), { avatar: 'javascript:alert(1)' })],
    ['token hash not hex', () => login(`tstest-${run}-bad7`, 'x@test.invalid', hash('plain'))],
    ['token hash 63 chars', () => login(`tstest-${run}-bad8`, 'x@test.invalid', hexHash().slice(1))],
    ['token hash upper case', () => login(`tstest-${run}-bad9`, 'x@test.invalid', hexHash().toUpperCase())],
    ['user agent hash wrong shape', () => login(`tstest-${run}-bad10`, 'x@test.invalid', hexHash(), { ua: 'abc' })],
  ];
  for (const [label, call] of bad) {
    it(`rejects ${label} (22023)`, async () => {
      await expect(call()).rejects.toMatchObject({ code: '22023' });
    });
  }

  it('rejected calls left no user rows behind', async () => {
    const [n] = (await owner.query(`SELECT count(*)::int AS n FROM public.users WHERE btrim(google_sub) LIKE $1`, [`tstest-${run}-bad%`])) as Array<{ n: number }>;
    expect(n.n).toBe(0);
  });

  it('a duplicate token hash fails as a whole: no user is created', async () => {
    const token = hexHash();
    await login(`tstest-${run}-dup1`, 'd1@test.invalid', token);
    await expect(login(`tstest-${run}-dup2`, 'd2@test.invalid', token)).rejects.toMatchObject({ code: '23505' });
    const [n] = (await owner.query('SELECT count(*)::int AS n FROM public.users WHERE google_sub = $1', [`tstest-${run}-dup2`])) as Array<{ n: number }>;
    expect(n.n).toBe(0);
  });

  it('ignores any context the caller set', async () => {
    const [rows] = await inContext(app, B, [[
      'SELECT user_id::text AS u FROM public.taxsense_login($1, $2, $3, $4, $5, $6)',
      [`tstest-${run}-ctx`, 'ctx@test.invalid', null, null, hexHash(), null],
    ]]);
    expect(rows).toHaveLength(1);
    expect(rows[0].u).not.toBe(B);
  });

  it('the old separate upsert function is gone', async () => {
    await expect(
      app.query('SELECT * FROM public.taxsense_upsert_google_user($1, $2, $3, $4)', [`tstest-${run}-old`, 'o@test.invalid', null, null])
    ).rejects.toMatchObject({ code: '42883' });
  });
});
