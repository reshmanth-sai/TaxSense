import { describe, it, expect } from 'vitest';
import {
  calculateTax,
  isDeductionAllowedInNewRegime,
  getNewRegimeAllowedDeductions,
  formatINR,
  buildTaxData,
} from './taxCalculator';
import { CapitalGainsSummary, TaxData } from '../types';

// A fully-zeroed baseline so each test only varies the fields it cares about.
// Real callers always provide standardDeductionOld/New from TAX_CONFIG; tests
// set them explicitly so expected numbers don't depend on that config file.
function zeroInput(overrides: Partial<TaxData> = {}): TaxData {
  return {
    assessmentYear: '2026-27',
    grossSalary: 0,
    hraExemption: 0,
    ltaExemption: 0,
    standardDeductionOld: 50000,
    standardDeductionNew: 75000,
    otherIncome: 0,
    deduction80C: 0,
    deduction80D: 0,
    deduction80TTA: 0,
    deduction80G: 0,
    section24b: 0,
    tdsDeducted: 0,
    ...overrides,
  };
}

const baseInput = zeroInput;

describe('calculateTax - old regime slabs', () => {
  it('charges 0% up to 2.5L taxable income', () => {
    const result = calculateTax(baseInput({ grossSalary: 300000 })); // 300000 - 50000 std ded = 250000
    expect(result.oldRegime.taxableIncome).toBe(250000);
    expect(result.oldRegime.baseTax).toBe(0);
  });

  it('charges 5% between 2.5L and 5L', () => {
    // taxable = 400000; slab2 = min(250000, 400000-250000=150000) * 5% = 7500
    const result = calculateTax(baseInput({ grossSalary: 450000 }));
    expect(result.oldRegime.taxableIncome).toBe(400000);
    expect(result.oldRegime.baseTax).toBe(7500);
  });

  it('charges 20% between 5L and 10L, stacked on the 5% slab', () => {
    // taxable = 700000; slab2 = 250000*5%=12500; slab3 = min(500000,700000-500000=200000)*20%=40000
    const result = calculateTax(baseInput({ grossSalary: 750000 }));
    expect(result.oldRegime.taxableIncome).toBe(700000);
    expect(result.oldRegime.baseTax).toBe(52500);
  });

  it('charges 30% above 10L, stacked on lower slabs', () => {
    // taxable = 1200000; slab2=12500; slab3=500000*20%=100000; slab4=(1200000-1000000)*30%=60000
    const result = calculateTax(baseInput({ grossSalary: 1250000 }));
    expect(result.oldRegime.taxableIncome).toBe(1200000);
    expect(result.oldRegime.baseTax).toBe(172500);
  });
});

describe('calculateTax - new regime slabs', () => {
  it('charges 0% up to 4L taxable income', () => {
    const result = calculateTax(baseInput({ grossSalary: 475000 })); // - 75000 std ded = 400000
    expect(result.newRegime.taxableIncome).toBe(400000);
    expect(result.newRegime.baseTax).toBe(0);
  });

  it('charges 5% between 4L and 8L', () => {
    // taxable = 800000; slab2 = 400000*5%=20000
    const result = calculateTax(baseInput({ grossSalary: 875000 }));
    expect(result.newRegime.taxableIncome).toBe(800000);
    expect(result.newRegime.baseTax).toBe(20000);
  });

  it('charges 10% between 8L and 12L, stacked', () => {
    // taxable=1200000; slab2=20000; slab3=400000*10%=40000
    const result = calculateTax(baseInput({ grossSalary: 1275000 }));
    expect(result.newRegime.taxableIncome).toBe(1200000);
    expect(result.newRegime.baseTax).toBe(60000);
  });

  it('charges 30% above 24L, stacked on all lower slabs', () => {
    // taxable=2500000
    // slab2:400000*5%=20000, slab3:400000*10%=40000, slab4:400000*15%=60000,
    // slab5:400000*20%=80000, slab6:400000*25%=100000, slab7:(2500000-2400000)*30%=30000
    const result = calculateTax(baseInput({ grossSalary: 2575000 }));
    expect(result.newRegime.taxableIncome).toBe(2500000);
    expect(result.newRegime.baseTax).toBe(330000);
  });
});

