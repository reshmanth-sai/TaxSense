import { describe, it, expect } from 'vitest';
import {
  parseCsv,
  parseFlexibleNumber,
  parseFlexibleDate,
  validateHeaders,
  parseCsvStatement,
  buildGenericPreset,
  ZERODHA_PRESET,
  GROWW_PRESET,
} from './statementParser';
import { lotsFromTransactions } from './fifoEngine';

describe('parseCsv', () => {
  it('parses a plain comma-separated file into rows of cells', () => {
    const rows = parseCsv('a,b,c\n1,2,3\n');
    expect(rows).toEqual([['a', 'b', 'c'], ['1', '2', '3']]);
  });

  it('handles quoted fields containing commas', () => {
    const rows = parseCsv('Symbol,Note\nRELIANCE,"Bought, then sold"\n');
    expect(rows[1]).toEqual(['RELIANCE', 'Bought, then sold']);
  });

  it('handles escaped double quotes inside a quoted field', () => {
    const rows = parseCsv('Symbol,Note\nRELIANCE,"He said ""sell"""\n');
    expect(rows[1][1]).toBe('He said "sell"');
  });

  it('handles a file with no trailing newline', () => {
    const rows = parseCsv('a,b\n1,2');
    expect(rows).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('drops blank trailing rows common at the end of broker exports', () => {
    const rows = parseCsv('a,b\n1,2\n\n\n');
    expect(rows).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('parseFlexibleNumber', () => {
  it('parses a plain integer or decimal', () => {
    expect(parseFlexibleNumber('1234')).toBe(1234);
    expect(parseFlexibleNumber('1234.56')).toBe(1234.56);
  });

  it('strips the rupee symbol and thousands separators', () => {
    expect(parseFlexibleNumber('₹1,23,456.78')).toBe(123456.78);
  });

  it('returns null (never NaN) for empty or unparseable input', () => {
    expect(parseFlexibleNumber('')).toBeNull();
    expect(parseFlexibleNumber('-')).toBeNull();
    expect(parseFlexibleNumber('N/A')).toBeNull();
  });
});

describe('parseFlexibleDate', () => {
  it('passes through an already-ISO date', () => {
    expect(parseFlexibleDate('2023-06-10')).toBe('2023-06-10');
  });

  it('normalizes dd-mm-yyyy and dd/mm/yyyy to ISO', () => {
    expect(parseFlexibleDate('10-06-2023')).toBe('2023-06-10');
    expect(parseFlexibleDate('10/06/2023')).toBe('2023-06-10');
  });

  it('normalizes a 2-digit year to the 2000s', () => {
    expect(parseFlexibleDate('10-06-23')).toBe('2023-06-10');
  });

  it('normalizes dd-Mon-yyyy (broker-report style) to ISO', () => {
    expect(parseFlexibleDate('10-Jun-2023')).toBe('2023-06-10');
    expect(parseFlexibleDate('1-Jan-2024')).toBe('2024-01-01');
  });

  it('returns null rather than guessing on an unrecognized or out-of-range format', () => {
    expect(parseFlexibleDate('not a date')).toBeNull();
    expect(parseFlexibleDate('2023-13-01')).toBeNull(); // month 13 rejected even in the ISO shape
    expect(parseFlexibleDate('32-13-2023')).toBeNull(); // out-of-range day/month rejected
  });
});

const ZERODHA_HEADER = 'Symbol,ISIN,Quantity,Buy Date,Buy Price,Buy Value,Sell Date,Sell Price,Sell Value,Realised P&L,Period of Holding';

describe('validateHeaders', () => {
  it('resolves all required fields for a well-formed Zerodha header row', () => {
    const headers = ZERODHA_HEADER.split(',');
    const result = validateHeaders(headers, ZERODHA_PRESET);
    expect(result.ok).toBe(true);
    expect(result.missingFields).toEqual([]);
  });

  it('matches headers case- and whitespace-insensitively', () => {
    const headers = ['symbol', ' isin ', 'QUANTITY', 'buy date', 'buy price', 'sell date', 'sell price'];
    const result = validateHeaders(headers, ZERODHA_PRESET);
    expect(result.ok).toBe(true);
  });

  it('reports missing required fields rather than guessing when headers do not match', () => {
    const headers = ['Some Column', 'Another Column'];
    const result = validateHeaders(headers, ZERODHA_PRESET);
    expect(result.ok).toBe(false);
    expect(result.missingFields).toEqual(
      expect.arrayContaining(['quantity', 'buyDate', 'buyPrice', 'sellDate', 'sellPrice', 'scripName'])
    );
  });
});

describe('parseCsvStatement -- Zerodha preset', () => {
  it('parses a well-formed Zerodha Tax P&L CSV into BrokerTransaction rows that feed the FIFO engine correctly', () => {
    const csv = [
      ZERODHA_HEADER,
      'RELIANCE,INE002A01018,10,01-Jan-2023,2000,20000,10-Jun-2023,2500,25000,5000,160',
    ].join('\n');

    const { transactions, rowErrors, headerValidation } = parseCsvStatement(csv, ZERODHA_PRESET);
    expect(headerValidation.ok).toBe(true);
    expect(rowErrors).toEqual([]);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      isin: 'INE002A01018',
      scripName: 'RELIANCE',
      assetType: 'EQUITY',
      buyDate: '2023-01-01',
      buyQty: 10,
      buyPrice: 2000,
      sellDate: '2023-06-10',
      sellQty: 10,
      sellPrice: 2500,
      precomputedGain: 5000,
    });

    // End-to-end: the parsed row should flow straight into the FIFO engine
    // and reproduce the broker's own precomputed gain.
    const [lot] = lotsFromTransactions(transactions);
    expect(lot.gain).toBe(5000);
  });

  it('parses multiple rows independently', () => {
    const csv = [
      ZERODHA_HEADER,
      'RELIANCE,INE002A01018,10,01-Jan-2023,2000,20000,10-Jun-2023,2500,25000,5000,160',
      'TCS,INE467B01029,5,01-Jan-2020,3000,15000,10-Jun-2023,4000,20000,5000,1256',
    ].join('\n');
    const { transactions } = parseCsvStatement(csv, ZERODHA_PRESET);
    expect(transactions).toHaveLength(2);
  });

  it('fails loud with no transactions when required headers are missing, rather than guessing', () => {
    const csv = ['Symbol,Notes', 'RELIANCE,something'].join('\n');
    const { transactions, headerValidation } = parseCsvStatement(csv, ZERODHA_PRESET);
    expect(transactions).toHaveLength(0);
    expect(headerValidation.ok).toBe(false);
    expect(headerValidation.missingFields.length).toBeGreaterThan(0);
  });

  it('skips a row with an unparseable date and reports it, without aborting the rest of the file', () => {
    const csv = [
      ZERODHA_HEADER,
      'RELIANCE,INE002A01018,10,not-a-date,2000,20000,10-Jun-2023,2500,25000,5000,160',
      'TCS,INE467B01029,5,01-Jan-2020,3000,15000,10-Jun-2023,4000,20000,5000,1256',
    ].join('\n');
    const { transactions, rowErrors } = parseCsvStatement(csv, ZERODHA_PRESET);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].scripName).toBe('TCS');
    expect(rowErrors).toHaveLength(1);
    expect(rowErrors[0].rowIndex).toBe(0);
  });

  it('flags a reconciliation mismatch when Buy Value does not equal Quantity x Buy Price, without dropping the row', () => {
    const csv = [
      ZERODHA_HEADER,
      // Buy Value column says 99999 but 10 * 2000 = 20000 -- looks like a column mix-up.
      'RELIANCE,INE002A01018,10,01-Jan-2023,2000,99999,10-Jun-2023,2500,25000,5000,160',
    ].join('\n');
    const { transactions, rowErrors } = parseCsvStatement(csv, ZERODHA_PRESET);
    expect(transactions).toHaveLength(1); // non-fatal -- surfaced, not dropped
    expect(rowErrors.some((e) => e.message.includes('does not reconcile'))).toBe(true);
  });

  it('returns a failed validation for a completely empty file', () => {
    const { transactions, headerValidation } = parseCsvStatement('', ZERODHA_PRESET);
    expect(transactions).toHaveLength(0);
    expect(headerValidation.ok).toBe(false);
  });
});

describe('parseCsvStatement -- Groww preset (unverified column names, alias-tolerant)', () => {
  it('parses a plausible Groww-shaped header using the best-effort alias list', () => {
    const csv = [
      'Stock Name,ISIN,Quantity,Purchase Date,Purchase Price,Sale Date,Sale Price,Capital Gain',
      'INFY,INE009A01021,20,15-Mar-2021,1200,20-Jul-2023,1800,12000',
    ].join('\n');
    const { transactions, headerValidation } = parseCsvStatement(csv, GROWW_PRESET);
    expect(headerValidation.ok).toBe(true);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].precomputedGain).toBe(12000);
  });

  it('is flagged as unverified so the UI can warn until a real sample file confirms it', () => {
    expect(GROWW_PRESET.unverifiedColumnNames).toBe(true);
  });
});

describe('buildGenericPreset', () => {
  it('builds a working preset from an explicit user-supplied column mapping', () => {
    const preset = buildGenericPreset({
      isin: 'Security Code',
      scripName: 'Name',
      quantity: 'Units',
      buyDate: 'Entry',
      buyPrice: 'In Price',
      sellDate: 'Exit',
      sellPrice: 'Out Price',
    });
    const csv = [
      'Security Code,Name,Units,Entry,In Price,Exit,Out Price',
      'X123,Some Corp,50,2022-01-01,100,2023-06-01,150',
    ].join('\n');
    const { transactions, headerValidation } = parseCsvStatement(csv, preset);
    expect(headerValidation.ok).toBe(true);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].isin).toBe('X123');
  });
});
