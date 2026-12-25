import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { receiptSvg, tippingSvg } from '../scripts/readme-art';

// If this fails, the tax engine changed: run `npx tsx scripts/readme-art.ts`, then check the README's figures.
it('the README pictures match the tax engine', () => {
  expect(readFileSync('docs/readme/receipt.svg', 'utf8')).toBe(receiptSvg());
  expect(readFileSync('docs/readme/tipping-point.svg', 'utf8')).toBe(tippingSvg());
});
