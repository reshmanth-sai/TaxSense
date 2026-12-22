import { AgeGroup, NetCapitalGains, TaxData, TaxCalculation, TaxRegimeBreakdown } from '../types';
import { TAX_CONFIG } from '../config';

export const INITIAL_TAX_DATA: TaxData = {
  assessmentYear: '2026-27', // Financial Year 2025-26
  grossSalary: 850000,
  hraExemption: 50000,
  ltaExemption: 0,
  standardDeductionOld: 50000,
  standardDeductionNew: 75000,
  otherIncome: 12000,
  deduction80C: 150000,
  deduction80D: 25000,
  deduction80TTA: 10000,
  deduction80G: 0,
  section24b: 0,
  tdsDeducted: 15000,
};

type Regime = 'OLD' | 'NEW';
type Slab = { slab: string; upTo: number; percent: number };

const LAKH = 100000;
const CRORE = 10000000;

// Slabs for AY 2026-27. `upTo` is the top of the slab.
const SLABS: Record<Regime, Slab[]> = {
  OLD: [
    { slab: 'Up to ₹2.5 Lakhs', upTo: 2.5 * LAKH, percent: 0 },
    { slab: '₹2.5 Lakhs to ₹5 Lakhs', upTo: 5 * LAKH, percent: 5 },
    { slab: '₹5 Lakhs to ₹10 Lakhs', upTo: 10 * LAKH, percent: 20 },
    { slab: 'Above ₹10 Lakhs', upTo: Infinity, percent: 30 },
  ],
  NEW: [
    { slab: 'Up to ₹4 Lakhs', upTo: 4 * LAKH, percent: 0 },
    { slab: '₹4 Lakhs to ₹8 Lakhs', upTo: 8 * LAKH, percent: 5 },
    { slab: '₹8 Lakhs to ₹12 Lakhs', upTo: 12 * LAKH, percent: 10 },
    { slab: '₹12 Lakhs to ₹16 Lakhs', upTo: 16 * LAKH, percent: 15 },
    { slab: '₹16 Lakhs to ₹20 Lakhs', upTo: 20 * LAKH, percent: 20 },
    { slab: '₹20 Lakhs to ₹24 Lakhs', upTo: 24 * LAKH, percent: 25 },
    { slab: 'Above ₹24 Lakhs', upTo: Infinity, percent: 30 },
  ],
};

// Only the old regime has separate slabs for older taxpayers.
const OLD_SLABS_BY_AGE: Record<AgeGroup, Slab[]> = {
  below60: SLABS.OLD,
  '60to79': [
    { slab: 'Up to ₹3 Lakhs', upTo: 3 * LAKH, percent: 0 },
    { slab: '₹3 Lakhs to ₹5 Lakhs', upTo: 5 * LAKH, percent: 5 },
    ...SLABS.OLD.slice(2),
  ],
  '80plus': [{ slab: 'Up to ₹5 Lakhs', upTo: 5 * LAKH, percent: 0 }, ...SLABS.OLD.slice(2)],
};

type Rules = { regime: Regime; slabs: Slab[] };

const isSeniorCitizen = (ageGroup?: AgeGroup) => ageGroup === '60to79' || ageGroup === '80plus';

/** Most that 80D can allow: ₹50,000 for senior parents plus ₹25,000 for the taxpayer's own family, or ₹50,000 from age 60. */
export const limit80D = (ageGroup?: AgeGroup) => (isSeniorCitizen(ageGroup) ? 100000 : 75000);

// A 5 rounds away from zero, so a refund (negative) rounds up like a payment. `|| 0` avoids -0.
const roundToTen = (amount: number) => Math.sign(amount) * Math.round(Math.abs(amount) / 10) * 10 || 0;

/**
 * Nets this year's capital gains and losses (negative numbers are losses).
 * A short-term loss reduces long-term gains; a long-term loss never reduces
 * short-term gains; neither reduces salary or other income. Losses from earlier
 * years follow the same rules, after this year's. What is left over is carried
 * forward.
 */
