import { afterEach, describe, it, expect } from 'vitest';
import { workspaceSnapshot } from './CloudWorkspaceSync';
import { useTaxStore } from '../store/useTaxStore';
import { sanitizeWorkspacePayload, WorkspaceValidationError } from '../../services/db/authRepository';
import { buildSchedule112A, lotsFromTransactions, summarize } from '../utils/capitalGains/fifoEngine';
import { buildTaxData } from '../utils/taxCalculator';
import type { BrokerTransaction, CapitalGainsSummary } from '../types';

const trade = (over: Partial<BrokerTransaction>): BrokerTransaction => ({
  isin: 'INE000A01001',
  scripName: 'SYNTHETIC LTD',
  assetType: 'EQUITY',
  buyDate: '2023-06-01',
  buyQty: 10,
  buyPrice: 100,
  sellDate: '2025-07-01',
  sellQty: 10,
  sellPrice: 150,
  ...over,
});

// Same construction as CapitalGainsUpload.handleConfirm, then the JSON hop to the server.
function uploadedSummary(transactions: BrokerTransaction[]): CapitalGainsSummary {
  const lots = lotsFromTransactions(transactions);
  const { totalStcg, totalLtcg } = summarize(lots);
  const summary: CapitalGainsSummary = {
    transactions,
    lots,
    schedule112A: buildSchedule112A(lots),
    totalStcg,
    totalLtcg,
    sourceBroker: 'Zerodha (Console Tax P&L)',
  };
  return JSON.parse(JSON.stringify(summary));
}

const summary = uploadedSummary([
  trade({ buyDate: '2017-01-02', fmv31Jan2018: 120, buyExpenses: 5, sellExpenses: 5 }),
  trade({ buyDate: '2017-01-02' }), // flagged: missing FMV
  trade({ buyDate: '2025-05-01', sellPrice: 20 }), // short-term loss
  trade({ sellPrice: 1, precomputedGain: -50_000 }), // long-term loss stated by the broker
  trade({ sellPrice: 0.01, sellExpenses: 15 }), // charges exceed proceeds: negative net sale value
  trade({ assetType: 'DEBT_MF' }),
]);

const withSummary = (capitalGainsSummary: unknown) => ({
  incomeProfile: { grossSalary: 2_400_000, capitalGainsSummary },
});

