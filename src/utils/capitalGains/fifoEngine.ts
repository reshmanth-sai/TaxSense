import {
  BrokerTransaction,
  CapitalGainsLot,
  CapitalGainsLotFlag,
  CapitalGainsSummary,
  Schedule112AEntry,
} from '../../types';

// Pure, synchronous, zero side effects -- mirrors src/utils/taxCalculator.ts's
// pattern so this stays independently unit-testable and never depends on the
// network, the store, or AI extraction. See .ijfw/memory/plan.md Section 3.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Section 55(2)(ac) grandfathering only protects gains accrued up to
 * 31 Jan 2018 -- anything acquired after this date is taxed on its full
 * appreciation with no cap.
 */
const GRANDFATHER_CUTOFF = new Date(2018, 0, 31, 23, 59, 59, 999);

function toDate(iso: string): Date {
  const d = new Date(iso);
  return d;
}

function daysBetween(acquisitionIso: string, saleIso: string): number {
  return Math.round((toDate(saleIso).getTime() - toDate(acquisitionIso).getTime()) / MS_PER_DAY);
}

/**
 * Listed equity / equity MF: "more than 12 months" is long-term, exactly
 * 12 months is still short-term. Computed via calendar months (not a fixed
 * day count) since months have different lengths -- a day-count threshold
 * would misclassify trades around Feb/leap years.
 */
function isLongTerm(acquisitionIso: string, saleIso: string): boolean {
  const threshold = toDate(acquisitionIso);
  threshold.setMonth(threshold.getMonth() + 12);
  return toDate(saleIso).getTime() > threshold.getTime();
}

function isGrandfatheringEligible(
  assetType: BrokerTransaction['assetType'],
  term: 'SHORT' | 'LONG',
  acquisitionIso: string
): boolean {
  return (
    term === 'LONG' &&
    (assetType === 'EQUITY' || assetType === 'EQUITY_MF') &&
    toDate(acquisitionIso).getTime() <= GRANDFATHER_CUTOFF.getTime()
  );
}

interface MatchedLotInput {
  isin: string;
  scripName: string;
  assetType: BrokerTransaction['assetType'];
  quantity: number;
  acquisitionDate: string;
  buyPricePerUnit: number;
  buyExpensesPerUnit: number;
  fmv31Jan2018PerUnit?: number;
  saleDate: string;
  sellPricePerUnit: number;
  sellExpensesPerUnit: number;
  /** When the broker's own export already computed the (grandfathered)
   * gain for this row, trust it directly -- see BrokerTransaction.precomputedGain. */
  precomputedGain?: number;
}

/**
 * Core gain computation shared by both ingestion paths (already-matched
 * broker rows, and our own FIFO-matched raw executions). Never throws --
 * degrades to a flagged, best-effort lot instead, since a tax product must
 * never silently drop or crash on messy statement data.
 */
