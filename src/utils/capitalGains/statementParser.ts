import { BrokerTransaction } from '../../types';

// Client-side CSV parsing for broker "Tax P&L" / capital gains exports --
// pure text in, structured data out, no File/DOM APIs here so this stays
// unit-testable the same way fifoEngine.ts is. The component that reads the
// user's uploaded File and hands its text to parseCsvStatement() is a
// wave-3 concern; this module never touches the network, matching the
// plan's stated Tier 1 privacy claim.

export type LogicalField =
  | 'isin'
  | 'scripName'
  | 'quantity'
  | 'buyDate'
  | 'buyPrice'
  | 'buyValue'
  | 'buyExpenses'
  | 'sellDate'
  | 'sellPrice'
  | 'sellValue'
  | 'sellExpenses'
  | 'realizedGain'
  | 'fmv31Jan2018';

const REQUIRED_FIELDS: LogicalField[] = ['quantity', 'buyDate', 'buyPrice', 'sellDate', 'sellPrice'];
// At least one of these must resolve too -- a lot needs some identity to
// group by (ISIN is preferred; scrip name is the fallback for exports that
// omit it).
const IDENTITY_FIELDS: LogicalField[] = ['isin', 'scripName'];

export interface BrokerPreset {
  id: 'ZERODHA' | 'GROWW' | 'UPSTOX' | 'GENERIC';
  label: string;
  defaultAssetType: BrokerTransaction['assetType'];
  /** Aliases are matched case/whitespace-insensitively against the file's
   * actual header row -- see normalizeHeader(). Order doesn't matter within
   * a field's list; first match in the header row wins. */
  columnAliases: Partial<Record<LogicalField, string[]>>;
  /**
   * True for presets whose exact column names could not be confirmed
   * against a real sample export during Phase 1 research (Groww, Upstox --
   * only Zerodha's Tax P&L column layout was independently verified). The
   * alias lists are a generous best-effort net, and validateHeaders() will
   * fail loudly into the Generic/manual-mapping path if a real file's
   * headers don't match any alias, rather than silently mis-mapping. Clear
   * this flag once a real sample file confirms the aliases.
   */
  unverifiedColumnNames?: boolean;
}

// --- Preset definitions -----------------------------------------------

export const ZERODHA_PRESET: BrokerPreset = {
  id: 'ZERODHA',
  label: 'Zerodha (Console Tax P&L)',
  defaultAssetType: 'EQUITY',
  columnAliases: {
    scripName: ['symbol'],
    isin: ['isin'],
    quantity: ['quantity', 'qty'],
    buyDate: ['buy date'],
    buyPrice: ['buy price'],
    buyValue: ['buy value'],
    sellDate: ['sell date'],
    sellPrice: ['sell price'],
    sellValue: ['sell value'],
    realizedGain: ['realised p&l', 'realized p&l', 'realised pnl', 'realized pnl', 'taxable profit', 'profit'],
    fmv31Jan2018: ['fair market value', 'fmv', 'fmv as on 31 jan 2018', 'fmv as on 31-jan-2018'],
  },
};

export const GROWW_PRESET: BrokerPreset = {
  id: 'GROWW',
  label: 'Groww (Capital Gains statement)',
  defaultAssetType: 'EQUITY',
  unverifiedColumnNames: true,
  columnAliases: {
    // 'script name' is a real, sourced quote (a Quicko guide describing
    // Groww's statement columns verbatim) -- a common typo/rendering of
    // "scrip name" in Indian fintech copy, kept alongside the correct
    // spelling since either could be the file's actual header.
    scripName: ['stock name', 'company name', 'security name', 'scrip name', 'script name', 'symbol'],
    isin: ['isin', 'isin code'],
    quantity: ['quantity', 'qty', 'shares', 'no of shares', 'no. of shares'],
    buyDate: ['buy date', 'purchase date', 'acquisition date'],
    buyPrice: ['buy price', 'purchase price', 'buy rate', 'purchase rate'],
    buyValue: ['buy value', 'purchase value', 'total buy value', 'cost of acquisition'],
    sellDate: ['sell date', 'sale date', 'redemption date'],
    sellPrice: ['sell price', 'sale price', 'sell rate', 'sale rate'],
    sellValue: ['sell value', 'sale value', 'total sell value', 'sale consideration'],
    realizedGain: ['taxable profit', 'realized gain', 'realised gain', 'profit/loss', 'gain/loss', 'capital gain', 'capital gains'],
    fmv31Jan2018: ['fair market value', 'fmv', 'grandfathering value', 'fmv as on 31 jan 2018'],
  },
};

