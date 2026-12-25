import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { assertTestDatabaseIdentity, assertTestDatabaseUrl } from './guards';
import { AuthRepository, WorkspaceConflictError } from '../../services/db/authRepository';
import { createDbExecutor, DatabasePermissionError, InvalidLoginInputError } from '../../services/db/neonClient';

/**
 * T11 (R2-07): the real AuthRepository against the Neon hardening-test branch,
 * connected as the least-privilege taxsense_app login (RLS applies), exactly as
 * production will run after 002 + 003 + 004 + 005. Synthetic rows only, keyed by
 * a per-run id and removed in afterAll.
 */

const run = crypto.randomUUID().slice(0, 8);
const sub = (label: string) => `tstest-${run}-${label}`;
const tokenHash = () => crypto.randomBytes(32).toString('hex');
const AY = '2026-27';

const ownerUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
const appUrl = assertTestDatabaseUrl(process.env.TEST_APP_DATABASE_URL);
const owner = neon(ownerUrl);
const repo = new AuthRepository(createDbExecutor(appUrl, { checkRole: true }));

const login = (label: string, hash = tokenHash()) =>
  repo.login({
    googleSub: sub(label),
    email: `${label}-${run}@test.invalid`,
    displayName: `User ${label}`,
    avatarUrl: null,
    tokenHash: hash,
    userAgentHash: null,
  });

beforeAll(async () => {
  await assertTestDatabaseIdentity();
});

afterAll(async () => {
  await owner.query('DELETE FROM public.users WHERE google_sub LIKE $1', [`tstest-${run}-%`]);
  const [left] = (await owner.query('SELECT count(*)::int AS n FROM public.users WHERE google_sub LIKE $1', [
    `tstest-${run}-%`,
  ])) as Array<{ n: number }>;
  expect(left.n).toBe(0);
});