function buildLot(input: MatchedLotInput): CapitalGainsLot {
  const {
    isin, scripName, assetType, quantity,
    acquisitionDate, buyPricePerUnit, buyExpensesPerUnit, fmv31Jan2018PerUnit,
    saleDate, sellPricePerUnit, sellExpensesPerUnit, precomputedGain,
  } = input;

  const holdingPeriodDays = daysBetween(acquisitionDate, saleDate);
  const term: 'SHORT' | 'LONG' = isLongTerm(acquisitionDate, saleDate) ? 'LONG' : 'SHORT';

  const flags: CapitalGainsLotFlag[] = [];
  if (assetType !== 'EQUITY' && assetType !== 'EQUITY_MF') {
    flags.push('UNSUPPORTED_ASSET_TYPE');
  }
  if (acquisitionDate === saleDate) {
    flags.push('SAME_DAY_BUY_SELL');
  }

  const actualCostOfAcquisition = quantity * (buyPricePerUnit + buyExpensesPerUnit);
  const grossSaleValue = quantity * sellPricePerUnit;
  const netSaleValue = grossSaleValue - quantity * sellExpensesPerUnit;
  const expenses = quantity * buyExpensesPerUnit + quantity * sellExpensesPerUnit;

  let costOfAcquisition: number;
  let fmvUsed: number | undefined;
  let gain: number;

  if (precomputedGain !== undefined) {
    // Broker already applied grandfathering (Zerodha/Groww Tax P&L) -- trust
    // it over re-deriving from FMV data the user may not even have. Derive
    // costOfAcquisition for display/reconciliation only; it never drives tax.
    gain = precomputedGain;
    costOfAcquisition = netSaleValue - gain;
    fmvUsed = fmv31Jan2018PerUnit !== undefined ? fmv31Jan2018PerUnit * quantity : undefined;
  } else if (isGrandfatheringEligible(assetType, term, acquisitionDate)) {
    if (fmv31Jan2018PerUnit !== undefined) {
      // Section 55(2)(ac): cost = higher of (actual cost, lower of (FMV, full
      // value of consideration)). The FMV cap uses the gross sale value, not
      // net-of-expenses -- "full value of consideration" is the statutory term.
      const fmvCap = Math.min(fmv31Jan2018PerUnit * quantity, grossSaleValue);
      costOfAcquisition = Math.max(actualCostOfAcquisition, fmvCap);
      fmvUsed = fmv31Jan2018PerUnit * quantity;
    } else {
      // No FMV available -- fall back to actual cost, which overstates the
      // taxable gain by including pre-2018 appreciation. Flagged so the UI
      // can prompt the user for the missing figure rather than silently
      // over-taxing them.
      flags.push('MISSING_FMV_FOR_GRANDFATHERING');
      costOfAcquisition = actualCostOfAcquisition;
    }
    gain = netSaleValue - costOfAcquisition;
  } else {
    costOfAcquisition = actualCostOfAcquisition;
    gain = netSaleValue - costOfAcquisition;
  }

  return {
    isin,
    scripName,
    assetType,
    quantity,
    acquisitionDate,
    saleDate,
    holdingPeriodDays,
    term,
    saleValue: netSaleValue,
    costOfAcquisition,
    actualCostOfAcquisition,
    fmvUsed,
    expenses,
    gain,
    flags: flags.length > 0 ? flags : undefined,
  };
}

/**
 * Tier 1 (primary path): broker "Tax P&L" exports (Zerodha Console, Groww,
 * Upstox) already report one row per matched buy-sell pair -- no FIFO lot
 * matching needed here, each row is self-contained. This is the direct
 * conversion for that shape.
 */
export function lotsFromTransactions(transactions: BrokerTransaction[]): CapitalGainsLot[] {
  return transactions
    .filter((tx) => tx.sellQty > 0) // a row with no sale isn't a realized gain/loss yet
    .map((tx) =>
      buildLot({
        isin: tx.isin,
        scripName: tx.scripName,
        assetType: tx.assetType,
        quantity: tx.sellQty,
        acquisitionDate: tx.buyDate,
        buyPricePerUnit: tx.buyPrice,
        buyExpensesPerUnit: tx.buyQty > 0 ? (tx.buyExpenses || 0) / tx.buyQty : 0,
        fmv31Jan2018PerUnit: tx.fmv31Jan2018,
        saleDate: tx.sellDate,
        sellPricePerUnit: tx.sellPrice,
        sellExpensesPerUnit: (tx.sellExpenses || 0) / tx.sellQty,
        precomputedGain: tx.precomputedGain,
      })
    );
}

/**
 * A single-sided raw execution -- one buy or one sell leg, as read off a
 * contract note or an un-aggregated trade log. This is the Tier 2 fallback
 * input shape (see api/extract-capital-gains.ts, wave 5); Tier 1's presets
 * produce BrokerTransaction directly and never need this.
 */
export interface BrokerExecution {
  isin: string;
  scripName: string;
  assetType: BrokerTransaction['assetType'];
  date: string; // ISO yyyy-mm-dd
  quantity: number;
  price: number; // per unit
  expenses?: number; // brokerage/STT/etc for this leg
  side: 'BUY' | 'SELL';
  fmv31Jan2018?: number; // per unit -- only meaningful on a BUY leg
}

