/** Age on 31 March 2026. Changes old-regime slabs and 80TTA/80TTB only. */
export type AgeGroup = 'below60' | '60to79' | '80plus';

/** Decides the old-regime cap on employer NPS: 14% of basic for government, 10% otherwise. */
export type EmployerType = 'private' | 'government';

/** Answers TaxSense cannot read from a Form 16. Missing means the first option, or zero. */
export interface TaxpayerDetails {
  ageGroup?: AgeGroup;
  employerType?: EmployerType;
  /** Rent for the year from let-out property, after municipal taxes. */
  rentReceived?: number;
  /** Unused capital losses from earlier years, as positive amounts. */
  broughtForwardStcl?: number;
  broughtForwardLtcl?: number;
  /** Unused house-property loss from earlier years, as a positive amount. */
  broughtForwardPropertyLoss?: number;
}

export interface TaxData extends TaxpayerDetails {
  assessmentYear: string;
  grossSalary: number;
  hraExemption: number;
  ltaExemption: number;
  standardDeductionOld: number;
  standardDeductionNew: number;
  otherIncome: number; // e.g. Savings Interest, FDs, Pension
  deduction80C: number; // EPF, PPF, ELSS, Insurance (Max 1.5L)
  deduction80D: number; // Health insurance; limit80D() gives the most allowed
  deduction80TTA: number; // Savings bank interest exemption (Max 10k)
  deduction80G: number; // Charitable Donations
  section24b: number; // Home Loan Interest (Max 2L)
  tdsDeducted: number; // Tax Deducted at Source
  employerName?: string;
  employeeName?: string;
  pan?: string;
  pfContribution?: number;
  basicSalary?: number;

  // New expanded deductions:
  deduction80CCD1B?: number; // Standalone NPS (Max 50k)
  deduction80CCD2?: number;  // Employer NPS (Max 14% of basic; 10% in the old regime for private employers)
  deduction80DD?: number;    // Dependent disability (Max 75k / 1.25L)
  deduction80U?: number;     // Self disability (Max 75k / 1.25L)
  deduction80DDB?: number;   // Specified diseases (Max 40k / 1L)
  deduction80E?: number;     // Education loan interest (Unlimited)
  deduction80EEA?: number;   // First-time home buyer interest (Max 1.5L)
  deduction80GG?: number;    // Rent paid (Max 60k)
  deduction80TTB?: number;   // Senior citizen savings interest (Max 50k)
  deduction80CCH?: number;   // Own Agniveer Corpus Fund contribution, 80CCH(1)
  section24bLetOut?: number; // Section 24(b) for let-out property

  // Capital Gains for ITR-2:
  stcg?: number;             // Short Term Capital Gains (taxed at 20%)
  ltcg?: number;             // Long Term Capital Gains (taxed at 12.5% after 1.25L exempt)
  formType?: 'ITR-1' | 'ITR-2';

  // Optional structured capital gains breakdown -- present when stcg/ltcg
  // were derived from an uploaded broker statement rather than typed in
  // manually. stcg/ltcg above always remain the numbers the calculator
  // reads (and stay user-editable after upload); this is the audit trail
  // and Schedule 112A source, kept in sync but never authoritative on its
  // own -- see CapitalGainsSummary.
  capitalGainsSummary?: CapitalGainsSummary;
}

/** A single buy-sell pair as read off a broker's capital gains / tax P&L
 * statement, before FIFO lot matching. One statement row is not always one
 * BrokerTransaction -- some exports report already-matched buy/sell pairs
 * directly (Zerodha/Groww Tax P&L), which is the common case; others report
 * raw executions that our own FIFO engine must match (see
 * src/utils/capitalGains/fifoEngine.ts). */
export interface BrokerTransaction {
  isin: string;
  scripName: string;
  assetType: 'EQUITY' | 'EQUITY_MF' | 'DEBT_MF' | 'OTHER'; // gates which tax rule applies
  buyDate: string;   // ISO yyyy-mm-dd
  buyQty: number;
  buyPrice: number;  // per unit
  buyExpenses?: number; // brokerage/STT/etc, adds to cost
  sellDate: string;  // ISO yyyy-mm-dd
  sellQty: number;
  sellPrice: number;
  sellExpenses?: number; // subtracts from sale value
  fmv31Jan2018?: number; // per unit, for grandfathering; optional input
  /** Present when the broker's own export already computed the grandfathered
   * LTCG for this row -- e.g. Zerodha/Groww Tax P&L. When set, the FIFO
   * engine trusts this figure directly over re-deriving grandfathering from
   * fmv31Jan2018, per the plan's stated mitigation for hard-to-source FMV data. */
  precomputedGain?: number;
}

