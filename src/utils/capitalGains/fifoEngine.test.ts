import { describe, it, expect } from 'vitest';
import {
  lotsFromTransactions,
  matchFifoLots,
  buildSchedule112A,
  summarize,
  BrokerExecution,
} from './fifoEngine';
import { BrokerTransaction } from '../../types';

// Baseline builders so each test only overrides what it cares about, same
// convention as taxCalculator.test.ts's baseInput().
function tx(overrides: Partial<BrokerTransaction> = {}): BrokerTransaction {
  return {
    isin: 'INE001A01036',
    scripName: 'TESTCO',
    assetType: 'EQUITY',
    buyDate: '2023-01-10',
    buyQty: 100,
    buyPrice: 100,
    sellDate: '2023-06-10',
    sellQty: 100,
    sellPrice: 150,
    ...overrides,
  };
}

function exec(overrides: Partial<BrokerExecution> = {}): BrokerExecution {
  return {
    isin: 'INE001A01036',
    scripName: 'TESTCO',
    assetType: 'EQUITY',
    date: '2023-01-10',
    quantity: 100,
    price: 100,
    side: 'BUY',
    ...overrides,
  };
}

describe('lotsFromTransactions -- pre-matched broker rows (Tier 1)', () => {
  it('classifies a sale within 12 months as SHORT term', () => {
    const [lot] = lotsFromTransactions([tx({ buyDate: '2023-01-10', sellDate: '2023-06-10' })]);
    expect(lot.term).toBe('SHORT');
    expect(lot.gain).toBe(5000); // (150-100)*100
  });

  it('classifies a sale more than 12 months later as LONG term', () => {
    const [lot] = lotsFromTransactions([tx({ buyDate: '2022-01-10', sellDate: '2023-06-10' })]);
    expect(lot.term).toBe('LONG');
  });

  it('treats exactly 12 months as still SHORT term, not LONG', () => {
    const [lot] = lotsFromTransactions([tx({ buyDate: '2023-01-10', sellDate: '2024-01-10' })]);
    expect(lot.term).toBe('SHORT');
  });

  it('treats 12 months and 1 day as LONG term', () => {
    const [lot] = lotsFromTransactions([tx({ buyDate: '2023-01-10', sellDate: '2024-01-11' })]);
    expect(lot.term).toBe('LONG');
  });

  it('deducts buy and sell expenses from the gain', () => {
    const [lot] = lotsFromTransactions([
      tx({ buyExpenses: 200, sellExpenses: 300, buyDate: '2023-01-10', sellDate: '2023-06-10' }),
    ]);
    // saleValue net = 15000 - 300 = 14700; cost = 10000 + 200 = 10200; gain = 4500
    expect(lot.gain).toBe(4500);
    expect(lot.expenses).toBe(500);
  });

  it('skips rows with no sale (open position, not yet realized)', () => {
    const lots = lotsFromTransactions([tx({ sellQty: 0 })]);
    expect(lots).toHaveLength(0);
  });
});

describe('grandfathering (Section 55(2)(ac)) -- three-way min/max edge cases', () => {
  it('trusts a broker-precomputed gain directly, skipping our own grandfathering math', () => {
    const [lot] = lotsFromTransactions([
      tx({
        buyDate: '2015-01-01',
        buyPrice: 50,
        sellDate: '2023-06-10',
        sellPrice: 150,
        precomputedGain: 7777, // deliberately not what our own formula would produce
      }),
    ]);
    expect(lot.gain).toBe(7777);
    expect(lot.flags).toBeUndefined();
  });

  it('does not apply grandfathering when acquired after the 31-Jan-2018 cutoff', () => {
    const [lot] = lotsFromTransactions([
      tx({
        buyDate: '2018-02-01',
        buyPrice: 100,
        sellDate: '2023-06-10',
        sellPrice: 150,
        fmv31Jan2018: 500, // should be ignored -- acquired after the cutoff
      }),
    ]);
    expect(lot.term).toBe('LONG');
    expect(lot.costOfAcquisition).toBe(10000); // actual cost only, FMV never considered
    expect(lot.gain).toBe(5000);
  });

  it('uses actual cost when FMV is lower than actual cost (grandfathering cannot create a loss)', () => {
    // actual cost = 100/unit, FMV = 60/unit -- FMV cap (min(FMV,sale)=60) < actual cost, so cost stays at actual.
    const [lot] = lotsFromTransactions([
      tx({ buyDate: '2016-01-01', buyPrice: 100, fmv31Jan2018: 60, sellDate: '2023-06-10', sellPrice: 150 }),
    ]);
    expect(lot.costOfAcquisition).toBe(10000); // 100 * 100 qty
    expect(lot.gain).toBe(5000); // (150-100)*100
  });

  it('caps the FMV at the sale price when FMV exceeds sale price (grandfathering cannot create a taxable loss either)', () => {
    // actual cost = 50/unit, FMV = 500/unit, sale = 150/unit.
    // fmvCap = min(500, 150) = 150; cost = max(50, 150) = 150 -> gain = 0, not negative.
    const [lot] = lotsFromTransactions([
      tx({ buyDate: '2016-01-01', buyPrice: 50, fmv31Jan2018: 500, sellDate: '2023-06-10', sellPrice: 150 }),
    ]);
    expect(lot.costOfAcquisition).toBe(15000); // 150 * 100 qty
    expect(lot.gain).toBe(0);
  });

  it('uses FMV as the cost when it sits between actual cost and sale price (only post-2018 appreciation taxed)', () => {
    // actual cost = 50/unit, FMV = 120/unit, sale = 150/unit.
    // fmvCap = min(120,150) = 120; cost = max(50,120) = 120 -> gain = (150-120)*100 = 3000.
    const [lot] = lotsFromTransactions([
      tx({ buyDate: '2016-01-01', buyPrice: 50, fmv31Jan2018: 120, sellDate: '2023-06-10', sellPrice: 150 }),
    ]);
    expect(lot.costOfAcquisition).toBe(12000);
    expect(lot.gain).toBe(3000);
    expect(lot.fmvUsed).toBe(12000);
  });

  it('flags MISSING_FMV_FOR_GRANDFATHERING and falls back to actual cost when FMV is absent for an eligible pre-2018 lot', () => {
    const [lot] = lotsFromTransactions([
      tx({ buyDate: '2016-01-01', buyPrice: 50, sellDate: '2023-06-10', sellPrice: 150 }),
    ]);
    expect(lot.flags).toContain('MISSING_FMV_FOR_GRANDFATHERING');
    expect(lot.costOfAcquisition).toBe(5000); // falls back to actual cost, overstates gain
    expect(lot.gain).toBe(10000);
  });
});