interface BuyLot {
  date: string;
  remainingQty: number;
  price: number;
  expensesPerUnit: number;
  fmv31Jan2018?: number;
}

/**
 * Tier 2 fallback: true FIFO lot matching across raw buy/sell executions,
 * per ISIN, oldest buy consumed first (splitting a buy lot across multiple
 * sells as needed). Never throws on a sell that exceeds available lots --
 * clamps to what's matchable and flags the shortfall instead, since a tax
 * product must degrade visibly rather than crash or silently under-report.
 */
export function matchFifoLots(executions: BrokerExecution[]): CapitalGainsLot[] {
  const sorted = [...executions].sort((a, b) => toDate(a.date).getTime() - toDate(b.date).getTime());
  const buyQueues = new Map<string, { scripName: string; assetType: BrokerTransaction['assetType']; buys: BuyLot[] }>();
  const lots: CapitalGainsLot[] = [];

  for (const exec of sorted) {
    let bucket = buyQueues.get(exec.isin);
    if (!bucket) {
      bucket = { scripName: exec.scripName, assetType: exec.assetType, buys: [] };
      buyQueues.set(exec.isin, bucket);
    }

    if (exec.side === 'BUY') {
      bucket.buys.push({
        date: exec.date,
        remainingQty: exec.quantity,
        price: exec.price,
        expensesPerUnit: exec.quantity > 0 ? (exec.expenses || 0) / exec.quantity : 0,
        fmv31Jan2018: exec.fmv31Jan2018,
      });
      continue;
    }

    // SELL: consume the oldest remaining buy lots first.
    let qtyToSell = exec.quantity;
    const sellExpensesPerUnit = exec.quantity > 0 ? (exec.expenses || 0) / exec.quantity : 0;

    while (qtyToSell > 0 && bucket.buys.length > 0) {
      const buyLot = bucket.buys[0];
      const qtyFromThisLot = Math.min(buyLot.remainingQty, qtyToSell);

      lots.push(
        buildLot({
          isin: exec.isin,
          scripName: bucket.scripName,
          assetType: bucket.assetType,
          quantity: qtyFromThisLot,
          acquisitionDate: buyLot.date,
          buyPricePerUnit: buyLot.price,
          buyExpensesPerUnit: buyLot.expensesPerUnit,
          fmv31Jan2018PerUnit: buyLot.fmv31Jan2018,
          saleDate: exec.date,
          sellPricePerUnit: exec.price,
          sellExpensesPerUnit,
        })
      );

      buyLot.remainingQty -= qtyFromThisLot;
      qtyToSell -= qtyFromThisLot;
      if (buyLot.remainingQty <= 0) bucket.buys.shift();
    }

    if (qtyToSell > 0) {
      // Sell quantity exceeds every recorded buy lot for this ISIN -- the
      // statement is missing an opening balance or an earlier buy. Report a
      // zero-cost lot (overstates gain, deliberately visible) flagged for
      // review rather than throwing or silently dropping the shortfall.
      const shortfallLot = buildLot({
        isin: exec.isin,
        scripName: bucket.scripName,
        assetType: bucket.assetType,
        quantity: qtyToSell,
        acquisitionDate: exec.date, // unknown -- best-effort placeholder, see flag
        buyPricePerUnit: 0,
        buyExpensesPerUnit: 0,
        saleDate: exec.date,
        sellPricePerUnit: exec.price,
        sellExpensesPerUnit,
      });
      shortfallLot.flags = [...(shortfallLot.flags || []), 'SELL_EXCEEDS_AVAILABLE_LOTS'];
      lots.push(shortfallLot);
    }
  }

  return lots;
}

/**
 * Schedule 112A is specific to listed equity / equity MF LTCG -- filtering
 * to that asset-type pair (rather than every LONG lot, regardless of type)
 * keeps debt MF / unsupported rows out of a schedule they don't belong on.
 * Aggregated by ISIN, per the ITR-2 schedule's own shape.
 */
