import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialConfirmValues, applyConfirmedValues } from './extractionConfirmValues';
import {
  useTaxStore,
  defaultConfirmedDeductions,
  defaultIncomeProfile,
} from '../store/useTaxStore';
import { buildTaxData, calculateTax } from '../utils/taxCalculator';
import type { CapitalGainsSummary } from '../types';

const store = () => useTaxStore.getState();

const sampleCapitalGainsSummary: CapitalGainsSummary = {
  transactions: [
    {
      isin: 'INE002A01018',
      scripName: 'Reliance Industries',
      assetType: 'EQUITY',
      buyDate: '2023-01-10',
      buyQty: 100,
      buyPrice: 2000,
      sellDate: '2025-06-15',
      sellQty: 100,
      sellPrice: 5000,
    },
  ],
  lots: [
    {
      isin: 'INE002A01018',
      scripName: 'Reliance Industries',
      assetType: 'EQUITY',
      quantity: 100,
      acquisitionDate: '2023-01-10',
      saleDate: '2025-06-15',
      holdingPeriodDays: 887,
      term: 'LONG',
      saleValue: 500000,
      costOfAcquisition: 200000,
      actualCostOfAcquisition: 200000,
      expenses: 0,
      gain: 300000,
    },
  ],
  schedule112A: [
    {
      isin: 'INE002A01018',
      scripName: 'Reliance Industries',
      quantitySold: 100,
      saleValue: 500000,
      costOfAcquisitionAsPerActual: 200000,
      costOfAcquisitionForLTCG: 200000,
      ltcgAmount: 300000,
    },
  ],
  totalStcg: 200000,
  totalLtcg: 300000,
  sourceBroker: 'Zerodha',
  statementFY: 'FY 2025-26',
};

function seedSavedWorkspace() {
  store().setCapitalGainsSummary(sampleCapitalGainsSummary);
  store().setIncomeProfile({
    grossSalary: 1500000,
    tdsDeducted: 120000,
    basicSalary: 600000,
    otherIncome: 50000,
    employerName: 'Acme Corp',
    pfContribution: 60000,
  });
  store().updateDeduction('80C', 150000);
  store().updateDeduction('80D', 25000);
  store().updateDeduction('HRA exemption', 150000);
  store().updateDeduction('80G', 5000);
  store().updateDeduction('80TTA', 0);
}

let session: Record<string, string>;

beforeEach(() => {
  session = {};
  const storage = {
    getItem: (k: string) => session[k] ?? null,
    setItem: (k: string, v: string) => {
      session[k] = v;
    },
    removeItem: (k: string) => {
      delete session[k];
    },
  };
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  store().purgeSession();
});

afterEach(() => {
  store().purgeSession();
  vi.unstubAllGlobals();
});

describe('extractionConfirmValues', () => {
  it('preserves capital gains, basicSalary, formType, HRA exemption, 80G, and 80TTA when confirming unchanged values', () => {
    seedSavedWorkspace();

    const values = initialConfirmValues(
      null,
      store().incomeProfile,
      store().confirmedDeductions
    );
    applyConfirmedValues(values);

    const state = store();
    expect(state.incomeProfile.stcg).toBe(200000);
    expect(state.incomeProfile.ltcg).toBe(300000);
    expect(state.incomeProfile.capitalGainsSummary).toEqual(sampleCapitalGainsSummary);
    expect(state.incomeProfile.basicSalary).toBe(600000);
    expect(state.incomeProfile.otherIncome).toBe(50000);
    expect(state.incomeProfile.hraReceived).toBe(0);
    expect(state.formType).toBe('ITR-2');
    expect(state.confirmedDeductions['HRA exemption']).toBe(150000);
    expect(state.confirmedDeductions['80G']).toBe(5000);
    expect(state.confirmedDeductions['80TTA']).toBe(0);
  });

  it('keeps oldRegime and newRegime totalTaxPayable identical before and after confirming unchanged values', () => {
    seedSavedWorkspace();

    const before = calculateTax(
      buildTaxData(store().incomeProfile, store().confirmedDeductions)
    );

    const values = initialConfirmValues(
      null,
      store().incomeProfile,
      store().confirmedDeductions
    );
    applyConfirmedValues(values);

    const after = calculateTax(
      buildTaxData(store().incomeProfile, store().confirmedDeductions)
    );

    expect(after.oldRegime.totalTaxPayable).toBe(before.oldRegime.totalTaxPayable);
    expect(after.newRegime.totalTaxPayable).toBe(before.newRegime.totalTaxPayable);
  });

  it('editing grossSalary and hraExemption changes only those fields', () => {
    seedSavedWorkspace();
    const beforeIncomeProfile = { ...store().incomeProfile };
    const beforeDeductions = { ...store().confirmedDeductions };

    const values = initialConfirmValues(
      null,
      store().incomeProfile,
      store().confirmedDeductions
    );
    applyConfirmedValues({
      ...values,
      grossSalary: 1800000,
      hraExemption: 90000,
    });

    expect(store().incomeProfile).toEqual({
      ...beforeIncomeProfile,
      grossSalary: 1800000,
    });
    expect(store().confirmedDeductions).toEqual({
      ...beforeDeductions,
      'HRA exemption': 90000,
      hraExemption: 90000,
    });
    expect(store().formType).toBe('ITR-2');
  });

  it('initialConfirmValues uses extractedData.hraExemption when provided, else the saved HRA exemption', () => {
    const incomeProfile = { ...defaultIncomeProfile, hraReceived: 220000 };
    const confirmedDeductions = { ...defaultConfirmedDeductions, 'HRA exemption': 150000 };

    expect(
      initialConfirmValues({ hraExemption: 75000 }, incomeProfile, confirmedDeductions).hraExemption
    ).toBe(75000);

    expect(
      initialConfirmValues({ hraExemption: 0 }, incomeProfile, confirmedDeductions).hraExemption
    ).toBe(0);

    expect(
      initialConfirmValues({}, incomeProfile, confirmedDeductions).hraExemption
    ).toBe(150000);

    expect(
      initialConfirmValues(null, incomeProfile, confirmedDeductions).hraExemption
    ).toBe(150000);

    expect(
      initialConfirmValues(null, incomeProfile, { ...defaultConfirmedDeductions, 'HRA exemption': 0 }).hraExemption
    ).toBe(0);
  });

  it('keeps the 80C fallback to pfContribution when 80C is 0', () => {
    store().setIncomeProfile({
      grossSalary: 1000000,
      pfContribution: 60000,
      employerName: 'Acme Corp',
    });

    const values = initialConfirmValues(
      null,
      store().incomeProfile,
      store().confirmedDeductions
    );
    applyConfirmedValues(values);

    expect(store().confirmedDeductions['80C']).toBe(60000);
  });
});