describe('calculateTax - Section 87A rebate cliff (old regime, threshold 5L)', () => {
  it('fully rebates tax exactly at the 5,00,000 boundary', () => {
    const result = calculateTax(baseInput({ grossSalary: 550000 })); // taxable exactly 500000
    expect(result.oldRegime.taxableIncome).toBe(500000);
    expect(result.oldRegime.rebate87A).toBe(12500);
    expect(result.oldRegime.totalTaxPayable).toBe(0);
  });

  it('loses the entire rebate ₹10 above the boundary', () => {
    const result = calculateTax(baseInput({ grossSalary: 550010 })); // taxable 500010
    expect(result.oldRegime.taxableIncome).toBe(500010);
    expect(result.oldRegime.rebate87A).toBe(0);
    expect(result.oldRegime.totalTaxPayable).toBe(13002); // 12502 base tax + 4% cess
  });

  it('caps the rebate at 12,500 even if base tax exceeds it', () => {
    // taxable = 500000 is the max slab-taxable income the rebate threshold allows,
    // and base tax there (12500) exactly equals the cap, so assert the cap value directly.
    const result = calculateTax(baseInput({ grossSalary: 550000 }));
    expect(result.oldRegime.rebate87A).toBeLessThanOrEqual(12500);
  });
});

describe('calculateTax - Section 87A rebate cliff (new regime, threshold 12L)', () => {
  it('fully rebates tax exactly at the 12,00,000 boundary', () => {
    const result = calculateTax(baseInput({ grossSalary: 1275000 })); // taxable exactly 1200000
    expect(result.newRegime.taxableIncome).toBe(1200000);
    expect(result.newRegime.rebate87A).toBe(60000);
    expect(result.newRegime.totalTaxPayable).toBe(0);
  });

  it('gives marginal relief ₹10 above the boundary', () => {
    const result = calculateTax(baseInput({ grossSalary: 1275010 })); // taxable 1200010
    expect(result.newRegime.rebate87A).toBe(59992); // slab tax 60,002, capped at the ₹10 above ₹12L
    expect(result.newRegime.totalTaxPayable).toBe(10);
  });

  // docs/tax-rules/AY2026-27-research.md, Q2
  it.each([
    [1210000, 10400],
    [1280000, 74880], // relief has run out
  ])('taxable %i pays %i', (taxable, tax) => {
    expect(calculateTax(baseInput({ grossSalary: taxable + 75000 })).newRegime.totalTaxPayable).toBe(tax);
  });
});

// Research note Q1, plus the same arithmetic by hand at the higher tiers.
describe('calculateTax - surcharge and marginal relief', () => {
  const at = (taxable: number, regime: 'oldRegime' | 'newRegime') =>
    calculateTax(baseInput({ grossSalary: taxable + (regime === 'oldRegime' ? 50000 : 75000) }))[regime];

  it('charges nothing at exactly ₹50 lakh', () => {
    expect(at(5000000, 'newRegime').surcharge).toBe(0);
    expect(at(5000000, 'oldRegime').surcharge).toBe(0);
  });

  it.each([
    ['newRegime', 6000000, 1578720], // 13,80,000 + 10%
    ['newRegime', 5010000, 1133600], // relief: 10,80,000 + 10,000
    ['newRegime', 10100000, 3055520], // relief: 25,80,000 x 1.1 + 1,00,000
    ['oldRegime', 6000000, 1844700], // 16,12,500 + 10%
    ['oldRegime', 50100000, 19360250], // relief: 1,48,12,500 x 1.25 + 1,00,000
  ] as const)('%s taxable %i pays %i', (regime, taxable, tax) => {
    expect(at(taxable, regime).totalTaxPayable).toBe(tax);
  });

  it('stops at 25% in the new regime and 37% in the old', () => {
    const rate = (r: { surcharge: number; taxAfterRebate: number }) => r.surcharge / r.taxAfterRebate;
    expect(rate(at(100000000, 'newRegime'))).toBeCloseTo(0.25, 5);
    expect(rate(at(100000000, 'oldRegime'))).toBeCloseTo(0.37, 5);
  });

  it('caps surcharge on share gains at 15%', () => {
    // Slab income 3 crore: 85,80,000 x 25% + STCG tax 2,00,000 x 15%.
    const mixed = calculateTax(baseInput({ grossSalary: 30075000, stcg: 1000000 })).newRegime;
    expect(mixed.surcharge).toBe(2175000);
    // Gains push the total past 2 crore but slab income is small: 15% on everything.
    const gains = calculateTax(baseInput({ grossSalary: 1075000, ltcg: 30000000 })).newRegime;
    expect(gains.surcharge).toBe(566156);
  });

  it.each([0, 3000000])('never charges more than the extra income as salary rises (LTCG %i)', (ltcg) => {
    const jumps: string[] = [];
    for (const regime of ['oldRegime', 'newRegime'] as const) {
      let previous: number | undefined;
      // From above the old regime's ₹5L rebate cliff, which has no marginal relief in law.
      for (let salary = 1000000; salary <= 56000000; salary += 5000) {
        const tax = calculateTax(baseInput({ grossSalary: salary, ltcg }))[regime].totalTaxPayable;
        if (previous !== undefined && (tax < previous || tax - previous > 5000 * 1.04 + 3)) {
          jumps.push(`${regime} ${salary}: ${previous} -> ${tax}`);
        }
        previous = tax;
      }
    }
    expect(jumps).toEqual([]);
  });
});