export function buildSchedule112A(lots: CapitalGainsLot[]): Schedule112AEntry[] {
  const eligible = lots.filter(
    (lot) =>
      lot.term === 'LONG' &&
      (lot.assetType === 'EQUITY' || lot.assetType === 'EQUITY_MF') &&
      lot.gain > 0
  );

  const byIsin = new Map<string, Schedule112AEntry>();
  for (const lot of eligible) {
    const existing = byIsin.get(lot.isin);
    if (!existing) {
      byIsin.set(lot.isin, {
        isin: lot.isin,
        scripName: lot.scripName,
        quantitySold: lot.quantity,
        saleValue: lot.saleValue,
        costOfAcquisitionAsPerActual: lot.actualCostOfAcquisition,
        fmvAsOn31Jan2018: lot.fmvUsed,
        costOfAcquisitionForLTCG: lot.costOfAcquisition,
        ltcgAmount: lot.gain,
      });
    } else {
      existing.quantitySold += lot.quantity;
      existing.saleValue += lot.saleValue;
      existing.costOfAcquisitionAsPerActual += lot.actualCostOfAcquisition;
      existing.costOfAcquisitionForLTCG += lot.costOfAcquisition;
      existing.ltcgAmount += lot.gain;
      if (existing.fmvAsOn31Jan2018 === undefined) existing.fmvAsOn31Jan2018 = lot.fmvUsed;
    }
  }

  return Array.from(byIsin.values());
}

export interface CapitalGainsTotals {
  totalStcg: number;
  totalLtcg: number;
  /** Lots not counted above -- unsupported asset types (debt MF, other),
   * which have a different tax regime entirely and must never be silently
   * folded into equity STCG/LTCG. Surface these to the UI, don't drop them. */
  excludedLots: CapitalGainsLot[];
}

/**
 * Only EQUITY / EQUITY_MF lots feed the 111A/112A totals -- everything else
 * (debt MF, unrecognised types) is out of scope for Phase 1 and must not be
 * mis-taxed under equity rules just because it showed up in the same upload.
 * A same-day buy+sell is excluded too: that pattern is intraday/speculative
 * business income (Section 43(5)), not a delivery-based capital gain, and
 * silently folding it into STCG would misfile it under the wrong head
 * entirely -- see the F&O/intraday non-goal in the plan.
 */
export function summarize(lots: CapitalGainsLot[]): CapitalGainsTotals {
  let totalStcg = 0;
  let totalLtcg = 0;
  const excludedLots: CapitalGainsLot[] = [];

  for (const lot of lots) {
    const isUnsupportedType = lot.assetType !== 'EQUITY' && lot.assetType !== 'EQUITY_MF';
    const isSameDay = lot.flags?.includes('SAME_DAY_BUY_SELL') ?? false;
    if (isUnsupportedType || isSameDay) {
      excludedLots.push(lot);
      continue;
    }
    if (lot.term === 'SHORT') totalStcg += lot.gain;
    else totalLtcg += lot.gain;
  }

  return { totalStcg, totalLtcg, excludedLots };
}

/**
 * stcg/ltcg on TaxData/IncomeProfile stay user-editable after an upload
 * (decision 4 in plan.md) -- so the rollup and the summary it was seeded
 * from can drift. Rather than maintain a mutable "dirty" flag that could go
 * stale, reconciliation is checked at the point of use (upload panel
 * warning, filing payload generation) by direct comparison. A tolerance of
 * 1 rupee absorbs rounding, not a real edit.
 */
export function isReconciledWithSummary(
  currentStcg: number,
  currentLtcg: number,
  summary: Pick<CapitalGainsSummary, 'totalStcg' | 'totalLtcg'>,
  tolerance = 1
): boolean {
  return (
    Math.abs(currentStcg - summary.totalStcg) <= tolerance &&
    Math.abs(currentLtcg - summary.totalLtcg) <= tolerance
  );
}