function netCapitalGains(data: TaxData): NetCapitalGains {
  const stcg = Number(data.stcg) || 0;
  const ltcg = Number(data.ltcg) || 0;
  const setOff = Math.min(Math.max(0, -stcg), Math.max(0, ltcg));
  let shortGain = Math.max(0, stcg);
  let longGain = Math.max(0, ltcg - setOff);

  // The long-term loss goes first: it can only be used against long-term gains.
  let earlierLong = Math.max(0, Number(data.broughtForwardLtcl) || 0);
  const longUsed = Math.min(earlierLong, longGain);
  longGain -= longUsed;
  earlierLong -= longUsed;

  // The short-term loss is used against the 20% gains before the 12.5% ones.
  let earlierShort = Math.max(0, Number(data.broughtForwardStcl) || 0);
  const shortUsed = Math.min(earlierShort, shortGain);
  shortGain -= shortUsed;
  earlierShort -= shortUsed;
  const shortUsedOnLong = Math.min(earlierShort, longGain);
  longGain -= shortUsedOnLong;
  earlierShort -= shortUsedOnLong;

  return {
    stcg: shortGain,
    ltcg: longGain,
    shortTermLossCarriedForward: Math.max(0, -stcg - setOff) + earlierShort,
    longTermLossCarriedForward: Math.max(0, -ltcg) + earlierLong,
  };
}

/** Tax before surcharge and cess, with slab tax and capital gains tax kept apart. */
function taxBeforeSurcharge({ regime, slabs }: Rules, slabIncome: number, stcg: number, ltcg: number) {
  let from = 0;
  const taxSlabs = slabs.map(({ slab, upTo, percent }) => {
    const tax = Math.round((Math.max(0, Math.min(slabIncome, upTo) - from) * percent) / 100);
    from = upTo;
    return { slab, rate: `${percent}%`, tax };
  });
  const slabTax = taxSlabs.reduce((sum, s) => sum + s.tax, 0);

  // Residents use any unused basic exemption against share gains, highest rate first.
  const unusedExemption = Math.max(0, slabs[0].upTo - slabIncome);
  const chargeableStcg = Math.max(0, stcg - unusedExemption);
  const chargeableLtcg = Math.max(0, ltcg - Math.max(0, unusedExemption - stcg));
  // STCG at 20% (s.111A); LTCG at 12.5% above ₹1.25L (s.112A).
  const stcgTax = Math.round(chargeableStcg * 0.2);
  const ltcgTax = Math.round(Math.max(0, chargeableLtcg - TAX_CONFIG.ltcgExemption112A) * 0.125);

  // Section 87A rebate. It never reduces LTCG tax (s.112A(6)).
  const totalIncome = slabIncome + stcg + ltcg;
  let rebate = 0;
  if (regime === 'OLD') {
    if (totalIncome <= 5 * LAKH) rebate = Math.min(12500, slabTax + stcgTax);
  } else if (totalIncome <= 12 * LAKH) {
    // From AY 2026-27 the new-regime rebate covers slab tax only, not STCG tax.
    rebate = Math.min(60000, slabTax);
  } else {
    // Marginal relief: slab tax is never more than the income above ₹12L.
    rebate = Math.max(0, slabTax - (totalIncome - 12 * LAKH));
  }

  // The rebate uses up slab tax first; only the old regime has any left for STCG.
  const slabTaxAfterRebate = Math.max(0, slabTax - rebate);
  const gainsTaxAfterRebate = stcgTax + ltcgTax - Math.max(0, rebate - slabTax);
  return { taxSlabs, baseTax: slabTax + stcgTax + ltcgTax, rebate, slabTaxAfterRebate, gainsTaxAfterRebate };
}

/** Tax plus surcharge, before marginal relief. */
function taxWithSurcharge(rules: Rules, slabIncome: number, stcg: number, ltcg: number): number {
  const { slabTaxAfterRebate, gainsTaxAfterRebate } = taxBeforeSurcharge(rules, slabIncome, stcg, ltcg);
  const totalIncome = slabIncome + stcg + ltcg;
  // Surcharge on share gains stops at 15%, and the 25% and 37% tiers look at
  // income without those gains.
  const gainsRate = totalIncome > CRORE ? 0.15 : totalIncome > 50 * LAKH ? 0.1 : 0;
  let slabRate = gainsRate;
  if (slabIncome > 5 * CRORE) slabRate = rules.regime === 'OLD' ? 0.37 : 0.25;
  else if (slabIncome > 2 * CRORE) slabRate = 0.25;
  return slabTaxAfterRebate * (1 + slabRate) + gainsTaxAfterRebate * (1 + gainsRate);
}

/**
 * Surcharge after marginal relief: crossing a threshold never costs more than
 * the income above it. The comparison point is the same taxpayer with slab
 * income cut back to the threshold first, then long-term and short-term gains.
 */