export const UPSTOX_PRESET: BrokerPreset = {
  id: 'UPSTOX',
  label: 'Upstox (Tax P&L report)',
  defaultAssetType: 'EQUITY',
  unverifiedColumnNames: true,
  columnAliases: {
    scripName: ['scrip name', 'symbol', 'security name', 'stock name'],
    isin: ['isin'],
    quantity: ['quantity', 'qty'],
    buyDate: ['buy date', 'purchase date'],
    buyPrice: ['buy price', 'buy rate', 'purchase price'],
    buyValue: ['buy value', 'buy amount', 'cost of acquisition'],
    sellDate: ['sell date', 'sale date'],
    sellPrice: ['sell price', 'sale price', 'sell rate'],
    sellValue: ['sell value', 'sale value', 'sale amount'],
    realizedGain: ['realized p&l', 'realised p&l', 'profit', 'p&l', 'gain/loss', 'net p&l'],
    fmv31Jan2018: ['fair market value', 'fmv'],
  },
};

/** Builds a one-off preset from the user's explicit column choices in the
 * "map your own columns" UI (wave 3) -- reuses the exact same matching and
 * validation path as the named presets rather than a separate code path. */
export function buildGenericPreset(
  mapping: Partial<Record<LogicalField, string>>,
  assetType: BrokerTransaction['assetType'] = 'EQUITY'
): BrokerPreset {
  const columnAliases: Partial<Record<LogicalField, string[]>> = {};
  for (const [field, headerName] of Object.entries(mapping) as [LogicalField, string | undefined][]) {
    if (headerName) columnAliases[field] = [headerName];
  }
  return { id: 'GENERIC', label: 'Custom mapping', defaultAssetType: assetType, columnAliases };
}

export const BROKER_PRESETS: BrokerPreset[] = [ZERODHA_PRESET, GROWW_PRESET, UPSTOX_PRESET];

// --- CSV tokenizing -----------------------------------------------------

/** Minimal RFC4180-style CSV parser: handles quoted fields, embedded commas,
 * escaped quotes (""), and both \n and \r\n line endings. No dependency --
 * this is the whole reason Phase 1 stays CSV-only (see plan.md Section 4). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const c = normalized[i];
    if (inQuotes) {
      if (c === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  // Flush the last field/row if the file didn't end with a newline.
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop fully blank trailing rows (common at the end of an export).
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** First header (by column index) matching any of the field's aliases,
 * or -1 if none of the file's actual headers matched. */
function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normalizeHeader);
  const normalizedHeaders = headers.map(normalizeHeader);
  for (let i = 0; i < normalizedHeaders.length; i++) {
    if (normalizedAliases.includes(normalizedHeaders[i])) return i;
  }
  return -1;
}

// --- Flexible value parsing ----------------------------------------------

/** Strips currency symbols and thousands separators broker exports commonly
 * include (₹1,23,456.78) and parses the remaining float. Returns null,
 * never NaN silently, so callers can distinguish "unparseable" from "zero". */
