import { describe, it, expect } from 'vitest';
import { buildTaxData, calculateTax } from '../../../utils/taxCalculator';
import { landingRegimeTax } from './landingTax';

describe('landingRegimeTax', () => {
  it('computes zero new-regime tax for 12,75,000 salary with no deductions', () => {
    expect(landingRegimeTax(1275000).newTax).toBe(0);
    expect(landingRegimeTax(1275000, {}).newTax).toBe(0);
  });

  for (const salary of [500000, 1500000, 3000000]) {
    it(`matches calculateTax(buildTaxData(...)) for salary ${salary} with 80C 1,50,000`, () => {
      const expected = calculateTax(
        buildTaxData({ grossSalary: salary }, { '80C': 150000 })
      );
      expect(landingRegimeTax(salary, { d80C: 150000 })).toEqual({
        oldTax: expected.oldRegime.totalTaxPayable,
        newTax: expected.newRegime.totalTaxPayable,
      });
    });
  }

  it('forwards 80C, 80D, HRA exemption, and 80CCD(1B) to the engine', () => {
    const salary = 1850000;
    const expected = calculateTax(
      buildTaxData(
        { grossSalary: salary },
        {
          '80C': 150000,
          '80D': 25000,
          'HRA exemption': 120000,
          '80CCD(1B)': 50000,
        }
      )
    );

    expect(
      landingRegimeTax(salary, {
        d80C: 150000,
        d80D: 25000,
        hra: 120000,
        nps80CCD1B: 50000,
      })
    ).toEqual({
      oldTax: expected.oldRegime.totalTaxPayable,
      newTax: expected.newRegime.totalTaxPayable,
    });
  });
});