function surchargeAfterRelief(rules: Rules, slabIncome: number, stcg: number, ltcg: number, tax: number): number {
  let payable = taxWithSurcharge(rules, slabIncome, stcg, ltcg);

  for (const threshold of [50 * LAKH, CRORE]) {
    const excess = slabIncome + stcg + ltcg - threshold;
    if (excess <= 0) continue;
    const slabCut = Math.min(excess, slabIncome);
    const ltcgCut = Math.min(excess - slabCut, ltcg);
    const stcgCut = excess - slabCut - ltcgCut;
    payable = Math.min(
      payable,
      taxWithSurcharge(rules, slabIncome - slabCut, stcg - stcgCut, ltcg - ltcgCut) + excess
    );
  }
  for (const threshold of [2 * CRORE, 5 * CRORE]) {
    const excess = slabIncome - threshold;
    if (excess > 0) payable = Math.min(payable, taxWithSurcharge(rules, threshold, stcg, ltcg) + excess);
  }

  return Math.max(0, Math.round(payable - tax));
}

type RegimeIncome = Pick<
  TaxRegimeBreakdown,
  'grossTotalIncome' | 'totalDeductions' | 'standardDeduction' | 'employerNps' | 'homeLoanInterest' | 'pastPropertyLossUsed' | 'propertyLossCarriedForward' | 'depositInterest' | 'netRent'
>;

/** Everything after taxable income is known: slabs, rebate, surcharge, cess, balance. */
function settle(
  rules: Rules,
  unroundedSlabIncome: number,
  { stcg, ltcg }: NetCapitalGains,
  income: RegimeIncome,
  tdsDeducted: number
): TaxRegimeBreakdown {
  // Total income is rounded to the nearest ₹10 (s.288A); the slab part takes the difference.
  const taxableIncome = roundToTen(unroundedSlabIncome + stcg + ltcg);
  const slabIncome = Math.max(0, taxableIncome - stcg - ltcg);
  const t = taxBeforeSurcharge(rules, slabIncome, stcg, ltcg);
  const taxAfterRebate = t.slabTaxAfterRebate + t.gainsTaxAfterRebate;
  const surcharge = surchargeAfterRelief(rules, slabIncome, stcg, ltcg, taxAfterRebate);
  const cess = Math.round((taxAfterRebate + surcharge) * 0.04);
  const totalTaxPayable = taxAfterRebate + surcharge + cess;
  return {
    ...income,
    taxableIncome,
    netLtcg: ltcg,
    taxSlabs: t.taxSlabs,
    baseTax: t.baseTax,
    rebate87A: t.rebate,
    taxAfterRebate,
    surcharge,
    cess,
    totalTaxPayable,
    // The amount payable or refundable is rounded to the nearest ₹10 (s.288B).
    refundOrOwed: roundToTen(totalTaxPayable - tdsDeducted),
  };
}

/**
 * Old and new regime tax for a resident individual, AY 2026-27.
 * Sources and open legal questions: docs/tax-rules/AY2026-27-research.md
 */
