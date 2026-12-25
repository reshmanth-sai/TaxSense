import crypto from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { AuthRepository, WorkspaceConflictError } from '../../services/db/authRepository';
import { decideSignInWorkspace, workspaceSnapshot } from '../../src/services/CloudWorkspaceSync';
import { useTaxStore } from '../../src/store/useTaxStore';
import { buildSchedule112A, lotsFromTransactions, summarize } from '../../src/utils/capitalGains/fifoEngine';
import { assertTestDatabaseIdentity } from './guards';

// F-05 case I1 (and K11) against the real database. One synthetic user, removed in afterAll.
const userId = crypto.randomUUID();
let sql: ReturnType<typeof neon>;

beforeAll(async () => {
  sql = await assertTestDatabaseIdentity();
  await sql.query('INSERT INTO public.users (id, google_sub, email) VALUES ($1, $2, $3)', [
    userId, `tstest-${userId}`, 'workspace@test.invalid',
  ]);
});
// Owner connection: exercises the repository SQL; rls.test.ts and repository.test.ts cover the app role.
const ownerRepo = () => new AuthRepository({
  query: async (text, params) => (await sql.query(text, params)) as any[],
  transaction: async (statements) => (await sql.transaction((txn) => statements.map((s) => txn.query(s.sql, s.params ?? [])))) as any[][],
});
afterAll(async () => {
  await sql.query('DELETE FROM public.users WHERE id = $1', [userId]);
  expect(await sql.query('SELECT 1 FROM public.tax_workspaces WHERE user_id = $1', [userId])).toHaveLength(0);
});

it('I1: a guest snapshot with a broker statement is stored and read back as the same work', async () => {
  const transactions = [
    { isin: 'INE000A01001', scripName: 'SYNTHETIC LTD', assetType: 'EQUITY' as const, buyDate: '2023-06-01', buyQty: 10, buyPrice: 100.1, sellDate: '2025-07-01', sellQty: 10, sellPrice: 20.35 },
  ];
  const lots = lotsFromTransactions(transactions);
  const { totalStcg, totalLtcg } = summarize(lots);
  useTaxStore.getState().setIncomeProfile({ grossSalary: 1_200_000 });
  useTaxStore.getState().setCapitalGainsSummary({ transactions, lots, schedule112A: buildSchedule112A(lots), totalStcg, totalLtcg });
  const guest = workspaceSnapshot(useTaxStore.getState());

  const repo = ownerRepo();
  await repo.upsertUserWorkspace(userId, '2026-27', JSON.parse(JSON.stringify(guest)));
  const stored = await repo.getUserWorkspace(userId, '2026-27');

  expect(stored?.workspaceData).toEqual(JSON.parse(JSON.stringify(guest)));
  expect(decideSignInWorkspace(guest, stored!.workspaceData)).toBe('already-saved');
});

// Finding 12 (B-07): a save carries the version it was based on; a stale save is refused.
it('I12: two saves from the same version: the second is refused and the first is kept', async () => {
  const repo = ownerRepo();
  const ay = '2031-32';
  const created = await repo.upsertUserWorkspace(userId, ay, { formType: 'ITR-1' }, null);
  expect(created.version).toBe(1);
  await expect(repo.upsertUserWorkspace(userId, ay, { formType: 'ITR-2' }, null)).rejects.toBeInstanceOf(WorkspaceConflictError);

  const tabA = await repo.upsertUserWorkspace(userId, ay, { multiHouse: true }, 1);
  expect(tabA.version).toBe(2);
  await expect(repo.upsertUserWorkspace(userId, ay, { foreignAssets: true }, 1)).rejects.toBeInstanceOf(WorkspaceConflictError);

  const stored = await repo.getUserWorkspace(userId, ay);
  expect(stored).toMatchObject({ workspaceData: { multiHouse: true }, version: 2 });

  // A client that does not send a version (an old browser tab) still saves.
  expect((await repo.upsertUserWorkspace(userId, ay, { formType: 'ITR-1' })).version).toBe(3);
  await repo.deleteUserWorkspace(userId, ay);
});