export function parseFlexibleNumber(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (cleaned === '' || cleaned === '-') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Accepts the date shapes actually seen across Indian broker exports --
 * ISO (yyyy-mm-dd), dd-mm-yyyy / dd/mm/yyyy, and dd-Mon-yyyy (10-Jun-2023) --
 * and normalizes to ISO yyyy-mm-dd, which is what BrokerTransaction and the
 * FIFO engine expect throughout. Returns null on anything unrecognized
 * rather than guessing, since a swapped day/month is exactly the kind of
 * silent error a tax product cannot afford. */
export function parseFlexibleDate(raw: string): string | null {
  const s = raw.trim();
  if (s === '') return null;

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const [, , mm, dd] = iso;
    if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return null;
    return s;
  }

  const numeric = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (numeric) {
    const [, dd, mm, yyRaw] = numeric;
    const yyyy = yyRaw.length === 2 ? 2000 + Number(yyRaw) : Number(yyRaw);
    const day = Number(dd);
    const month = Number(mm);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${yyyy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const withMonthName = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{2,4})$/);
  if (withMonthName) {
    const [, dd, monRaw, yyRaw] = withMonthName;
    const monthIndex = MONTH_NAMES[monRaw.slice(0, 3).toLowerCase()];
    if (monthIndex === undefined) return null;
    const yyyy = yyRaw.length === 2 ? 2000 + Number(yyRaw) : Number(yyRaw);
    return `${yyyy}-${String(monthIndex + 1).padStart(2, '0')}-${String(Number(dd)).padStart(2, '0')}`;
  }

  return null;
}

// --- Statement-level parsing ----------------------------------------------

export interface HeaderValidationResult {
  ok: boolean;
  /** Logical fields that could not be matched to any column in the file --
   * empty when ok is true. Drives the "fail loud into manual mapping" UX. */
  missingFields: LogicalField[];
  resolvedColumns: Partial<Record<LogicalField, number>>;
}

/** Checked separately from parseCsvStatement so the UI can validate a
 * preset choice against a file's actual header row before committing to a
 * full parse -- e.g. to offer "this doesn't look like a Zerodha file, try
 * Groww or map columns yourself" immediately after upload. */
export function validateHeaders(headers: string[], preset: BrokerPreset): HeaderValidationResult {
  const resolvedColumns: Partial<Record<LogicalField, number>> = {};
  for (const [field, aliases] of Object.entries(preset.columnAliases) as [LogicalField, string[]][]) {
    const idx = findColumnIndex(headers, aliases);
    if (idx !== -1) resolvedColumns[field] = idx;
  }

  const missingFields: LogicalField[] = REQUIRED_FIELDS.filter((f) => resolvedColumns[f] === undefined);
  const hasIdentity = IDENTITY_FIELDS.some((f) => resolvedColumns[f] !== undefined);
  if (!hasIdentity) missingFields.push('scripName');

  return { ok: missingFields.length === 0, missingFields, resolvedColumns };
}

export interface RowParseError {
  rowIndex: number; // 0-based, into the data rows (header row excluded)
  message: string;
}

export interface ParsedStatement {
  transactions: BrokerTransaction[];
  rowErrors: RowParseError[];
  headerValidation: HeaderValidationResult;
}

const RECONCILIATION_TOLERANCE = 1; // rupees -- absorbs rounding, not column mix-ups

/**
 * Parses a full CSV file against a preset. On a header mismatch, returns no
 * transactions and a populated headerValidation.missingFields rather than
 * guessing -- the plan's stated mitigation for the "silent misparse produces
 * wrong tax numbers" risk. A single bad data row is skipped and reported in
 * rowErrors rather than aborting the whole file.
 */
