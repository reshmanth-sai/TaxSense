// Compares both tax regimes in the terminal: `npm run tax -- 1345500 --80c 150000 --80d 25000 --nps 50000`.
// Needs no keys and no network.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { landingRegimeTax } from '../src/components/landing/helpers/landingTax';

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** What is left of a salary after new-regime income tax, with no other income. */
export const takeHome = (salary: number) => salary - landingRegimeTax(salary).newTax;

export type Snake = { from: number; to: number; loss: number };

/** Every stretch where earning more leaves less under the new regime, up to ₹6 crore, in ₹500 steps. */
export function findSnakes(max = 60000000): Snake[] {
  const snakes: Snake[] = [];
  let peak = { salary: 0, kept: 0 };
  let low: { salary: number; kept: number } | null = null;
  for (let salary = 500; salary <= max; salary += 500) {
    const kept = takeHome(salary);
    if (kept >= peak.kept) {
      // Drops under ₹500 are rounding, not a rule.
      if (low && peak.kept - low.kept >= 500) snakes.push({ from: peak.salary, to: low.salary, loss: peak.kept - low.kept });
      peak = { salary, kept };
      low = null;
    } else if (!low || kept < low.kept) {
      low = { salary, kept };
    }
  }
  return snakes;
}

const USAGE = 'Usage: npm run tax -- <yearly salary> [--80c amount] [--80d amount] [--nps amount]\nExample: npm run tax -- 1345500 --80c 150000 --80d 25000';

function amount(name: string, value: string | undefined): number {
  if (value === undefined) return 0;
  const clean = value.replaceAll(',', '');
  if (!/^\d{1,10}$/.test(clean)) throw new Error(`${name} must be a whole number of rupees, like 1345500. Got "${value}".\n\n${USAGE}`);
  return Number(clean);
}

export function taxReport(args: string[]): string {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { '80c': { type: 'string' }, '80d': { type: 'string' }, nps: { type: 'string' } },
  });
  if (positionals.length !== 1) throw new Error(USAGE);
  const salary = amount('Salary', positionals[0]);
  const { oldTax, newTax } = landingRegimeTax(salary, {
    d80C: amount('--80c', values['80c']),
    d80D: amount('--80d', values['80d']),
    nps80CCD1B: amount('--nps', values.nps),
  });

  const row = (name: string, tax: number) => `${name}   tax ${inr(tax).padStart(14)}   you keep ${inr(salary - tax).padStart(14)}`;
  const gap = Math.abs(oldTax - newTax);
  const lines = [
    `Salary ${inr(salary)}, AY 2026-27, age under 60`,
    '',
    row('Old regime', oldTax),
    row('New regime', newTax),
    '',
    gap === 0 ? 'Both cost the same.' : `The ${newTax < oldTax ? 'new' : 'old'} regime costs ${inr(gap)} less.`,
  ];
  const snake = findSnakes().find((s) => salary > s.from && takeHome(salary) < takeHome(s.from));
  if (snake) lines.push(`Snake! Under the new regime, a salary of ${inr(snake.from)} keeps ${inr(takeHome(snake.from) - takeHome(salary))} more than this one.`);
  lines.push('', 'An estimate, not tax advice.');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(taxReport(process.argv.slice(2)));
  } catch (error) {
    const { message } = error as Error;
    console.error(message.includes('Usage:') ? message : `${message.split('.')[0]}.\n\n${USAGE}`);
    process.exitCode = 1;
  }
}