describe('T11: AuthRepository as taxsense_app under RLS', () => {
  it('the role check passes for taxsense_app and refuses the owner login', async () => {
    const [ownerRole] = (await owner.query(
      'SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_catalog.pg_roles WHERE rolname = current_user'
    )) as Array<{ bypasses: boolean }>;
    expect(ownerRole.bypasses).toBe(true);
    // SELECT 1 is allowed for the owner, so only the role check can refuse it.
    await expect(createDbExecutor(ownerUrl, { checkRole: true }).query('SELECT 1')).rejects.toBeInstanceOf(DatabasePermissionError);
    expect(await createDbExecutor(appUrl, { checkRole: true }).query('SELECT 1 AS ok')).toEqual([{ ok: 1 }]);
  });

  it('login creates user and session in one call; the session is found; a second login reuses the user', async () => {
    const hash = tokenHash();
    const first = await login('A', hash);
    expect(first.user.google_sub).toBe(sub('A'));
    const hours = (new Date(first.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(167.9);
    expect(hours).toBeLessThanOrEqual(168);

    const found = await repo.findActiveUserSession(hash);
    expect(found?.sessionId).toBe(first.sessionId);
    expect(found?.userId).toBe(first.user.id);

    const second = await login('A');
    expect(second.user.id).toBe(first.user.id);
    expect(second.sessionId).not.toBe(first.sessionId);
  });

  it('bad login input is rejected as InvalidLoginInputError (SQLSTATE 22023)', async () => {
    await expect(
      repo.login({ googleSub: sub('bad'), email: 'not-an-email', displayName: null, avatarUrl: null, tokenHash: tokenHash() })
    ).rejects.toBeInstanceOf(InvalidLoginInputError);
  });

  it('workspace create, read, versioned update, conflict, unconditional save and delete', async () => {
    const { user } = await login('W');
    expect(await repo.getUserWorkspace(user.id, AY)).toBeNull();

    const created = await repo.upsertUserWorkspace(user.id, AY, { incomeProfile: { employerName: 'W' } }, null);
    expect(created.version).toBe(1);
    await expect(repo.upsertUserWorkspace(user.id, AY, {}, null)).rejects.toBeInstanceOf(WorkspaceConflictError);

    const updated = await repo.upsertUserWorkspace(user.id, AY, { incomeProfile: { employerName: 'W2' } }, 1);
    expect(updated.version).toBe(2);
    await expect(repo.upsertUserWorkspace(user.id, AY, {}, 1)).rejects.toBeInstanceOf(WorkspaceConflictError);

    const unconditional = await repo.upsertUserWorkspace(user.id, AY, { incomeProfile: { employerName: 'W3' } });
    expect(unconditional.version).toBe(3);

    const read = await repo.getUserWorkspace(user.id, AY);
    expect(read?.version).toBe(3);
    expect((read?.workspaceData as any).incomeProfile.employerName).toBe('W3');

    expect(await repo.deleteUserWorkspace(user.id, AY)).toBe(true);
    expect(await repo.getUserWorkspace(user.id, AY)).toBeNull();
    expect(await repo.deleteUserWorkspace(user.id, AY)).toBe(false);
  });

  it('logout really revokes, once', async () => {
    const hash = tokenHash();
    const { user, sessionId } = await login('L', hash);
    expect(await repo.revokeSessionById(sessionId, user.id)).toBe(true);
    expect(await repo.findActiveUserSession(hash)).toBeNull();
    expect(await repo.revokeSessionById(sessionId, user.id)).toBe(false);
  });

  it("one user cannot read, overwrite, delete or revoke another user's rows", async () => {
    const a = await login('XA');
    const b = await login('XB');
    await repo.upsertUserWorkspace(a.user.id, AY, { incomeProfile: { employerName: 'A' } }, null);

    // B's context with A's ids: RLS hides A's rows, so nothing is read, changed or revoked.
    expect(await repo.revokeSessionById(a.sessionId, b.user.id)).toBe(false);
    expect(await repo.getUserWorkspace(b.user.id, AY)).toBeNull();
    const [{ n }] = (await owner.query(
      `SELECT count(*)::int AS n FROM public.user_sessions WHERE id = $1 AND revoked_at IS NULL`,
      [a.sessionId]
    )) as Array<{ n: number }>;
    expect(n).toBe(1);
    const [ws] = (await owner.query(
      `SELECT workspace_data->'incomeProfile'->>'employerName' AS name FROM public.tax_workspaces WHERE user_id = $1`,
      [a.user.id]
    )) as Array<{ name: string }>;
    expect(ws.name).toBe('A');
  });
});

describe('T16: account deletion and clean-up (006)', () => {
  const countFor = async (userId: string) => {
    const [row] = (await owner.query(
      `SELECT (SELECT count(*) FROM public.users WHERE id = $1)::int AS users,
              (SELECT count(*) FROM public.user_sessions WHERE user_id = $1)::int AS sessions,
              (SELECT count(*) FROM public.tax_workspaces WHERE user_id = $1)::int AS workspaces`,
      [userId]
    )) as Array<{ users: number; sessions: number; workspaces: number }>;
    return row;
  };

  it('removes the user, every session and the workspace, and nobody else', async () => {
    const hash = tokenHash();
    const a = await login('DA', hash);
    await login('DA'); // a second device
    const b = await login('DB');
    for (const u of [a, b]) await repo.upsertUserWorkspace(u.user.id, AY, { incomeProfile: { employerName: 'X' } }, null);

    // Wrong pairings and a revoked session delete nothing.
    expect(await repo.deleteAccount(b.sessionId, a.user.id)).toBe(false);
    expect(await repo.deleteAccount(crypto.randomUUID(), a.user.id)).toBe(false);
    const revoked = await login('DA');
    await repo.revokeSessionById(revoked.sessionId, a.user.id);
    expect(await repo.deleteAccount(revoked.sessionId, a.user.id)).toBe(false);
    expect(await countFor(a.user.id)).toEqual({ users: 1, sessions: 3, workspaces: 1 });

    expect(await repo.deleteAccount(a.sessionId, a.user.id)).toBe(true);
    expect(await countFor(a.user.id)).toEqual({ users: 0, sessions: 0, workspaces: 0 });
    expect(await countFor(b.user.id)).toEqual({ users: 1, sessions: 1, workspaces: 1 });
    expect(await repo.findActiveUserSession(hash)).toBeNull();

    // A tab still open elsewhere cannot write the data back, and signing in again starts empty.
    await expect(repo.upsertUserWorkspace(a.user.id, AY, {})).rejects.toThrow();
    const again = await login('DA');
    expect(again.user.id).not.toBe(a.user.id);
    expect(await repo.getUserWorkspace(again.user.id, AY)).toBeNull();
  });

  it('clean-up removes expired sessions, and only accounts that are both unused and warned', async () => {
    const months = (n: number) => `now() - interval '${n} months'`;
    const cases: Array<[label: string, lastLogin: string, warned: string, kept: number]> = [
      ['CGone', months(25), months(2), 0],
      ['CNoWarning', months(25), 'NULL', 1],
      ['CJustWarned', months(25), "now() - interval '5 days'", 1],
      ['CCameBack', months(1), months(2), 1],
      ['CNotYet', months(23), months(2), 1],
      ['COldWarning', months(25), months(30), 1],
    ];
    const ids: string[] = [];
    for (const [label, lastLogin, warned] of cases) {
      const { user } = await login(label);
      ids.push(user.id);
      await owner.query(`UPDATE public.users SET last_login_at = ${lastLogin}, deletion_warned_at = ${warned} WHERE id = $1`, [user.id]);
    }
    const s = await login('CSession');
    const expired = await login('CSession');
    await owner.query(`UPDATE public.user_sessions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expired.sessionId]);

    const result = await repo.cleanup();
    expect(result.accounts).toBeGreaterThanOrEqual(1);
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    for (const [i, [label, , , kept]] of cases.entries()) expect((await countFor(ids[i])).users, label).toBe(kept);
    expect(await countFor(s.user.id)).toMatchObject({ users: 1, sessions: 1 });
  });
});

it('T17: a sign-in unused for 45 minutes ends for good; one used within that time carries on (007)', async () => {
  const hash = tokenHash();
  const { sessionId } = await login('Idle', hash);
  const lastSeen = (minutes: number) =>
    owner.query(`UPDATE public.user_sessions SET last_seen_at = now() - make_interval(mins => $2) WHERE id = $1`, [sessionId, minutes]);

  await lastSeen(44);
  expect((await repo.findActiveUserSession(hash))?.sessionId).toBe(sessionId);
  await lastSeen(44); // the lookup above must have refreshed it, so this is a second, separate idle spell
  expect(await repo.findActiveUserSession(hash)).not.toBeNull();
  const [{ fresh }] = (await owner.query(
    `SELECT last_seen_at > now() - interval '1 minute' AS fresh FROM public.user_sessions WHERE id = $1`,
    [sessionId]
  )) as Array<{ fresh: boolean }>;
  expect(fresh).toBe(true);

  await lastSeen(46);
  expect(await repo.findActiveUserSession(hash)).toBeNull();
  expect(await repo.findActiveUserSession(hash)).toBeNull(); // the refused lookup did not revive it
});
