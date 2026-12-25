// Draws the README's receipt and chart from the app's own tax engine: `npx tsx scripts/readme-art.ts`.
// src/readmeArt.test.ts fails when the committed pictures no longer match the engine.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { landingRegimeTax, regimeTippingPoint } from '../src/components/landing/helpers/landingTax';
import { buildTaxData, calculateTax } from '../src/utils/taxCalculator';

const SALARY = 1500000;
const D80C = 150000;
const D80D = 25000;

const num = (n: number) => n.toLocaleString('en-IN');
const inr = (n: number) => `₹${num(n)}`;

const PAPER = '#F6F3EA';
const INK = '#1D2421';
const FADED = '#5F6763';
const GREEN = '#0B7343';
const FONT = `font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"`;

const text = (x: number, y: number, s: string, o: { size?: number; anchor?: 'middle' | 'end'; bold?: boolean; fill?: string } = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 19}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.bold ? ' font-weight="700"' : ''} fill="${o.fill ?? INK}">${s}</text>`;
const rule = (y: number) => `<path d="M72 ${y}H568" stroke="${INK}" stroke-width="1.5" stroke-dasharray="7 5"/>`;

/** Paper from x 40 to 600 with a torn top edge. */
const paper = (height: number) => {
  const teeth = Array.from({ length: 40 }, (_, i) => `L${40 + i * 14 + 7} 0L${40 + (i + 1) * 14} 9`).join('');
  return `<path d="M40 9${teeth}V${height}H40Z" fill="${PAPER}"/>`;
};

export function receiptSvg(): string {
  const { oldRegime: o, newRegime: n } = calculateTax(buildTaxData({ grossSalary: SALARY }, { '80C': D80C, '80D': D80D }));

  let y = 0;
  const parts: string[] = [];
  const stops: number[] = []; // paper height already out of the printer after each line
  const line = (height: number, svg: (y: number) => string) => {
    y += height;
    parts.push(svg(y));
    stops.push(y + 12);
  };
  const row = (label: string, a: string, b: string, opts: { bold?: boolean; size?: number } = {}) =>
    line(opts.size ? 42 : 34, (at) => text(72, at, label, opts) + text(420, at, a, { ...opts, anchor: 'end' }) + text(568, at, b, { ...opts, anchor: 'end' }));
  const divider = () => line(22, (at) => rule(at));

  line(60, (at) => text(320, at, 'TAXSENSE', { size: 32, bold: true, anchor: 'middle' }));
  line(30, (at) => text(320, at, 'One salary, worked out twice', { anchor: 'middle' }));
  line(26, (at) => text(320, at, 'AY 2026-27 · example, age under 60', { size: 16, anchor: 'middle', fill: FADED }));
  divider();
  row('', 'OLD', 'NEW', { bold: true });
  row('Salary', num(SALARY), num(SALARY));
  row('Standard deduction', `-${num(o.standardDeduction)}`, `-${num(n.standardDeduction)}`);
  row('80C investments', `-${num(D80C)}`, 'not allowed');
  row('80D health cover', `-${num(D80D)}`, 'not allowed');
  row('Taxable income', num(o.taxableIncome), num(n.taxableIncome), { bold: true });
  divider();
  row('Tax from slabs', num(o.baseTax), num(n.baseTax));
  row('Cess, 4%', num(o.cess), num(n.cess));
  divider();
  row('TAX', inr(o.totalTaxPayable), inr(n.totalTaxPayable), { bold: true, size: 24 });
  const totalY = y;
  divider();
  line(38, (at) => text(320, at, `Same person. ${inr(Math.abs(o.totalTaxPayable - n.totalTaxPayable))} apart.`, { bold: true, anchor: 'middle' }));
  line(30, (at) => text(320, at, 'Estimate. Printed by the app’s own tax engine.', { size: 16, anchor: 'middle', fill: FADED }));

  const height = y + 34;
  const start = 4; // the heading is already out when the page opens
  const lines = stops.slice(start);
  const seconds = 6;
  const frames = [`0%{transform:translateY(${height - stops[start - 1]}px)}`];
  lines.forEach((out, i) => {
    const shift = i === lines.length - 1 ? 0 : height - out;
    const from = (i / lines.length) * 100;
    const step = 100 / lines.length;
    if (i > 0) frames.push(`${from.toFixed(2)}%{transform:translateY(${height - lines[i - 1]}px)}`);
    frames.push(`${(from + step * 0.4).toFixed(2)}%{transform:translateY(${shift}px)}`);
  });
  frames.push('100%{transform:translateY(0)}');

  const summary = `Receipt for an example salary of ${inr(SALARY)} with ${inr(D80C)} under 80C and ${inr(D80D)} under 80D. Old regime tax ${inr(o.totalTaxPayable)}. New regime tax ${inr(n.totalTaxPayable)}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 ${height + 30}" role="img" aria-label="${summary}">