export function calculateTax(data: TaxData): TaxCalculation {
  const capitalGains = netCapitalGains(data);
  const { stcg, ltcg } = capitalGains;
  const isSenior = isSeniorCitizen(data.ageGroup);
  const oldRules: Rules = { regime: 'OLD', slabs: OLD_SLABS_BY_AGE[data.ageGroup ?? 'below60'] };

  // Rent less the flat 30% deduction (s.24(a)); loan interest is limited per regime below.
  const netRent = Math.round(Math.max(0, Number(data.rentReceived) || 0) * 0.7);

  // --- OLD REGIME CALCULATION ---
  // Gross Total Income (exclusive of flat-taxed capital gains for slab calculation)
  const oldNetSalary = Math.max(0, data.grossSalary - data.hraExemption - data.ltaExemption);
  const oldStandardDeduction = Math.min(data.standardDeductionOld, oldNetSalary);
  const oldBaseSalaryTotal = oldNetSalary + data.otherIncome + netRent;
  const oldGrossTotalIncome = oldBaseSalaryTotal + stcg + ltcg;
  
  // Deductions under old regime
  const capped80C = Math.min(150000, Math.max(0, data.deduction80C));
  const capped80D = Math.min(limit80D(data.ageGroup), Math.max(0, data.deduction80D));
  const capped80TTA = Math.min(10000, Math.max(0, data.deduction80TTA));
  const capped80TTB = Math.min(50000, Math.max(0, Number(data.deduction80TTB) || 0));
  const cappedSec24b = Math.min(200000, Math.max(0, data.section24b)); // home loan interest max 2L
  const letOutInterest = Math.max(0, Number(data.section24bLetOut) || 0);
  // Old regime: interest cancels rent in full, then a property loss takes at most ₹2L off
  // other income. The rest is carried forward, and in later years reduces only rent.
  const oldInterest = cappedSec24b + letOutInterest;
  const oldOtherHeads = oldNetSalary - oldStandardDeduction + data.otherIncome;
  const oldHomeLoanInterest = Math.min(oldInterest, netRent + Math.min(200000, oldOtherHeads + stcg + ltcg));
  // The loss that salary and other income could not absorb comes off share gains, highest rate first.
  const lossOnGains = Math.max(0, oldHomeLoanInterest - netRent - oldOtherHeads);
  const lossOnStcg = Math.min(lossOnGains, stcg);
  const oldGains = { ...capitalGains, stcg: stcg - lossOnStcg, ltcg: ltcg - (lossOnGains - lossOnStcg) };
  const pastPropertyLoss = Math.max(0, Number(data.broughtForwardPropertyLoss) || 0);
  const pastPropertyLossUsed = Math.min(pastPropertyLoss, Math.max(0, netRent - oldInterest));
  
  // Additional expanded deductions
  const capped80CCD1B = Math.min(50000, Math.max(0, Number(data.deduction80CCD1B) || 0)); // stand-alone NPS
  const basic = data.basicSalary || Math.round(data.grossSalary * 0.4);
  const employerNps = (percent: number) =>
    Math.min(Math.round((basic * percent) / 100), Math.max(0, Number(data.deduction80CCD2) || 0));
  const oldEmployerNps = employerNps(data.employerType === 'government' ? 14 : 10);
  const newEmployerNps = employerNps(14);
  // Own Agniveer Corpus Fund contribution, 80CCH(1): old regime only, up to 60% of salary.
  const capped80CCH = Math.min(Math.round(data.grossSalary * 0.6), Math.max(0, Number(data.deduction80CCH) || 0));
  const capped80DD = Math.min(125000, Math.max(0, Number(data.deduction80DD) || 0)); // disability
  const capped80U = Math.min(125000, Math.max(0, Number(data.deduction80U) || 0)); // self disability
  const capped80DDB = Math.min(100000, Math.max(0, Number(data.deduction80DDB) || 0)); // specified diseases
  const capped80E = Math.max(0, Number(data.deduction80E) || 0); // education loan interest (unlimited)
  const capped80EEA = Math.min(150000, Math.max(0, Number(data.deduction80EEA) || 0)); // first-time homebuyer
  const capped80GG = Math.min(60000, Math.max(0, Number(data.deduction80GG) || 0)); // rent paid
  
  // 80TTB is only for people aged 60 or over, and replaces 80TTA for them. It covers
  // savings interest too, so a senior's amount entered under 80TTA still counts.
  const interestExemption = isSenior ? capped80TTB || capped80TTA : capped80TTA;

  const oldTotalDeductions = 
    oldStandardDeduction +
    capped80C + 
    capped80D + 
    interestExemption + 
    data.deduction80G + 
    oldHomeLoanInterest +
    pastPropertyLossUsed +
    capped80CCD1B +
    oldEmployerNps +
    capped80CCH +
    capped80DD +
    capped80U +
    capped80DDB +
    capped80E +
    capped80EEA +
    capped80GG;

  // Slab tax applies to normal income
  const oldSlabTaxableIncome = Math.max(0, oldBaseSalaryTotal - oldTotalDeductions);
  const oldBreakdown = settle(oldRules, oldSlabTaxableIncome, oldGains, {
    grossTotalIncome: oldGrossTotalIncome,
    totalDeductions: oldTotalDeductions,
    standardDeduction: oldStandardDeduction,
    employerNps: oldEmployerNps,
    homeLoanInterest: oldHomeLoanInterest,
    pastPropertyLossUsed,
    propertyLossCarriedForward: oldInterest - oldHomeLoanInterest + pastPropertyLoss - pastPropertyLossUsed,
    depositInterest: interestExemption,
    netRent,
  }, data.tdsDeducted);

  // --- NEW REGIME CALCULATION ---
  // New regime allows: standard deduction ₹75,000 + 80CCD(2) employer NPS (14%).
  // Let-out loan interest can cancel rent but never reduces salary or other income, and
  // what is left is not carried forward.
  const newStandardDeduction = Math.min(data.standardDeductionNew, data.grossSalary);
  const newHomeLoanInterest = Math.min(letOutInterest, netRent);
  const newBaseSalaryTotal = data.grossSalary + data.otherIncome + netRent;
  const newGrossTotalIncome = newBaseSalaryTotal + stcg + ltcg;
  
  const newTotalDeductions = newStandardDeduction + newEmployerNps + newHomeLoanInterest;
  const newSlabTaxableIncome = Math.max(0, newBaseSalaryTotal - newTotalDeductions);
  const newBreakdown = settle({ regime: 'NEW', slabs: SLABS.NEW }, newSlabTaxableIncome, capitalGains, {
    grossTotalIncome: newGrossTotalIncome,
    totalDeductions: newTotalDeductions,
    standardDeduction: newStandardDeduction,
    employerNps: newEmployerNps,
    homeLoanInterest: newHomeLoanInterest,
    pastPropertyLossUsed: 0,
    propertyLossCarriedForward: 0,
    depositInterest: 0,
    netRent,
  }, data.tdsDeducted);

  // Recommendations:
  const recommendedRegime = oldBreakdown.totalTaxPayable < newBreakdown.totalTaxPayable ? 'OLD' : 'NEW';
  const savings = Math.abs(oldBreakdown.totalTaxPayable - newBreakdown.totalTaxPayable);

  return {
    oldRegime: oldBreakdown,
    newRegime: newBreakdown,
    capitalGains,
    recommendedRegime,
    savings,
  };
}