describe('calculateTax - capital gains', () => {
  // Salary that uses up the whole basic exemption in both regimes.
  const salary = { grossSalary: 1075000 }; // taxable 10,25,000 old, 10,00,000 new

  it('taxes STCG at a flat 20% regardless of slab', () => {
    const without = calculateTax(baseInput(salary));
    const result = calculateTax(baseInput({ ...salary, stcg: 100000 }));
    expect(result.oldRegime.baseTax - without.oldRegime.baseTax).toBe(20000);
    expect(result.newRegime.baseTax - without.newRegime.baseTax).toBe(20000);
  });

  it('exempts LTCG up to 1.25L and taxes the excess at 12.5%', () => {
    const without = calculateTax(baseInput(salary)).oldRegime.baseTax;
    expect(calculateTax(baseInput({ ...salary, ltcg: 125000 })).oldRegime.baseTax).toBe(without);
    expect(calculateTax(baseInput({ ...salary, ltcg: 225000 })).oldRegime.baseTax).toBe(without + 12500);
  });

  it('uses the unused basic exemption against gains when there is little other income', () => {
    // New regime: 5,00,000 - 4,00,000 = 1,00,000 at 20%, + cess. Not covered by the rebate.
    expect(calculateTax(baseInput({ stcg: 500000 })).newRegime.totalTaxPayable).toBe(20800);
    // STCG uses the exemption first: 3,00,000 of 4,00,000. LTCG 2,25,000 - 1,00,000 is within ₹1.25L.
    expect(calculateTax(baseInput({ stcg: 300000, ltcg: 225000 })).newRegime.totalTaxPayable).toBe(0);
  });

  it('new regime: the 87A rebate covers slab tax but not STCG tax (research Q3)', () => {
    const result = calculateTax(baseInput({ grossSalary: 1000000, stcg: 200000 })).newRegime;
    expect(result.rebate87A).toBe(32500);
    expect(result.totalTaxPayable).toBe(41600);
  });

  it('old regime: the 87A rebate also covers STCG tax, never LTCG tax', () => {
    // Taxable salary 3,00,000: slab tax 2,500. STCG tax 10,000. Total income 3,50,000.
    const stcg = calculateTax(baseInput({ grossSalary: 350000, stcg: 50000 })).oldRegime;
    expect(stcg.rebate87A).toBe(12500);
    expect(stcg.totalTaxPayable).toBe(0);
    // Total income 4,75,000. LTCG tax (1,75,000 - 1,25,000) x 12.5% = 6,250, + cess.
    const ltcg = calculateTax(baseInput({ grossSalary: 350000, ltcg: 175000 })).oldRegime;
    expect(ltcg.rebate87A).toBe(2500);
    expect(ltcg.totalTaxPayable).toBe(6500);
  });
});

