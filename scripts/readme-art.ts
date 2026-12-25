// Draws the README's pictures from the app's own tax engine: `npx tsx scripts/readme-art.ts`.
// Add `--social` to also redraw docs/readme/social.png, which is uploaded by hand in the GitHub settings.
// src/readmeArt.test.ts fails when the committed pictures no longer match the engine.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { regimeTippingPoint } from '../src/components/landing/helpers/landingTax';
import { findSnakes, inr, takeHome } from './tax';

const FONT = JSON.parse(readFileSync(new URL('./readme-font.json', import.meta.url), 'utf8')) as {
  unitsPerEm: number;
  glyphs: Record<string, [number, string]>;
};

const THEMES = {
  light: { cloth: '#E9BE62', cell: '#F1CF80', alt: '#E6B451', trap: ['#E19856', '#DC7E4C'], line: '#A8301C', ink: '#2A1A12', good: '#8FA653', snake: '#1C1512', skin: '#C9952F', sub: '#6B3A1E', loss: '#8F2413', piece: '#B3261E' },
  dark: { cloth: '#1B2340', cell: '#232D50', alt: '#1E2746', trap: ['#4F2A33', '#672C2F'], line: '#C98A2E', ink: '#F3DFAE', good: '#4F7440', snake: '#EBC25C', skin: '#A8301C', sub: '#D3B479', loss: '#EBC25C', piece: '#E2574C' },
};
type Theme = keyof typeof THEMES;
type Colours = (typeof THEMES)[Theme];
type Point = [number, number];

const lakh = (n: number) => (n / 100000).toFixed(2);
const f1 = (n: number) => n.toFixed(1);

/** Text as outlines: a README picture cannot load a font. Each letter is defined once and reused. */
function lettering() {
  const used = new Map<string, string>();
  const text = (x: number, y: number, s: string, size: number, fill: string, anchor: 'start' | 'middle' | 'end' = 'middle') => {
    const k = size / FONT.unitsPerEm;
    const width = [...s].reduce((w, c) => w + FONT.glyphs[c][0], 0);
    let at = 0;
    const letters = [...s].map((c) => {
      const [advance, path] = FONT.glyphs[c];
      const id = `g${c.codePointAt(0)!.toString(16)}`;
      const use = path ? `<use href="#${id}" x="${at}"/>` : '';
      if (path) used.set(id, path);
      at += advance;
      return use;
    });
    const left = x - (anchor === 'middle' ? (width * k) / 2 : anchor === 'end' ? width * k : 0);
    return `<g transform="translate(${f1(left)} ${f1(y)}) scale(${k.toFixed(4)} ${(-k).toFixed(4)})" fill="${fill}">${letters.join('')}</g>`;
  };
  const defs = () => `<defs>${[...used].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join('')}</defs>`;
  return { text, defs };
}

