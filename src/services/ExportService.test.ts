import { buildTaxData } from '../utils/taxCalculator';
import { describe, it, expect } from 'vitest';
import { ExportService } from './ExportService';
import { TaxData, CapitalGainsSummary } from '../types';

// Baseline builder, same convention as taxCalculator.test.ts's baseInput().
function baseTaxData(overrides: Partial<TaxData> = {}): TaxData {
  return {
    assessmentYear: '2026-27',
    grossSalary: 850000,
    hraExemption: 50000,
    ltaExemption: 0,
    standardDeductionOld: 50000,
    standardDeductionNew: 75000,
    otherIncome: 0,
    deduction80C: 0,
    deduction80D: 0,
    deduction80TTA: 0,
    deduction80G: 0,
    section24b: 0,
    tdsDeducted: 15000,
    ...overrides,
  };
}

function baseSummary(overrides: Partial<CapitalGainsSummary> = {}): CapitalGainsSummary {
  return {
    transactions: [],
    lots: [],
    schedule112A: [
      {
        isin: 'INE002A01018',
        scripName: 'RELIANCE',
        quantitySold: 10,
        saleValue: 15000,
        costOfAcquisitionAsPerActual: 10000,
        costOfAcquisitionForLTCG: 10000,
        ltcgAmount: 5000,
      },
    ],
    totalStcg: 2000,
    totalLtcg: 5000,
    sourceBroker: 'Zerodha (Console Tax P&L)',
    ...overrides,
  };
}

describe('ExportService.generateFilingPayload -- capital gains block', () => {
  it('omits capitalGains entirely for ITR-1', () => {
    const payload = ExportService.generateFilingPayload(baseTaxData({ stcg: 5000 }), 'ITR-1');
    expect(payload.incomeDetails.capitalGains).toBeUndefined();
  });

  it('includes shortTerm/longTerm/taxableLongTermAfterExemption for ITR-2 using the centralized exemption constant', () => {
    const payload = ExportService.generateFilingPayload(baseTaxData({ stcg: 3000, ltcg: 200000 }), 'ITR-2');
    expect(payload.incomeDetails.capitalGains).toMatchObject({
      shortTerm: 3000,
      longTerm: 200000,
      taxableLongTermAfterExemption: 75000, // 200000 - 125000
    });
  });

  it('sets a short-term loss off before the exemption and reports what is carried forward', () => {
    const payload = ExportService.generateFilingPayload(baseTaxData({ stcg: -50000, ltcg: 200000 }), 'ITR-2');
    expect(payload.incomeDetails.capitalGains).toMatchObject({
      shortTerm: -50000,
      taxableLongTermAfterExemption: 25000, // 200000 - 50000 - 125000
      shortTermLossCarriedForward: 0,
      longTermLossCarriedForward: 0,
    });
  });

  it('omits schedule112A when there is no uploaded capital gains statement', () => {
    const payload = ExportService.generateFilingPayload(baseTaxData({ stcg: 3000, ltcg: 5000 }), 'ITR-2');
    expect(payload.incomeDetails.capitalGains?.schedule112A).toBeUndefined();
  });

  it('includes the scrip-wise schedule112A array when stcg/ltcg reconcile with the uploaded summary', () => {
    const summary = baseSummary();
    const taxData = baseTaxData({ stcg: summary.totalStcg, ltcg: summary.totalLtcg, capitalGainsSummary: summary });
    const payload = ExportService.generateFilingPayload(taxData, 'ITR-2');
    expect(payload.incomeDetails.capitalGains?.schedule112A).toEqual(summary.schedule112A);
  });

  it('marks schedule112A as unreconciled rather than emitting a stale schedule when stcg/ltcg were edited after upload', () => {
    const summary = baseSummary({ totalStcg: 2000, totalLtcg: 5000 });
    // User hand-edited ltcg after the statement was uploaded -- no longer matches summary.totalLtcg.
    const taxData = baseTaxData({ stcg: 2000, ltcg: 9999, capitalGainsSummary: summary });
    const payload = ExportService.generateFilingPayload(taxData, 'ITR-2');
    expect(payload.incomeDetails.capitalGains?.schedule112A).toMatchObject({ status: 'unreconciled' });
  });

  it('still treats stcg/ltcg within a 1-rupee tolerance as reconciled (rounding, not an edit)', () => {
    const summary = baseSummary({ totalStcg: 2000, totalLtcg: 5000 });
    const taxData = baseTaxData({ stcg: 2000, ltcg: 5000.4, capitalGainsSummary: summary });
    const payload = ExportService.generateFilingPayload(taxData, 'ITR-2');
    expect(payload.incomeDetails.capitalGains?.schedule112A).toEqual(summary.schedule112A);
  });
});

describe('ExportService.generateFilingPayload - amounts used', () => {
  it('exports the amounts the tax calculation used, not the amounts entered', () => {
    // Old regime wins here because of the deductions.
    const taxData = buildTaxData(
      { grossSalary: 1500000, basicSalary: 400000, rentReceived: 100000, ageGroup: '60to79' },
      { '80C': 150000, '80D': 75000, '80CCD(1B)': 50000, '80CCD(2)': 90000, '80TTB': 60000, section24bLetOut: 900000, '80E': 200000 }
    );
    const payload = ExportService.generateFilingPayload(taxData, 'ITR-1');

    expect(payload.incomeDetails).toMatchObject({
      standardDeduction: 50000,
      houseProperty: { netRent: 70000, loanInterestDeducted: 270000 },
    });
    expect(payload.deductionsChapterVIA).toMatchObject({
      section80CCD2: 40000,
      section80TTA: 0,
      section80TTB: 50000,
    });
  });
});