describe('unsupported asset types and flagged edge cases', () => {
  it('flags DEBT_MF as UNSUPPORTED_ASSET_TYPE rather than silently taxing it as equity', () => {
    const [lot] = lotsFromTransactions([tx({ assetType: 'DEBT_MF' })]);
    expect(lot.flags).toContain('UNSUPPORTED_ASSET_TYPE');
  });

  it('flags a same-day buy+sell as SAME_DAY_BUY_SELL', () => {
    const [lot] = lotsFromTransactions([tx({ buyDate: '2023-06-10', sellDate: '2023-06-10' })]);
    expect(lot.flags).toContain('SAME_DAY_BUY_SELL');
  });
});

describe('summarize -- rollup and exclusions', () => {
  it('sums SHORT lots into totalStcg and LONG lots into totalLtcg', () => {
    const lots = lotsFromTransactions([
      tx({ buyDate: '2023-01-10', sellDate: '2023-06-10' }), // SHORT, gain 5000
      tx({ buyDate: '2020-01-10', sellDate: '2023-06-10', buyPrice: 50 }), // LONG, gain 10000
    ]);
    const { totalStcg, totalLtcg } = summarize(lots);
    expect(totalStcg).toBe(5000);
    expect(totalLtcg).toBe(10000);
  });

  it('excludes DEBT_MF gains from both totals -- never mis-taxed as equity', () => {
    const lots = lotsFromTransactions([
      tx({ assetType: 'DEBT_MF', buyDate: '2020-01-10', sellDate: '2023-06-10' }),
    ]);
    const { totalStcg, totalLtcg, excludedLots } = summarize(lots);
    expect(totalStcg).toBe(0);
    expect(totalLtcg).toBe(0);
    expect(excludedLots).toHaveLength(1);
  });

  it('excludes a same-day buy+sell from totalStcg -- it is speculative income, not a capital gain', () => {
    const lots = lotsFromTransactions([tx({ buyDate: '2023-06-10', sellDate: '2023-06-10' })]);
    const { totalStcg, excludedLots } = summarize(lots);
    expect(totalStcg).toBe(0);
    expect(excludedLots).toHaveLength(1);
  });
});

describe('buildSchedule112A', () => {
  it('includes only LONG equity/equity-MF lots with positive gain, aggregated by ISIN', () => {
    const lots = lotsFromTransactions([
      tx({ buyDate: '2020-01-10', sellDate: '2023-06-10', buyPrice: 50, sellPrice: 150 }), // LONG, gain 10000
      tx({ buyDate: '2023-01-10', sellDate: '2023-06-10' }), // SHORT -- excluded
    ]);
    const schedule = buildSchedule112A(lots);
    expect(schedule).toHaveLength(1);
    expect(schedule[0].ltcgAmount).toBe(10000);
  });

  it('aggregates multiple lots of the same ISIN into a single schedule entry', () => {
    const lots = lotsFromTransactions([
      tx({ isin: 'X', buyDate: '2020-01-10', sellDate: '2023-06-10', buyQty: 50, sellQty: 50, buyPrice: 50, sellPrice: 150 }),
      tx({ isin: 'X', buyDate: '2019-01-10', sellDate: '2023-07-10', buyQty: 50, sellQty: 50, buyPrice: 60, sellPrice: 150 }),
    ]);
    const schedule = buildSchedule112A(lots);
    expect(schedule).toHaveLength(1);
    expect(schedule[0].quantitySold).toBe(100);
    expect(schedule[0].ltcgAmount).toBe((150 - 50) * 50 + (150 - 60) * 50);
  });

  it('excludes a LONG lot with a loss (schedule only reports gains)', () => {
    const lots = lotsFromTransactions([
      tx({ buyDate: '2020-01-10', sellDate: '2023-06-10', buyPrice: 200, sellPrice: 150 }),
    ]);
    expect(buildSchedule112A(lots)).toHaveLength(0);
  });
});