describe('K11: workspace payload carries capitalGainsSummary', () => {
  it('round-trips an uploaded summary, losses and flags included, on both income profiles', () => {
    expect(summary.totalStcg).toBeLessThan(0);
    expect(summary.totalLtcg).toBeLessThan(0);
    expect(summary.lots.some((lot) => lot.saleValue < 0)).toBe(true);

    const payload = {
      ...withSummary(summary),
      taxProfiles: [
        {
          id: 'self',
          name: 'Synthetic',
          relation: 'Self',
          incomeProfile: withSummary(summary).incomeProfile,
          confirmedDeductions: {},
          uploadedFiles: [],
        },
      ],
    };
    expect(sanitizeWorkspacePayload(payload)).toEqual(payload);
  });

  it('keeps the optional summary fields', () => {
    const payload = withSummary({ ...summary, statementFY: 'FY 2025-26', manuallyOverridden: true });
    expect(sanitizeWorkspacePayload(payload)).toEqual(payload);
  });

  const [tx] = summary.transactions;
  const [lot] = summary.lots;
  const [entry] = summary.schedule112A;
  it.each<[string, string, unknown]>([
    ['a non-object summary', '', 'summary'],
    ['an unknown summary key', '.script', { ...summary, script: 'x' }],
    ['an unknown transaction key', '.transactions[0].script', { ...summary, transactions: [{ ...tx, script: 'x' }] }],
    ['an inherited property name as a key', '.lots[0].toString', { ...summary, lots: [{ ...lot, toString: 'x' }] }],
    ['a missing required list', '.transactions', { ...summary, transactions: undefined }],
    ['a list that is not an array', '.schedule112A', { ...summary, schedule112A: { 0: entry } }],
    ['a missing required number', '.schedule112A[0].ltcgAmount', { ...summary, schedule112A: [{ ...entry, ltcgAmount: undefined }] }],
    ['a null number', '.totalLtcg', { ...summary, totalLtcg: null }],
    ['a numeric string', '.totalStcg', { ...summary, totalStcg: '100' }],
    ['a non-finite number', '.totalStcg', { ...summary, totalStcg: Infinity }],
    ['a loss beyond the amount limit', '.totalStcg', { ...summary, totalStcg: -1e14 }],
    ['an unknown asset type', '.transactions[0].assetType', { ...summary, transactions: [{ ...tx, assetType: 'CRYPTO' }] }],
    ['an unknown term', '.lots[0].term', { ...summary, lots: [{ ...lot, term: 'MEDIUM' }] }],
    ['an unknown flag', '.lots[0].flags[0]', { ...summary, lots: [{ ...lot, flags: ['NOPE'] }] }],
    ['an oversized string', '.lots[0].scripName', { ...summary, lots: [{ ...lot, scripName: 'A'.repeat(201) }] }],
    ['a non-boolean override marker', '.manuallyOverridden', { ...summary, manuallyOverridden: 'yes' }],
    ['NaN', '.totalStcg', { ...summary, totalStcg: NaN }],
    ['a gain beyond the amount limit', '.totalStcg', { ...summary, totalStcg: 1e14 }],
    ['null for an optional field', '.sourceBroker', { ...summary, sourceBroker: null }],
    ['a number where text is expected', '.lots[0].scripName', { ...summary, lots: [{ ...lot, scripName: 123 }] }],
  ])('rejects %s', (_name, path, bad) => {
    const save = () => sanitizeWorkspacePayload(withSummary(bad));
    expect(save).toThrow(WorkspaceValidationError);
    expect(save).toThrow(`"incomeProfile.capitalGainsSummary${path}"`);
  });
});

// K11-FU1: lots are rebuilt from the trades on load, so the cloud copy leaves them out.
describe('K11-FU1: large statements fit by not saving lots', () => {
  const bigStatement = uploadedSummary(
    Array.from({ length: 1_500 }, (_, i) =>
      trade({
        isin: `INE${String(100000 + (i % 300))}A01011`,
        scripName: `SYNTHETIC COMPANY ${i % 300} LIMITED`,
        buyQty: 10 + (i % 7),
        sellQty: 10 + (i % 7),
        buyPrice: 1234.55,
        sellPrice: 1300.45,
        sellDate: i % 2 ? '2025-07-01' : '2025-01-15',
      })
    )
  );

  afterEach(() => useTaxStore.getState().purgeSession());

  it('a 1,500-trade statement (about 890 fitted before) saves, and every profile loads back with the same lots', () => {
    useTaxStore.setState({
      incomeProfile: { ...useTaxStore.getState().incomeProfile, capitalGainsSummary: bigStatement },
      taxProfiles: [
        { id: 'self', name: 'Synthetic', relation: 'Self', incomeProfile: { grossSalary: 1, capitalGainsSummary: summary } as any, confirmedDeductions: {} as any, uploadedFiles: [] },
      ],
    });
    const snapshot = JSON.parse(JSON.stringify(workspaceSnapshot(useTaxStore.getState())));
    expect(snapshot.incomeProfile.capitalGainsSummary.lots).toBeUndefined();
    expect(snapshot.taxProfiles[0].incomeProfile.capitalGainsSummary.lots).toBeUndefined();

    const saved = sanitizeWorkspacePayload(snapshot);
    useTaxStore.getState().hydrateCloudWorkspace(saved, { uid: 'u', name: 'n', email: 'e@test.invalid', providerId: 'google.com', createdAt: 'x' });
    const state = useTaxStore.getState();
    expect(state.incomeProfile.capitalGainsSummary).toEqual(bigStatement);
    expect(state.taxProfiles[0].incomeProfile.capitalGainsSummary).toEqual(summary);
  });

});