const svg = (w: number, h: number, label: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">\n${body}\n</svg>\n`;

/** Printed cloth with a leaf border. */
function cloth(w: number, h: number, c: Colours): string {
  const leaf = (x: number, y: number, turn: number) => `<use href="#leaf" transform="translate(${f1(x)} ${f1(y)}) rotate(${turn})"/>`;
  const nx = Math.round((w - 48) / 28);
  const ny = Math.round((h - 48) / 28);
  let leaves = '';
  for (let i = 1; i < nx; i++) leaves += leaf(24 + (i * (w - 48)) / nx, 24, 0) + leaf(24 + (i * (w - 48)) / nx, h - 24, 180);
  for (let i = 1; i < ny; i++) leaves += leaf(24, 24 + (i * (h - 48)) / ny, -90) + leaf(w - 24, 24 + (i * (h - 48)) / ny, 90);
  return `<g id="leaf-def" display="none"><g id="leaf"><path d="M-9 0Q0 -9 9 0Q0 9 -9 0Z" fill="${c.line}"/><circle cx="14" r="2.6" fill="${c.good}"/></g></g>
<rect width="${w}" height="${h}" rx="6" fill="${c.cloth}"/><g fill="none" stroke="${c.line}" stroke-width="2.5"><rect x="12" y="12" width="${w - 24}" height="${h - 24}"/><rect x="36" y="36" width="${w - 72}" height="${h - 72}"/></g>
${leaves}`;
}

/** A snake from head to tail, and the line down its back. */
function snake(head: Point, tail: Point, c: Colours, o: { width: number; waves: number; swing: number }) {
  const n = 160;
  const [dx, dy] = [tail[0] - head[0], tail[1] - head[1]];
  const length = Math.hypot(dx, dy);
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const back: Point[] = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const side = Math.sin(t * o.waves * 2 * Math.PI) * o.swing * Math.sin(Math.PI * clamp(t * 1.15, 0, 1)) ** 0.6;
    return [head[0] + t * dx - (side * dy) / length, head[1] + t * dy + (side * dx) / length];
  });
  const slope = back.map((_, i) => {
    const [a, b] = [back[Math.max(0, i - 1)], back[Math.min(n - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as Point;
  });
  const half = back.map((_, i) => {
    const t = i / (n - 1);
    return o.width * (0.75 + 0.5 * Math.sin(Math.PI * clamp(t * 1.6, 0, 1))) * clamp((1 - t) * 2.6, 0.06, 1);
  });
  const edge = (sign: number) => back.map(([x, y], i) => `${f1(x - sign * slope[i][1] * half[i])},${f1(y + sign * slope[i][0] * half[i])}`);
  let body = `<polygon points="${[...edge(1), ...edge(-1).reverse()].join(' ')}" fill="${c.snake}" stroke="${c.cloth}" stroke-width="3" paint-order="stroke"/>`;

  let travelled = 0;
  let next = o.width * 2.6;
  let marks = '';
  for (let i = 1; i < n * 0.94; i++) {
    travelled += Math.hypot(back[i][0] - back[i - 1][0], back[i][1] - back[i - 1][1]);
    if (travelled < next) continue;
    next += o.width * 1.75;
    const r = half[i] / 2;
    marks += `<path d="M${f1(-r * 1.25)} 0L0 ${f1(r)}L${f1(r * 1.25)} 0L0 ${f1(-r)}Z" transform="translate(${f1(back[i][0])} ${f1(back[i][1])}) rotate(${((Math.atan2(slope[i][1], slope[i][0]) * 180) / Math.PI).toFixed(0)})"/>`;
  }
  body += `<g fill="${c.skin}">${marks}</g>`;

  const facing = (Math.atan2(-slope[0][1], -slope[0][0]) * 180) / Math.PI;
  body += `<g transform="translate(${f1(head[0])} ${f1(head[1])}) rotate(${facing.toFixed(0)}) scale(${(o.width / 15).toFixed(2)})"><path d="M34 0H50M50 0l9 -6M50 0l9 6" stroke="${c.line}" stroke-width="3" fill="none"/><path d="M-12 -12C-2 -25 24 -22 36 -7Q40 0 36 7C24 22 -2 25 -12 12Z" fill="${c.snake}" stroke="${c.cloth}" stroke-width="2"/><g fill="${c.cloth}"><circle cx="17" cy="-9" r="4.4"/><circle cx="17" cy="9" r="4.4"/></g><g fill="${c.snake}"><circle cx="18" cy="-9" r="2"/><circle cx="18" cy="9" r="2"/></g></g>`;
  return { body, back };
}

/** 80 salaries, ₹1,000 apart. A red square keeps less than the square where the trap starts. */
export function boardSvg(theme: Theme, moving: boolean): string {
  const c = THEMES[theme];
  const { text, defs } = lettering();
  const [trap] = findSnakes(1500000);
  const step = 1000;
  const first = trap.from - 4 * step;
  const salaries = Array.from({ length: 80 }, (_, i) => first + i * step);
  const top = Math.floor(trap.to / step) * step; // the last whole square inside the trap that still loses the most
  const landing = salaries
    .filter((s) => s <= trap.from)
    .reduce((best, s) => (Math.abs(takeHome(s) - takeHome(top)) < Math.abs(takeHome(best) - takeHome(top)) ? s : best), first);
  const free = salaries.find((s) => s > trap.to && takeHome(s) >= takeHome(trap.from))!;

  const [w, h, x0, y0, cw, ch] = [1000, 890, 60, 186, 88, 76];
  const at = (s: number): Point => {
    const i = (s - first) / step;
    const row = Math.floor(i / 10);
    return [x0 + (row % 2 ? 9 - (i % 10) : i % 10) * cw, y0 + (7 - row) * ch];
  };
  const cells = salaries.map((s, i) => {
    const [x, y] = at(s);
    const inTrap = s > trap.from && takeHome(s) < takeHome(trap.from);
    const odd = (Math.floor(i / 10) + i) % 2;
    const fill = s === trap.from || s === free ? c.good : inTrap ? c.trap[odd] : odd ? c.alt : c.cell;
    const big = [landing, trap.from, top, free].includes(s);
    return `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" fill="${fill}"/>${text(x + cw / 2, y + ch / 2 + (big ? 12 : 9), lakh(s), big ? 34 : 25, c.ink)}`;
  });

  const [hx, hy] = at(top);
  const [tx, ty] = at(landing);
  const { body, back } = snake([hx + cw / 2, hy + ch + 30], [tx + cw / 2 + 4, ty + 2], c, { width: 17, waves: 2.5, swing: 70 });
  const route = `M${back.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L')}`;
  const [ex, ey] = back[back.length - 1];
  const piece = `<path d="M-17 13Q-17 -19 0 -25Q17 -19 17 13Q0 21 -17 13Z" fill="${c.piece}" stroke="${c.cloth}" stroke-width="3"/><circle cy="-26" r="5" fill="${c.skin}" stroke="${c.cloth}" stroke-width="2"/><path d="M-15 5Q0 12 15 5" fill="none" stroke="${c.skin}" stroke-width="3"/>`;
  const player = moving
    ? `<g>${piece}<animateMotion path="${route}" dur="5s" begin="0s" fill="freeze" calcMode="spline" keyPoints="0;0;1;1" keyTimes="0;.3;.86;1" keySplines="0 0 1 1;.5 0 .4 1;0 0 1 1"/></g>`
    : `<g transform="translate(${f1(ex)} ${f1(ey)})">${piece}</g>`;

  const words = [
    text(500, 102, 'The raise that slides backwards', 57, c.ink),
    text(500, 153, 'Each square is a salary, in lakh rupees', 34, c.sub),
    text(500, h - 52, `Earn ${lakh(top)}, keep about what ${lakh(landing)} keeps`, 34, c.ink),
  ];
  const label = `A snakes and ladders board. Every square is a salary. A snake runs from ${inr(top)} down to ${inr(landing)}.`;
  return svg(w, h, label, `${defs()}${cloth(w, h, c)}\n<g stroke="${c.line}" stroke-width="2.5">${cells.join('').replaceAll('<g ', '<g stroke="none" ')}</g>\n${words.join('')}\n${body}\n${player}`);
}

export function snakesSvg(theme: Theme): string {
  const c = THEMES[theme];
  const { text, defs } = lettering();
  const all = findSnakes();
  const longest = Math.max(...all.map((s) => s.loss));
  const [w, h] = [1000, 210 + all.length * 104];
  const rows = all.map((s, i) => {
    const y = 214 + i * 104;
    const long = s.loss / longest;
    const reach = 26 + 400 * long;
    const big = long > 0.5;
    const lie = y + (big ? -6 : 8);
    const { body } = snake([384 + reach, lie], [384, lie], c, big ? { width: 13, waves: 3, swing: 18 } : { width: 9, waves: 1, swing: 4 + 16 * long });
    const loss = `keep ${inr(s.loss)} less`;
    return `${text(66, y - 4, `From ${inr(s.from)}`, 31, c.sub, 'start')}${text(66, y + 32, `to ${inr(s.to)}`, 31, c.ink, 'start')}${body}${big ? text(384 + reach, y + 56, loss, 34, c.loss, 'end') : text(384 + reach + 48, y + 19, loss, 34, c.loss, 'start')}`;
  });
  const count = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'][all.length];
  const words = text(500, 104, `${count} snakes in the new regime`, 52, c.ink) + text(500, 150, 'Longer snake, bigger loss', 34, c.sub);
  const label = `${count} salary ranges where earning more leaves less: ${all.map((s) => `${inr(s.from)} to ${inr(s.to)}, ${inr(s.loss)} less`).join('; ')}.`;
  return svg(w, h, label, `${defs()}${cloth(w, h, c)}\n${words}\n${rows.join('\n')}`);
}

export const LADDERS = [1400000, 1500000, 2000000, 2500000];

/** Deductions needed before the old regime costs less. One rung is ₹1 lakh. */
export function laddersSvg(theme: Theme): string {
  const c = THEMES[theme];
  const { text, defs } = lettering();
  const [w, h, floor, rung] = [1000, 810, 664, 47];
  const ladders = LADDERS.map((salary, i) => {
    const need = regimeTippingPoint(salary)!;
    const x = 170 + i * 220;
    const top = floor - (need / 100000) * rung;
    const steps = Array.from({ length: Math.floor(need / 100000) }, (_, r) => `M${x - 34} ${floor - (r + 1) * rung + 8}h68`).join('');
    return `<path d="M${x - 34} ${floor}V${f1(top - 14)}M${x + 34} ${floor}V${f1(top - 14)}" stroke="${c.snake}" stroke-width="11" stroke-linecap="round"/><path d="${steps}" stroke="${c.line}" stroke-width="8"/>${text(x, top - 34, inr(need), 35, c.ink)}${text(x, floor + 46, `${salary / 100000} lakh`, 35, c.ink)}`;
  });
  const words = text(500, 104, 'The old regime has the ladders', 52, c.ink) + text(500, 150, 'Deductions you need before it costs less', 34, c.sub) + text(500, floor + 88, 'Your salary', 31, c.sub);
  const label = `Four ladders. ${LADDERS.map((s) => `At a salary of ${inr(s)} the old regime needs ${inr(regimeTippingPoint(s)!)} of deductions to cost less`).join('. ')}.`;
  return svg(w, h, label, `${defs()}${cloth(w, h, c)}\n${words}\n<path d="M60 ${floor}H940" stroke="${c.line}" stroke-width="4"/>\n${ladders.join('\n')}`);
}

/** The picture GitHub shows when the repository is shared: 1280 by 640. */
export function socialSvg(): string {
  const c = THEMES.light;
  const { text, defs } = lettering();
  const [trap] = findSnakes(1500000);
  const board = boardSvg('light', false).replace('<svg ', '<svg x="650" y="112" width="574" height="416" ').replace('viewBox="0 0 1000 890"', 'viewBox="58 172 884 624" preserveAspectRatio="xMidYMid meet"');
  const words = [
    text(76, 170, 'TaxSense', 92, c.ink, 'start'),
    text(76, 270, 'Earn more, keep less?', 50, c.loss, 'start'),
    text(76, 330, `From ${inr(trap.from)} to ${inr(trap.to)}`, 34, c.ink, 'start'),
    text(76, 376, `you keep ${inr(trap.loss)} less.`, 34, c.ink, 'start'),
    text(76, 470, 'Old or new tax regime?', 38, c.ink, 'start'),
    text(76, 518, 'See which costs you less.', 38, c.ink, 'start'),
    text(76, 568, 'Estimates, AY 2026-27', 25, c.sub, 'start'),
  ];
  return svg(1280, 640, 'TaxSense', `${defs()}${cloth(1280, 640, c)}\n${words.join('')}\n${board}`);
}

/** Every picture the README uses, by path. */
export function readmePictures(): Record<string, string> {
  const pictures: Record<string, string> = {};
  for (const theme of ['light', 'dark'] as const) {
    pictures[`docs/readme/board-${theme}.svg`] = boardSvg(theme, true);
    pictures[`docs/readme/board-${theme}-still.svg`] = boardSvg(theme, false);
    pictures[`docs/readme/snakes-${theme}.svg`] = snakesSvg(theme);
    pictures[`docs/readme/ladders-${theme}.svg`] = laddersSvg(theme);
  }
  return pictures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('docs/readme', { recursive: true });
  for (const [path, picture] of Object.entries(readmePictures())) writeFileSync(path, picture);
  if (process.argv.includes('--social')) {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
    await page.setContent(`<style>body{margin:0}</style>${socialSvg()}`);
    await page.screenshot({ path: 'docs/readme/social.png' });
    await browser.close();
  }
}