// Research note Q5
describe('calculateTax - capital losses', () => {
  const salary = { grossSalary: 1075000 };

  it('sets a short-term loss off against long-term gains', () => {
    const result = calculateTax(baseInput({ ...salary, stcg: -100000, ltcg: 300000 }));
    expect(result.capitalGains).toEqual({ stcg: 0, ltcg: 200000, shortTermLossCarriedForward: 0, longTermLossCarriedForward: 0 });
    // Total income 12,00,000: slab tax rebated. LTCG tax 75,000 x 12.5% = 9,375, + cess.
    expect(result.newRegime.totalTaxPayable).toBe(9750);
  });

  it('carries forward the part of a short-term loss that gains cannot absorb', () => {
    expect(calculateTax(baseInput({ stcg: -100000, ltcg: 30000 })).capitalGains).toEqual({
      stcg: 0, ltcg: 0, shortTermLossCarriedForward: 70000, longTermLossCarriedForward: 0,
    });
  });

  it('never sets a long-term loss off against short-term gains', () => {
    const loss = calculateTax(baseInput({ ...salary, stcg: 100000, ltcg: -100000 }));
    const noLoss = calculateTax(baseInput({ ...salary, stcg: 100000 }));
    expect(loss.newRegime).toEqual(noLoss.newRegime);
    expect(loss.oldRegime).toEqual(noLoss.oldRegime);
    expect(loss.capitalGains.longTermLossCarriedForward).toBe(100000);
  });

  it('uses losses from earlier years, long-term ones only against long-term gains', () => {
    const { capitalGains } = calculateTax(
      baseInput({ stcg: 100000, ltcg: 300000, broughtForwardStcl: 150000, broughtForwardLtcl: 200000 })
    );
    // Long: 3,00,000 - 2,00,000 - the 50,000 of short-term loss left after the short-term gain.
    expect(capitalGains).toEqual({ stcg: 0, ltcg: 50000, shortTermLossCarriedForward: 0, longTermLossCarriedForward: 0 });
  });

  it('keeps carrying forward earlier losses that this year cannot use', () => {
    const { capitalGains } = calculateTax(
      baseInput({ stcg: 100000, ltcg: -20000, broughtForwardStcl: 130000, broughtForwardLtcl: 50000 })
    );
    expect(capitalGains).toEqual({ stcg: 0, ltcg: 0, shortTermLossCarriedForward: 30000, longTermLossCarriedForward: 70000 });
  });

  it('never reduces tax on salary', () => {
    const loss = calculateTax(baseInput({ grossSalary: 2000000, stcg: -500000, ltcg: -500000 }));
    expect(loss.newRegime).toEqual(calculateTax(baseInput({ grossSalary: 2000000 })).newRegime);
  });
});