describe('matchFifoLots -- true FIFO matching for raw executions (Tier 2 fallback)', () => {
  it('matches a single buy against a single sell', () => {
    const lots = matchFifoLots([
      exec({ side: 'BUY', date: '2023-01-10', quantity: 100, price: 100 }),
      exec({ side: 'SELL', date: '2023-06-10', quantity: 100, price: 150 }),
    ]);
    expect(lots).toHaveLength(1);
    expect(lots[0].gain).toBe(5000);
    expect(lots[0].term).toBe('SHORT');
  });

  it('consumes buy lots oldest-first, splitting a later sell across two buy lots', () => {
    const lots = matchFifoLots([
      exec({ side: 'BUY', date: '2023-01-01', quantity: 50, price: 100 }),
      exec({ side: 'BUY', date: '2023-02-01', quantity: 50, price: 120 }),
      exec({ side: 'SELL', date: '2023-06-01', quantity: 80, price: 150 }),
    ]);
    // Sell of 80 consumes all 50 from the Jan lot first, then 30 from the Feb lot.
    expect(lots).toHaveLength(2);
    expect(lots[0].quantity).toBe(50);
    expect(lots[0].acquisitionDate).toBe('2023-01-01');
    expect(lots[0].gain).toBe((150 - 100) * 50);
    expect(lots[1].quantity).toBe(30);
    expect(lots[1].acquisitionDate).toBe('2023-02-01');
    expect(lots[1].gain).toBe((150 - 120) * 30);
  });

  it('leaves the remaining buy quantity in the queue for a later sell', () => {
    const lots = matchFifoLots([
      exec({ side: 'BUY', date: '2023-01-01', quantity: 100, price: 100 }),
      exec({ side: 'SELL', date: '2023-03-01', quantity: 40, price: 130 }),
      exec({ side: 'SELL', date: '2023-06-01', quantity: 60, price: 150 }),
    ]);
    expect(lots).toHaveLength(2);
    expect(lots[0].quantity).toBe(40);
    expect(lots[1].quantity).toBe(60);
    expect(lots[0].gain).toBe((130 - 100) * 40);
    expect(lots[1].gain).toBe((150 - 100) * 60);
  });

  it('clamps and flags SELL_EXCEEDS_AVAILABLE_LOTS rather than throwing when a sell has no matching buy history', () => {
    const lots = matchFifoLots([
      exec({ side: 'SELL', date: '2023-06-01', quantity: 100, price: 150 }),
    ]);
    expect(lots).toHaveLength(1);
    expect(lots[0].flags).toContain('SELL_EXCEEDS_AVAILABLE_LOTS');
    expect(lots[0].quantity).toBe(100);
  });

  it('clamps and flags only the unmatched remainder when a sell partially exceeds available lots', () => {
    const lots = matchFifoLots([
      exec({ side: 'BUY', date: '2023-01-01', quantity: 30, price: 100 }),
      exec({ side: 'SELL', date: '2023-06-01', quantity: 100, price: 150 }),
    ]);
    expect(lots).toHaveLength(2);
    expect(lots[0].quantity).toBe(30);
    expect(lots[0].flags).toBeUndefined();
    expect(lots[1].quantity).toBe(70);
    expect(lots[1].flags).toContain('SELL_EXCEEDS_AVAILABLE_LOTS');
  });

  it('keeps separate ISINs in independent FIFO queues', () => {
    const lots = matchFifoLots([
      exec({ isin: 'A', side: 'BUY', date: '2023-01-01', quantity: 10, price: 100 }),
      exec({ isin: 'B', side: 'BUY', date: '2023-01-01', quantity: 10, price: 200 }),
      exec({ isin: 'A', side: 'SELL', date: '2023-06-01', quantity: 10, price: 150 }),
      exec({ isin: 'B', side: 'SELL', date: '2023-06-01', quantity: 10, price: 250 }),
    ]);
    expect(lots).toHaveLength(2);
    const a = lots.find((l) => l.isin === 'A')!;
    const b = lots.find((l) => l.isin === 'B')!;
    expect(a.gain).toBe(500);
    expect(b.gain).toBe(500);
  });
});
