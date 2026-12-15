import crypto from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { AuthRepository } from '../../services/db/authRepository';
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

  const repo = new AuthRepository({ query: async (text, params) => (await sql.query(text, params)) as any[] });
  await repo.upsertUserWorkspace(userId, '2026-27', JSON.parse(JSON.stringify(guest)));
  const stored = await repo.getUserWorkspace(userId, '2026-27');

  expect(stored?.workspaceData).toEqual(JSON.parse(JSON.stringify(guest)));
  expect(decideSignInWorkspace(guest, stored!.workspaceData)).toBe('already-saved');
});