export function isDeductionAllowedInNewRegime(sectionKey: string): boolean {
  const allowed = [
    '80CCD(2)',
    'standardDeductionNew',
    'section24bLetOut'
  ];
  return allowed.includes(sectionKey);
}

export function getNewRegimeAllowedDeductions(data: TaxData) {
  const basic = data.basicSalary || Math.round(data.grossSalary * 0.4);
  const capped80CCD2 = Math.min(Math.round(basic * 0.14), Math.max(0, Number(data.deduction80CCD2) || 0));
  return {
    '80CCD(2)': capped80CCD2,
    total: capped80CCD2
  };
}

export function formatINR(val: number): string {
  // Human readable Indian formatting e.g. 1,50,000 instead of 150,000
  const formatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  });
  return formatter.format(val);
}

/**
 * Builds the TaxData payload from the two Zustand slices that hold user input.
 *
 * Both the main workspace and the dashboard need the same derivation, and any
 * drift between them shows up as two different savings figures on screen at the
 * same time. Keep this the single mapping from store shape to calculator input.
 */
export function buildTaxData(
  incomeProfile: any,
  confirmedDeductions: any
): TaxData {
  const d = confirmedDeductions || {};
  const i = incomeProfile || {};
  return {
    assessmentYear: TAX_CONFIG.assessmentYear,
    grossSalary: i.grossSalary || 0,
    basicSalary: i.basicSalary || 0,
    hraExemption: d['HRA exemption'] || d.hraExemption || 0,
    ltaExemption: 0,
    standardDeductionOld: TAX_CONFIG.standardDeductionOld,
    standardDeductionNew: TAX_CONFIG.standardDeductionNew,
    otherIncome: i.otherIncome || 0,
    deduction80C: d['80C'] || 0,
    deduction80D: d['80D'] || 0,
    deduction80TTA: d['80TTA'] || 0,
    deduction80G: d['80G'] || 0,
    section24b: d['section24b'] || 0,
    section24bLetOut: d['section24bLetOut'] || 0,
    tdsDeducted: i.tdsDeducted || 0,
    stcg: i.stcg || 0,
    ltcg: i.ltcg || 0,
    deduction80CCD1B: d['80CCD(1B)'] || 0,
    deduction80CCD2: d['80CCD(2)'] || 0,
    deduction80CCH: d['80CCH'] || 0,
    deduction80DD: d['80DD'] || 0,
    deduction80U: d['80U'] || 0,
    deduction80DDB: d['80DDB'] || 0,
    deduction80E: d['80E'] || 0,
    deduction80EEA: d['80EEA'] || 0,
    deduction80GG: d['80GG'] || 0,
    deduction80TTB: d['80TTB'] || 0,
    rentReceived: i.rentReceived || 0,
    broughtForwardStcl: i.broughtForwardStcl || 0,
    broughtForwardLtcl: i.broughtForwardLtcl || 0,
    broughtForwardPropertyLoss: i.broughtForwardPropertyLoss || 0,
    ...(i.ageGroup ? { ageGroup: i.ageGroup } : {}),
    ...(i.employerType ? { employerType: i.employerType } : {}),
    ...(i.capitalGainsSummary ? { capitalGainsSummary: i.capitalGainsSummary } : {}),
  } as TaxData;
}
