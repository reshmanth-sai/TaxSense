import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LADDERS, readmePictures } from '../scripts/readme-art';
import { findSnakes, inr, taxReport } from '../scripts/tax';
import { landingRegimeTax, regimeTippingPoint } from './components/landing/helpers/landingTax';
import { buildTaxData, calculateTax } from './utils/taxCalculator';

// If these fail, the tax engine changed: run `npx tsx scripts/readme-art.ts --social`, then correct the README's figures.
describe('README', () => {
  const readme = readFileSync('README.md', 'utf8');

  it('pictures match the tax engine', () => {
    for (const [path, picture] of Object.entries(readmePictures())) expect(readFileSync(path, 'utf8') === picture, path).toBe(true);
  });

  it('text matches the tax engine', () => {
    const newTax = (salary: number, stcg = 0) => calculateTax(buildTaxData({ grossSalary: salary, stcg }, {})).newRegime.totalTaxPayable;
    const example = landingRegimeTax(1500000, { d80C: 150000, d80D: 25000 });
    const figures = [
      ...findSnakes().flatMap((s) => [s.from, s.to, s.loss]),
      ...LADDERS.map((salary) => regimeTippingPoint(salary)!),
      example.oldTax,
      example.newTax,
      newTax(1285000),
      newTax(1000000, 200000),
      newTax(6075000),
    ];
    for (const figure of figures) expect(readme).toContain(inr(figure));
  });

  it('shows what the tax command really prints', () => {
    expect(readme).toContain(taxReport(['1345500', '--80c', '150000', '--80d', '25000']));
  });
});

describe('npm run tax', () => {
  it('warns only inside a snake', () => {
    expect(taxReport(['13,45,500'])).toContain('₹12,75,000 keeps ₹2,820 more');
    expect(taxReport(['1275000'])).not.toContain('Snake!');
    expect(taxReport(['1500000'])).not.toContain('Snake!');
  });

  it.each([[[]], [['abc']], [['-5']], [['12.5L']], [['1500000', '--80c', 'x']], [['1500000', '--rent', '5']]])('rejects %j', (args) => {
    expect(() => taxReport(args)).toThrow();
  });
});