/** One realized lot after FIFO matching -- the unit the engine reasons about. */
export interface CapitalGainsLot {
  isin: string;
  scripName: string;
  assetType: BrokerTransaction['assetType'];
  quantity: number;
  acquisitionDate: string;
  saleDate: string;
  holdingPeriodDays: number;
  term: 'SHORT' | 'LONG';
  saleValue: number;
  costOfAcquisition: number; // post-grandfathering where applicable -- what gain is actually computed against
  actualCostOfAcquisition: number; // pre-grandfathering purchase cost -- Schedule 112A discloses both
  fmvUsed?: number; // fair market value as on 31-Jan-2018, scaled to quantity, when grandfathering applied
  expenses: number;
  gain: number; // netSaleValue - costOfAcquisition
  /** True when this lot needed a flag surfaced to the user rather than being
   * silently accepted -- unsupported asset type, missing FMV for a
   * grandfathering-eligible lot, same-day buy+sell, or a sell that exceeded
   * available lot quantity. The UI decides how to render each flag; the
   * engine never throws on these, it degrades and reports. */
  flags?: CapitalGainsLotFlag[];
}

export type CapitalGainsLotFlag =
  | 'UNSUPPORTED_ASSET_TYPE'      // e.g. DEBT_MF -- different tax regime, not handled here
  | 'MISSING_FMV_FOR_GRANDFATHERING' // pre-2018-01-31 acquisition, no fmv31Jan2018 and no precomputedGain
  | 'SAME_DAY_BUY_SELL'            // looks like an intraday trade, not a delivery-based capital gain
  | 'SELL_EXCEEDS_AVAILABLE_LOTS'; // clamped rather than thrown; data likely incomplete

/** Schedule 112A is scrip-wise: required on the ITR-2 whenever total LTCG
 * exceeds the exemption. One entry per ISIN, aggregated across its lots. */
export interface Schedule112AEntry {
  isin: string;
  scripName: string;
  quantitySold: number;
  saleValue: number;
  costOfAcquisitionAsPerActual: number;
  fmvAsOn31Jan2018?: number;
  costOfAcquisitionForLTCG: number; // grandfathered cost actually used
  ltcgAmount: number;
}

export interface CapitalGainsSummary {
  transactions: BrokerTransaction[];
  lots: CapitalGainsLot[];
  schedule112A: Schedule112AEntry[];
  totalStcg: number;
  totalLtcg: number;
  sourceBroker?: string;
  statementFY?: string;
  /** True once stcg/ltcg on TaxData have been hand-edited after this summary
   * was computed, so the rollup no longer reconciles with schedule112A's own
   * total. ExportService checks this before emitting the filing payload's
   * Schedule 112A block -- see src/services/ExportService.ts. */
  manuallyOverridden?: boolean;
}

export interface TaxRegimeBreakdown {
  grossTotalIncome: number;
  totalDeductions: number;
  /** Parts of totalDeductions after this regime's limits. */
  standardDeduction: number;
  employerNps: number;
  homeLoanInterest: number;
  /** Earlier years' house-property loss used against this year's rent. */
  pastPropertyLossUsed: number;
  /** Not part of totalDeductions; always zero in the new regime. */
  propertyLossCarriedForward: number;
  /** 80TTA, or 80TTB from age 60. */
  depositInterest: number;
  /** Rent less the 30% standard deduction; part of grossTotalIncome. */
  netRent: number;
  taxableIncome: number;
  /** Long-term gains this regime taxes, before the ₹1.25L exemption; an old-regime property loss can reduce them. */
  netLtcg: number;
  taxSlabs: Array<{ slab: string; rate: string; tax: number }>;
  baseTax: number;
  rebate87A: number;
  taxAfterRebate: number;
  /** After marginal relief. */
  surcharge: number;
  cess: number;
  totalTaxPayable: number;
  refundOrOwed: number; // Positive means owned/to pay, Negative means refund expected
}

/** Capital gains after this year's and earlier years' losses are set off; every figure is >= 0. */
export interface NetCapitalGains {
  stcg: number;
  ltcg: number;
  shortTermLossCarriedForward: number;
  longTermLossCarriedForward: number;
}

export interface TaxCalculation {
  oldRegime: TaxRegimeBreakdown;
  newRegime: TaxRegimeBreakdown;
  capitalGains: NetCapitalGains;
  recommendedRegime: 'OLD' | 'NEW';
  savings: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  suggestedPrompts?: string[];
}

export interface FilingHistoryItem {
  id: string;
  date: string;
  grossSalary: number;
  totalDeductions: number;
  netTaxPaid: number;
  recommendedRegime: 'NEW' | 'OLD';
  formType: 'ITR-1' | 'ITR-2';
  taxData?: TaxData;
}