<style>
@keyframes feed{${frames.join('')}}
@keyframes ring{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.paper{animation:feed ${seconds}s linear .6s backwards}
.ring{stroke-dasharray:1;animation:ring .6s ease-out ${seconds + 0.9}s backwards}
@media (prefers-reduced-motion:reduce){.paper,.ring{animation:none}}
</style>
<clipPath id="out"><rect width="640" height="${height}"/></clipPath>
<g clip-path="url(#out)"><g class="paper" ${FONT}>
${paper(height)}
${parts.join('\n')}
<path class="ring" pathLength="1" d="M562 ${totalY - 31}C500 ${totalY - 40} 440 ${totalY - 30} 442 ${totalY - 8}C444 ${totalY + 15} 580 ${totalY + 17} 586 ${totalY - 8}C588 ${totalY - 26} 540 ${totalY - 36} 490 ${totalY - 33}" fill="none" stroke="${GREEN}" stroke-width="3.5" stroke-linecap="round"/>
</g></g>
<rect x="14" y="${height - 4}" width="612" height="30" rx="8" fill="#38423E"/>
<rect x="34" y="${height - 4}" width="572" height="5" fill="#121715"/>
<circle cx="600" cy="${height + 13}" r="4" fill="#16E27A"/>
</svg>
`;
}

export function tippingSvg(): string {
  const tip = regimeTippingPoint(SALARY)!;
  const max = 800000;
  const top = 280000;
  const x = (d: number) => 72 + (d / max) * 496;
  const y = (t: number) => 400 - (t / top) * 270;
  const tax = (d: number) => landingRegimeTax(SALARY, { hra: d });
  const newTax = tax(0).newTax;
  const old = Array.from({ length: 81 }, (_, i) => i * 10000).map((d, i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)} ${y(tax(d).oldTax).toFixed(1)}`).join('');
  const claimed = D80C + D80D;
  const dot = (d: number, t: number, fill: string) => `<circle cx="${x(d).toFixed(1)}" cy="${y(t).toFixed(1)}" r="7" fill="${fill}" stroke="${PAPER}" stroke-width="2"/>`;
  const summary = `On a salary of ${inr(SALARY)}, old regime tax falls as deductions grow and drops below the new regime's ${inr(newTax)} at about ${inr(tip)} of deductions.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480" role="img" aria-label="${summary}">
<g ${FONT}>
${paper(480)}
${text(72, 54, 'What would it take for OLD to win?', { size: 22, bold: true })}
${text(72, 82, `Tax on ${inr(SALARY)} as deductions grow`, { size: 16, fill: FADED })}
<path d="M72 400H568" stroke="${INK}" stroke-width="1.5"/>
<path d="M${x(tip).toFixed(1)} 400V${y(newTax).toFixed(1)}" stroke="${GREEN}" stroke-width="1.5" stroke-dasharray="5 4"/>
<path d="M72 ${y(newTax).toFixed(1)}H568" stroke="${GREEN}" stroke-width="4"/>
<path d="${old}" fill="none" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
${dot(claimed, tax(claimed).oldTax, INK)}
${dot(tip, newTax, GREEN)}
${text(x(claimed) + 14, y(tax(claimed).oldTax) - 10, `OLD ${inr(tax(claimed).oldTax)}, this receipt`, { size: 17, bold: true })}
${text(72, y(newTax) + 26, `NEW ${inr(newTax)}, flat`, { size: 17, bold: true, fill: GREEN })}
${text(x(tip), 424, `${inr(tip)}`, { size: 17, bold: true, anchor: 'middle', fill: GREEN })}
${text(72, 424, '₹0', { size: 16, fill: FADED })}
${text(568, 424, inr(max), { size: 16, anchor: 'end', fill: FADED })}
${text(320, 454, 'deductions claimed, besides the standard one', { size: 16, anchor: 'middle', fill: FADED })}
</g>
</svg>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync('docs/readme/receipt.svg', receiptSvg());
  writeFileSync('docs/readme/tipping-point.svg', tippingSvg());
}