describe('net capital losses', () => {
  it('keep their sign in the store and in the saved workspace, and need ITR-2', () => {
    useTaxStore.getState().setCapitalGainsSummary(summary);
    const { incomeProfile, formType } = useTaxStore.getState();
    expect(incomeProfile.stcg).toBe(summary.totalStcg);
    expect(incomeProfile.ltcg).toBe(summary.totalLtcg);
    expect(formType).toBe('ITR-2');

    const figures = { stcg: summary.totalStcg, ltcg: summary.totalLtcg };
    expect(sanitizeWorkspacePayload({ incomeProfile: figures })).toEqual({ incomeProfile: figures });
  });

  it('are the only figures that may be negative', () => {
    useTaxStore.getState().setIncomeProfile({ grossSalary: -5 });
    expect(useTaxStore.getState().incomeProfile.grossSalary).toBe(0);
    expect(() => sanitizeWorkspacePayload({ incomeProfile: { grossSalary: -5 } })).toThrow(WorkspaceValidationError);
    expect(() => sanitizeWorkspacePayload({ incomeProfile: { stcg: -Infinity } })).toThrow(WorkspaceValidationError);
  });
});

describe('details a Form 16 does not carry', () => {
  const details = {
    ageGroup: '60to79', employerType: 'government', rentReceived: 300000, broughtForwardStcl: 1000, broughtForwardLtcl: 2000,
    broughtForwardPropertyLoss: 3000,
  } as const;

  it('are stored, saved and mapped into the tax calculation', () => {
    useTaxStore.getState().setIncomeProfile(details);
    const { incomeProfile } = useTaxStore.getState();
    expect(incomeProfile).toMatchObject(details);
    expect(buildTaxData(incomeProfile, {})).toMatchObject(details);
    expect(sanitizeWorkspacePayload({ incomeProfile: details })).toEqual({ incomeProfile: details });
  });

  it('move the form to ITR-2 only while a property loss is left to carry forward', () => {
    const { setIncomeProfile, updateDeduction, setFormType } = useTaxStore.getState();
    const form = () => useTaxStore.getState().formType;
    setIncomeProfile({
      grossSalary: 1500000, stcg: 0, ltcg: 0, rentReceived: 0,
      broughtForwardStcl: 0, broughtForwardLtcl: 0, broughtForwardPropertyLoss: 0,
    });
    updateDeduction('80C', 150000);
    updateDeduction('80E', 500000);
    expect(form()).toBe('ITR-1');
    updateDeduction('section24bLetOut', 300000);
    expect(form()).toBe('ITR-2');
    updateDeduction('section24bLetOut', 0);
    expect(form()).toBe('ITR-1');

    setFormType('ITR-2');
    updateDeduction('80C', 100000);
    expect(form()).toBe('ITR-2');

    setIncomeProfile({ broughtForwardPropertyLoss: 1 });
    expect(form()).toBe('ITR-2');
  });

  it('raise the 80D limit from age 60', () => {
    const { setIncomeProfile, updateDeduction } = useTaxStore.getState();
    const claimed = () => useTaxStore.getState().confirmedDeductions['80D'];
    setIncomeProfile({ ageGroup: 'below60' });
    updateDeduction('80D', 100000);
    expect(claimed()).toBe(75000);
    setIncomeProfile({ ageGroup: '60to79' });
    updateDeduction('80D', 100000);
    expect(claimed()).toBe(100000);
  });

  it('are rejected when the choice is not one the app offers', () => {
    for (const bad of [{ ageGroup: '200' }, { employerType: 5 }, { rentReceived: -1 }]) {
      expect(() => sanitizeWorkspacePayload({ incomeProfile: bad })).toThrow(WorkspaceValidationError);
    }
  });
});
