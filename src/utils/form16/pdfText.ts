import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface TextLine {
  y: number;
  items: PositionedTextItem[];
}

function isTextItem(item: unknown): item is {
  str: string;
  transform: unknown[];
  width?: unknown;
} {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as { str: unknown }).str === 'string' &&
    'transform' in item &&
    Array.isArray((item as { transform: unknown }).transform) &&
    (item as { transform: unknown[] }).transform.length >= 6
  );
}

function formatPageText(rawItems: readonly unknown[]): string {
  const items: PositionedTextItem[] = [];
  for (const raw of rawItems) {
    if (!isTextItem(raw) || raw.str.trim() === '') continue;
    const x = Number(raw.transform[4]);
    const y = Number(raw.transform[5]);
    const width =
      typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : 0;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    items.push({ str: raw.str, x, y, width });
  }

  if (items.length === 0) return '';

  // PDF y-coordinates grow upwards, so descending y orders items top-to-bottom.
  items.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: TextLine[] = [];
  for (const item of items) {
    const currentLine = lines[lines.length - 1];
    if (currentLine && Math.abs(currentLine.y - item.y) <= 2) {
      currentLine.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines
    .map((line) => {
      line.items.sort((a, b) => a.x - b.x);
      const first = line.items[0];
      if (!first) return '';
      let lineText = first.str;
      for (let i = 1; i < line.items.length; i++) {
        const prev = line.items[i - 1];
        const curr = line.items[i];
        if (!prev || !curr) continue;
        const gap = curr.x - (prev.x + prev.width);
        if (gap > 6) {
          lineText += `\t${curr.str}`;
        } else {
          const needsSpace = !/\s$/.test(prev.str) && !/^\s/.test(curr.str);
          lineText += needsSpace ? ` ${curr.str}` : curr.str;
        }
      }
      return lineText;
    })
    .join('\n');
}

/**
 * Extracts layout-preserved plain text from a PDF byte buffer using pdf.js legacy build.
 * Cell gaps larger than 6pt become tabs so table columns stay distinguishable.
 */
export async function extractPdfText(
  data: Uint8Array
): Promise<{ text: string; pages: number }> {
  const loadingTask = getDocument({ data, verbosity: 0 });
  const doc = await loadingTask.promise;

  try {
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      pageTexts.push(formatPageText(content.items));
    }
    return {
      text: pageTexts.join('\n'),
      pages: doc.numPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}