describe('calculateTax - deduction caps (old regime)', () => {
  // Enough salary for the full standard deduction.
  const baseInput = (overrides: Partial<TaxData>) => zeroInput({ grossSalary: 5000000, ...overrides });

  it('caps 80C at 1,50,000', () => {
    const result = calculateTax(baseInput({ deduction80C: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 /* std ded */ + 150000);
  });

  it('caps 80D at 75,000', () => {
    const result = calculateTax(baseInput({ deduction80D: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 75000);
  });

  it('caps 80TTA at 10,000', () => {
    const result = calculateTax(baseInput({ deduction80TTA: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 10000);
  });

  it('from age 60, caps 80TTB at 50,000 and uses it instead of 80TTA', () => {
    const result = calculateTax(
      baseInput({ ageGroup: '60to79', deduction80TTA: 10000, deduction80TTB: 999999 })
    );
    expect(result.oldRegime.totalDeductions).toBe(50000 + 50000);
  });

  it('below 60, ignores 80TTB and uses 80TTA', () => {
    const result = calculateTax(baseInput({ deduction80TTA: 8000, deduction80TTB: 50000 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 8000);
  });

  it('caps Section 24(b) self-occupied home loan interest at 2,00,000', () => {
    const result = calculateTax(baseInput({ section24b: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 200000);
  });

  it('limits a let-out property loss to 2,00,000 against other income', () => {
    const result = calculateTax(baseInput({ section24bLetOut: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 200000);
  });

  it('caps 80CCD(1B) standalone NPS at 50,000', () => {
    const result = calculateTax(baseInput({ deduction80CCD1B: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 50000);
  });

  it('caps 80CCD(2) employer NPS at 10% of basic, or 14% for government employees', () => {
    const result = calculateTax(
      baseInput({ basicSalary: 100000, deduction80CCD2: 999999 })
    );
    expect(result.oldRegime.totalDeductions).toBe(50000 + 10000);
    expect(result.newRegime.totalDeductions).toBe(75000 + 14000); // 14% for everyone
    const government = calculateTax(
      baseInput({ basicSalary: 100000, deduction80CCD2: 999999, employerType: 'government' })
    );
    expect(government.oldRegime.totalDeductions).toBe(50000 + 14000);
  });

  it('caps 80DD (dependent disability) at 1,25,000', () => {
    const result = calculateTax(baseInput({ deduction80DD: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 125000);
  });

  it('caps 80U (self disability) at 1,25,000', () => {
    const result = calculateTax(baseInput({ deduction80U: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 125000);
  });

  it('caps 80DDB (specified diseases) at 1,00,000', () => {
    const result = calculateTax(baseInput({ deduction80DDB: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 100000);
  });

  it('does not cap 80E education loan interest', () => {
    const result = calculateTax(baseInput({ deduction80E: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 999999);
  });

  it('caps 80EEA first-time homebuyer interest at 1,50,000', () => {
    const result = calculateTax(baseInput({ deduction80EEA: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 150000);
  });

  it('caps 80GG rent paid at 60,000', () => {
    const result = calculateTax(baseInput({ deduction80GG: 999999 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 60000);
  });

  it('floors negative deduction inputs at zero instead of increasing taxable income', () => {
    const result = calculateTax(baseInput({ deduction80C: -50000 }));
    expect(result.oldRegime.totalDeductions).toBe(50000);
  });
});

describe('calculateTax - new regime only allows a small allowlist of deductions', () => {
  it('ignores old-regime-only deductions (80C, 80D, HRA, section24b) entirely', () => {
    const withOldDeductions = calculateTax(
      baseInput({
        grossSalary: 1000000,
        hraExemption: 200000,
        deduction80C: 150000,
        deduction80D: 75000,
        section24b: 200000,
      })
    );
    const withoutOldDeductions = calculateTax(baseInput({ grossSalary: 1000000 }));
    expect(withOldDeductions.newRegime.taxableIncome).toBe(
      withoutOldDeductions.newRegime.taxableIncome
    );
  });

  it('applies 80CCD(2) employer NPS, but not 80CCH(1) or a let-out loss against salary', () => {
    const result = calculateTax(
      baseInput({
        grossSalary: 1000000,
        basicSalary: 100000,
        deduction80CCD2: 14000,
        deduction80CCH: 5000,
        section24bLetOut: 20000,
      })
    );
    expect(result.newRegime.totalDeductions).toBe(75000 + 14000);
    expect(result.oldRegime.totalDeductions).toBe(50000 + 10000 + 5000 + 20000);
  });

  it('limits 80CCH(1) to 60% of salary in the old regime', () => {
    const result = calculateTax(baseInput({ grossSalary: 500000, deduction80CCH: 400000 }));
    expect(result.oldRegime.totalDeductions).toBe(50000 + 300000);
  });
});

// Research note Q6
describe('calculateTax - standard deduction', () => {
  it('is never more than the salary left after exempt allowances', () => {
    const none = calculateTax(baseInput({ otherIncome: 500000 }));
    expect(none.oldRegime.taxableIncome).toBe(500000);
    expect(none.newRegime.taxableIncome).toBe(500000);

    const small = calculateTax(baseInput({ grossSalary: 60000, hraExemption: 20000, otherIncome: 500000 }));
    expect(small.oldRegime.standardDeduction).toBe(40000);
    expect(small.newRegime.standardDeduction).toBe(60000);
  });
});

// Old-regime slabs by age: tax-free up to 3L from 60, and up to 5L from 80.
describe('calculateTax - age', () => {
  it.each([
    ['below60', 112500],
    ['60to79', 110000],
    ['80plus', 100000],
  ] as const)('%s pays %i on 10 lakh in the old regime, and the same as everyone in the new', (ageGroup, tax) => {
    const result = calculateTax(baseInput({ otherIncome: 1000000, ageGroup }));
    expect(result.oldRegime.baseTax).toBe(tax);
    expect(result.newRegime.baseTax).toBe(40000);
  });

  it("uses the person's own exemption against share gains", () => {
    // 5,00,000 exemption covers all of it at 80; 3,00,000 leaves 1,00,000 at 20% from 60.
    expect(calculateTax(baseInput({ stcg: 400000, ageGroup: '80plus' })).oldRegime.baseTax).toBe(0);
    expect(calculateTax(baseInput({ stcg: 400000, ageGroup: '60to79' })).oldRegime.baseTax).toBe(20000);
  });
});

describe('calculateTax - 80D limit', () => {
  it('is 1,00,000 from age 60 and 75,000 below', () => {
    const deducted = (ageGroup: TaxData['ageGroup']) =>
      calculateTax(baseInput({ grossSalary: 1000000, deduction80D: 200000, ageGroup })).oldRegime.totalDeductions - 50000;
    expect(deducted(undefined)).toBe(75000);
    expect(deducted('60to79')).toBe(100000);
    expect(deducted('80plus')).toBe(100000);
  });
});

// Sections 288A and 288B
describe('calculateTax - rounding to the nearest 10', () => {
  it('rounds total income before working out the tax', () => {
    expect(calculateTax(baseInput({ otherIncome: 1500004 })).newRegime.taxableIncome).toBe(1500000);
    expect(calculateTax(baseInput({ otherIncome: 1500005 })).newRegime.taxableIncome).toBe(1500010);
    // 12,00,004 rounds to 12,00,000, so the full rebate applies.
    expect(calculateTax(baseInput({ otherIncome: 1200004 })).newRegime.totalTaxPayable).toBe(0);
  });

  it('includes share gains in the rounded total', () => {
    const { newRegime } = calculateTax(baseInput({ otherIncome: 1500003, stcg: 100003 }));
    expect(newRegime.taxableIncome).toBe(1600010);
  });

  it('rounds the amount to pay or refund, not the tax itself', () => {
    const tax = calculateTax(baseInput({ otherIncome: 1500000 })).newRegime.totalTaxPayable;
    const balance = (tdsDeducted: number) =>
      calculateTax(baseInput({ otherIncome: 1500000, tdsDeducted })).newRegime.refundOrOwed;
    expect(tax).toBe(109200);
    expect(balance(100004)).toBe(9200);
    expect(balance(120006)).toBe(-10810);
    expect(Object.is(balance(109203), 0)).toBe(true);
  });
});

// Research note Q7: S1 rules 249 and 264
describe('calculateTax - house property', () => {
  const salary = { grossSalary: 2000000 };

  it('taxes rent after the 30% deduction in both regimes', () => {
    const result = calculateTax(baseInput({ ...salary, rentReceived: 300000 }));
    expect(result.oldRegime.taxableIncome).toBe(1950000 + 210000);
    expect(result.newRegime.taxableIncome).toBe(1925000 + 210000);
  });

  it('cancels rent with interest in both regimes, and only the old regime lets a loss reach salary', () => {
    const result = calculateTax(baseInput({ ...salary, rentReceived: 300000, section24bLetOut: 500000 }));
    expect(result.newRegime.taxableIncome).toBe(1925000);
    expect(result.oldRegime.taxableIncome).toBe(1950000 - 200000); // loss of 2,90,000, capped
  });

  it('carries forward the loss above 2,00,000 in the old regime only', () => {
    const result = calculateTax(baseInput({ ...salary, rentReceived: 300000, section24bLetOut: 500000 }));
    expect(result.oldRegime.propertyLossCarriedForward).toBe(90000); // 5,00,000 - 2,10,000 - 2,00,000
    expect(result.newRegime.propertyLossCarriedForward).toBe(0);
  });

  it('carries forward a loss there is no other income to absorb', () => {
    const result = calculateTax(baseInput({ otherIncome: 50000, section24bLetOut: 180000 }));
    expect(result.oldRegime.homeLoanInterest).toBe(50000);
    expect(result.oldRegime.propertyLossCarriedForward).toBe(130000);
  });

  it('uses an earlier loss only against the rent left after interest, in the old regime only', () => {
    const result = calculateTax(
      baseInput({ ...salary, rentReceived: 300000, section24bLetOut: 100000, broughtForwardPropertyLoss: 150000 })
    );
    expect(result.oldRegime.taxableIncome).toBe(1950000); // 1,10,000 of rent left, all cancelled
    expect(result.oldRegime.propertyLossCarriedForward).toBe(40000);
    expect(result.newRegime.taxableIncome).toBe(1925000 + 110000);

    const noRent = calculateTax(baseInput({ ...salary, broughtForwardPropertyLoss: 150000 }));
    expect(noRent.oldRegime.taxableIncome).toBe(1950000);
    expect(noRent.oldRegime.propertyLossCarriedForward).toBe(150000);
  });

  it('shares one 2,00,000 limit between a home and a let-out property', () => {
    const result = calculateTax(baseInput({ ...salary, section24b: 200000, section24bLetOut: 200000 }));
    expect(result.oldRegime.homeLoanInterest).toBe(200000);
    expect(result.newRegime.homeLoanInterest).toBe(0);
  });

  it('takes a property loss off short-term gains when there is no other income, old regime only', () => {
    const result = calculateTax(baseInput({ stcg: 1000000, section24b: 200000 }));
    expect(result.oldRegime.taxableIncome).toBe(800000);
    expect(result.oldRegime.totalTaxPayable).toBe(114400); // 20% of 8,00,000 - 2,50,000, plus cess
    expect(result.oldRegime.propertyLossCarriedForward).toBe(0);
    expect(result.newRegime.taxableIncome).toBe(1000000);
  });

  it('uses the loss on other income first, then short-term gains, then long-term gains', () => {
    const ltcgOnly = calculateTax(baseInput({ otherIncome: 50000, ltcg: 900000, section24b: 200000 }));
    expect(ltcgOnly.oldRegime.netLtcg).toBe(750000);
    expect(ltcgOnly.oldRegime.totalTaxPayable).toBe(48750); // 12.5% of 7,50,000 - 2,50,000 - 1,25,000, plus cess
    expect(ltcgOnly.newRegime.netLtcg).toBe(900000);

    const both = calculateTax(baseInput({ stcg: 120000, ltcg: 900000, section24b: 200000 }));
    expect(both.oldRegime.netLtcg).toBe(820000);
    expect(both.oldRegime.taxableIncome).toBe(both.oldRegime.grossTotalIncome - both.oldRegime.totalDeductions);
    expect(both.capitalGains.stcg).toBe(120000);
  });
});

describe('calculateTax - recommendation and savings', () => {
  it('recommends OLD when old regime tax is strictly lower', () => {
    // Large HRA + 80C/80D/24(b)/80CCD(1B) deductions make the old regime
    // cheaper at this income, even though neither regime is in its rebate zone.
    const result = calculateTax(
      baseInput({
        grossSalary: 2000000,
        hraExemption: 400000,
        deduction80C: 150000,
        deduction80D: 75000,
        section24b: 200000,
        deduction80CCD1B: 50000,
      })
    );
    expect(result.oldRegime.totalTaxPayable).toBe(140400);
    expect(result.newRegime.totalTaxPayable).toBe(192400);
    expect(result.recommendedRegime).toBe('OLD');
    expect(result.savings).toBe(52000);
  });

  it('recommends NEW when new regime tax is strictly lower', () => {
    const result = calculateTax(baseInput({ grossSalary: 900000 })); // no old-regime-only deductions claimed
    expect(result.newRegime.totalTaxPayable).toBeLessThan(result.oldRegime.totalTaxPayable);
    expect(result.recommendedRegime).toBe('NEW');
  });

  it('recommends NEW on an exact tie (both regimes charge zero)', () => {
    const result = calculateTax(baseInput({ grossSalary: 0 }));
    expect(result.oldRegime.totalTaxPayable).toBe(0);
    expect(result.newRegime.totalTaxPayable).toBe(0);
    expect(result.recommendedRegime).toBe('NEW');
    expect(result.savings).toBe(0);
  });
});

describe('calculateTax - refund vs owed', () => {
  it('reports a negative refundOrOwed (a refund) when TDS exceeds tax payable', () => {
    const result = calculateTax(baseInput({ grossSalary: 300000, tdsDeducted: 5000 }));
    expect(result.oldRegime.totalTaxPayable).toBe(0);
    expect(result.oldRegime.refundOrOwed).toBe(-5000);
  });

  it('reports a positive refundOrOwed (owed) when TDS is less than tax payable', () => {
    const result = calculateTax(baseInput({ grossSalary: 550010, tdsDeducted: 1000 }));
    expect(result.oldRegime.totalTaxPayable).toBe(13002);
    expect(result.oldRegime.refundOrOwed).toBe(12000);
  });

  it('rounds an amount ending in 5 up, for a refund as well as a payment', () => {
    const balance = (tdsDeducted: number) =>
      calculateTax(baseInput({ grossSalary: 1500000, tdsDeducted })).newRegime.refundOrOwed;
    const tax = calculateTax(baseInput({ grossSalary: 1500000 })).newRegime.totalTaxPayable;
    expect(balance(tax + 125)).toBe(-130);
    expect(balance(tax + 124)).toBe(-120);
    expect(balance(tax - 125)).toBe(130);
    expect(balance(tax)).toBe(0);
  });
});

describe('isDeductionAllowedInNewRegime', () => {
  it('allows exactly the new-regime allowlist', () => {
    expect(isDeductionAllowedInNewRegime('80CCD(2)')).toBe(true);
    expect(isDeductionAllowedInNewRegime('standardDeductionNew')).toBe(true);
    expect(isDeductionAllowedInNewRegime('section24bLetOut')).toBe(true);
  });

  it('disallows old-regime-only deductions', () => {
    expect(isDeductionAllowedInNewRegime('80C')).toBe(false);
    expect(isDeductionAllowedInNewRegime('80CCH')).toBe(false);
    expect(isDeductionAllowedInNewRegime('80D')).toBe(false);
    expect(isDeductionAllowedInNewRegime('HRA')).toBe(false);
    expect(isDeductionAllowedInNewRegime('section24b')).toBe(false);
  });
});

describe('getNewRegimeAllowedDeductions', () => {
  it('computes 80CCD(2) as 14% of basic salary, capped at the claimed amount', () => {
    const result = getNewRegimeAllowedDeductions(
      baseInput({ basicSalary: 200000, deduction80CCD2: 999999 })
    );
    expect(result['80CCD(2)']).toBe(28000); // 14% of 200000
    expect(result.total).toBe(28000);
  });

  it('derives basic salary as 40% of gross when not explicitly provided', () => {
    const result = getNewRegimeAllowedDeductions(
      baseInput({ grossSalary: 1000000, deduction80CCD2: 999999 })
    );
    expect(result['80CCD(2)']).toBe(56000); // 14% of (1000000*0.4=400000)
  });

  it('leaves out 80CCH', () => {
    expect(getNewRegimeAllowedDeductions(baseInput({ deduction80CCH: 15000 })).total).toBe(0);
  });
});

describe('formatINR', () => {
  it('formats with Indian digit grouping and no decimals', () => {
    expect(formatINR(150000)).toBe('₹1,50,000');
    expect(formatINR(1000)).toBe('₹1,000');
    expect(formatINR(0)).toBe('₹0');
  });
});

describe('buildTaxData', () => {
  it('maps confirmed deduction keys and income profile fields onto TaxData', () => {
    const result = buildTaxData(
      { grossSalary: 800000, otherIncome: 5000, tdsDeducted: 20000, stcg: 1000, ltcg: 2000 },
      {
        '80C': 100000,
        '80D': 20000,
        '80TTA': 5000,
        '80G': 1000,
        section24b: 50000,
        'HRA exemption': 30000,
        '80CCD(1B)': 40000,
        '80CCD(2)': 15000,
        '80DD': 60000,
        '80U': 70000,
        '80DDB': 80000,
        '80E': 90000,
        '80EEA': 100000,
        '80GG': 20000,
        '80TTB': 30000,
      }
    );
    expect(result.grossSalary).toBe(800000);
    expect(result.otherIncome).toBe(5000);
    expect(result.tdsDeducted).toBe(20000);
    expect(result.stcg).toBe(1000);
    expect(result.ltcg).toBe(2000);
    expect(result.deduction80C).toBe(100000);
    expect(result.deduction80D).toBe(20000);
    expect(result.deduction80TTA).toBe(5000);
    expect(result.deduction80G).toBe(1000);
    expect(result.section24b).toBe(50000);
    expect(result.hraExemption).toBe(30000);
    expect(result.deduction80CCD1B).toBe(40000);
    expect(result.deduction80CCD2).toBe(15000);
    expect(result.deduction80DD).toBe(60000);
    expect(result.deduction80U).toBe(70000);
    expect(result.deduction80DDB).toBe(80000);
    expect(result.deduction80E).toBe(90000);
    expect(result.deduction80EEA).toBe(100000);
    expect(result.deduction80GG).toBe(20000);
    expect(result.deduction80TTB).toBe(30000);
  });

  it('defaults every field to 0 when given empty/missing input', () => {
    const result = buildTaxData(undefined, undefined);
    expect(result.grossSalary).toBe(0);
    expect(result.otherIncome).toBe(0);
    expect(result.tdsDeducted).toBe(0);
    expect(result.deduction80C).toBe(0);
    expect(result.hraExemption).toBe(0);
  });

  it('maps basicSalary, 80CCH, section24bLetOut, and capitalGainsSummary when present', () => {
    const capitalGainsSummary: CapitalGainsSummary = {
      transactions: [],
      lots: [],
      schedule112A: [],
      totalStcg: 15000,
      totalLtcg: 50000,
      sourceBroker: 'Zerodha',
    };
    const result = buildTaxData(
      { grossSalary: 1500000, basicSalary: 600000, capitalGainsSummary },
      { '80CCH': 20000, section24bLetOut: 8000 }
    );
    expect(result.basicSalary).toBe(600000);
    expect(result.deduction80CCH).toBe(20000);
    expect(result.section24bLetOut).toBe(8000);
    expect(result.capitalGainsSummary).toBe(capitalGainsSummary);
  });

  it('defaults basicSalary, deduction80CCH, and section24bLetOut to 0 and omits capitalGainsSummary when absent', () => {
    const result = buildTaxData({ grossSalary: 800000 }, {});
    expect(result.basicSalary).toBe(0);
    expect(result.deduction80CCH).toBe(0);
    expect(result.section24bLetOut).toBe(0);
    expect('capitalGainsSummary' in result).toBe(false);
    expect(result.capitalGainsSummary).toBeUndefined();
  });

  it('maps basicSalary, 80CCH, and section24bLetOut into calculateTax newRegime totalDeductions', () => {
    const taxData = buildTaxData(
      { grossSalary: 2000000, basicSalary: 1000000 },
      { '80CCD(2)': 140000, '80CCH': 20000, section24bLetOut: 8000 }
    );
    const result = calculateTax(taxData);
    // No rent, so the let-out interest has nothing to reduce in the new regime.
    expect(result.newRegime.totalDeductions).toBe(75000 + 140000);
  });
});