export function parseCsvStatement(csvText: string, preset: BrokerPreset): ParsedStatement {
  const rows = parseCsv(csvText);
  if (rows.length === 0) {
    return {
      transactions: [],
      rowErrors: [],
      headerValidation: { ok: false, missingFields: REQUIRED_FIELDS, resolvedColumns: {} },
    };
  }

  const [headerRow, ...dataRows] = rows;
  const headerValidation = validateHeaders(headerRow, preset);
  if (!headerValidation.ok) {
    return { transactions: [], rowErrors: [], headerValidation };
  }

  const col = headerValidation.resolvedColumns;
  const get = (row: string[], field: LogicalField): string | undefined =>
    col[field] !== undefined ? row[col[field]!]?.trim() : undefined;

  const transactions: BrokerTransaction[] = [];
  const rowErrors: RowParseError[] = [];

  dataRows.forEach((row, rowIndex) => {
    const isin = get(row, 'isin') || get(row, 'scripName') || '';
    const scripName = get(row, 'scripName') || get(row, 'isin') || '';
    const quantityRaw = get(row, 'quantity');
    const buyDateRaw = get(row, 'buyDate');
    const buyPriceRaw = get(row, 'buyPrice');
    const sellDateRaw = get(row, 'sellDate');
    const sellPriceRaw = get(row, 'sellPrice');

    const quantity = quantityRaw !== undefined ? parseFlexibleNumber(quantityRaw) : null;
    const buyDate = buyDateRaw !== undefined ? parseFlexibleDate(buyDateRaw) : null;
    const buyPrice = buyPriceRaw !== undefined ? parseFlexibleNumber(buyPriceRaw) : null;
    const sellDate = sellDateRaw !== undefined ? parseFlexibleDate(sellDateRaw) : null;
    const sellPrice = sellPriceRaw !== undefined ? parseFlexibleNumber(sellPriceRaw) : null;

    if (!isin || quantity === null || !buyDate || buyPrice === null || !sellDate || sellPrice === null) {
      rowErrors.push({
        rowIndex,
        message: `Could not parse required fields (row: ${JSON.stringify(row)})`,
      });
      return;
    }

    const buyExpensesRaw = get(row, 'buyExpenses');
    const sellExpensesRaw = get(row, 'sellExpenses');
    const realizedGainRaw = get(row, 'realizedGain');
    const fmvRaw = get(row, 'fmv31Jan2018');
    const buyValueRaw = get(row, 'buyValue');
    const sellValueRaw = get(row, 'sellValue');

    // Reconciliation check: if the file also states an aggregate buy/sell
    // value, cross-check it against qty*price. A mismatch beyond rounding
    // means a column got mis-mapped -- surfaced as a warning, not silently
    // trusted, per the plan's stated mitigation for this exact risk.
    const buyValue = buyValueRaw !== undefined ? parseFlexibleNumber(buyValueRaw) : null;
    if (buyValue !== null && Math.abs(buyValue - quantity * buyPrice) > RECONCILIATION_TOLERANCE) {
      rowErrors.push({
        rowIndex,
        message: `Buy value column (${buyValue}) does not reconcile with quantity x buy price (${quantity * buyPrice}) -- possible column mismatch`,
      });
    }
    const sellValue = sellValueRaw !== undefined ? parseFlexibleNumber(sellValueRaw) : null;
    if (sellValue !== null && Math.abs(sellValue - quantity * sellPrice) > RECONCILIATION_TOLERANCE) {
      rowErrors.push({
        rowIndex,
        message: `Sell value column (${sellValue}) does not reconcile with quantity x sell price (${quantity * sellPrice}) -- possible column mismatch`,
      });
    }

    transactions.push({
      isin,
      scripName,
      assetType: preset.defaultAssetType,
      buyDate,
      buyQty: quantity,
      buyPrice,
      buyExpenses: buyExpensesRaw !== undefined ? parseFlexibleNumber(buyExpensesRaw) ?? undefined : undefined,
      sellDate,
      sellQty: quantity,
      sellPrice,
      sellExpenses: sellExpensesRaw !== undefined ? parseFlexibleNumber(sellExpensesRaw) ?? undefined : undefined,
      fmv31Jan2018: fmvRaw !== undefined ? parseFlexibleNumber(fmvRaw) ?? undefined : undefined,
      precomputedGain: realizedGainRaw !== undefined ? parseFlexibleNumber(realizedGainRaw) ?? undefined : undefined,
    });
  });

  return { transactions, rowErrors, headerValidation };
}
