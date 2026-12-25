export type Form16FieldName =
  | 'assessmentYear'
  | 'employeeName'
  | 'pan'
  | 'grossSalary'
  | 'hraExemption'
  | 'ltaExemption'
  | 'otherIncome'
  | 'deduction80C'
  | 'deduction80D'
  | 'deduction80CCD1B'
  | 'deduction80E'
  | 'deduction80G'
  | 'deduction80TTA'
  | 'section24b'
  | 'basicSalary'
  | 'tdsDeducted'
  | 'employerName'
  | 'pfContribution';

export type Form16Fields = Partial<Record<Form16FieldName, number | string | null>>;

/**
 * Single-regex label rules for official TRACES Form 16 Part A/B wording.
 * Kept together in one table so individual rules are easy to adjust against real certificates.
 */
const FORM16_RULES = {
  formMarker: /\b(?:form\s+no\.?\s*16|section\s+203)\b/i,
  grossSalaryHeading: /^\s*(?:1\.\s*)?gross\s+salary\b/i,
  grossSalarySectionEnd: /^\s*(?:2\.|4\.|7\.|10\.)(?:\s|$)/,
  grossSalaryTotalRow: /\(d\)\s*total\b(?!\s+amount\s+deductible)/i,
  grossSalaryFallback17_1:
    /salary\s+as\s+per\s+provisions\s+contained\s+in\s+section\s+17\s*\(\s*1\s*\)/i,
  ltaExemption: /travel\s+concession\s+or\s+assistance\s+under\s+section\s+10\s*\(\s*5\s*\)/i,
  hraExemption: /house\s+rent\s+allowance\s+under\s+section\s+10\s*\(\s*13A\s*\)/i,
  otherIncome:
    /income\s+under\s+the\s+head\s+["']?other\s+sources["']?\s+offered\s+for\s+tds/i,
  section24b:
    /(?:section\s+24\s*\(\s*b\s*\)|\b24\s*\(\s*b\s*\)|interest\s+on\s+(?:borrowed\s+capital|housing\s+loan|home\s+loan))/i,
  deduction80C: /^(?!.*\b(?:80CCC|80CCD)\b).*under\s+section\s+80C\b/i,
  deduction80CCD1B: /80CCD\s*\(\s*1B\s*\)/i,
  deduction80D: /under\s+section\s+80D\b/i,
  deduction80E: /under\s+section\s+80E\b/i,
  deduction80G: /under\s+section\s+80G\b/i,
  deduction80TTA: /under\s+section\s+80TTA\b/i,
  tdsSummaryRow: /^\s*total(?:\s*\(\s*rs\.?\s*\))?(?=\t|$|\s+(?:[-₹(\d]|Rs\.?))/i,
  tdsFallbackRow: /(?:total\s+tax\s+deducted|tax\s+deducted\s+at\s+source)/i,
  assessmentYearLabel: /assessment\s+year/i,
  assessmentYearValue: /\b20\d{2}-\d{2}\b/,
  employeePan: /\b[A-Z]{3}P[A-Z][0-9]{4}[A-Z]\b/,
  employerName: /name(?:\s+and\s+address)?\s+of\s+(?:the\s+)?employer/i,
  employeeName: /name(?:\s+and\s+address)?\s+of\s+(?:the\s+)?employee/i,
} as const;

const ZERO_AS_NULL_RULES: ReadonlyArray<readonly [Form16FieldName, RegExp]> = [
  ['ltaExemption', FORM16_RULES.ltaExemption],
  ['hraExemption', FORM16_RULES.hraExemption],
  ['otherIncome', FORM16_RULES.otherIncome],
  ['section24b', FORM16_RULES.section24b],
  ['deduction80C', FORM16_RULES.deduction80C],
  ['deduction80CCD1B', FORM16_RULES.deduction80CCD1B],
  ['deduction80D', FORM16_RULES.deduction80D],
  ['deduction80E', FORM16_RULES.deduction80E],
  ['deduction80G', FORM16_RULES.deduction80G],
  ['deduction80TTA', FORM16_RULES.deduction80TTA],
];

const ANY_HEADER_LABEL_RE =
  /name(?:\s+and\s+address)?\s+of\s+(?:the\s+)?(?:employer|employee)|^(?:pan|tan)\s+of\b|^assessment\s+year\b/i;

const MONEY_TOKEN_RE =
  /(?<![A-Za-z0-9.,/-])(?:\(\s*(?:-(?:(?:Rs\.?|₹)\s*)?|(?:Rs\.?|₹)\s*-?)?(?:\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s*\)|(?:-(?:(?:Rs\.?|₹)\s*)?|(?:Rs\.?|₹)\s*-?)?(?:\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![A-Za-z0-9.,(\/-]|\s*\(\d+[A-Za-z]+\))/gi;

function parseMoneyToken(token: string): number | null {
  let s = token.trim();
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/(?:Rs\.?|₹)/gi, '').trim();
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  }
  s = s.replace(/,/g, '');
  if (s === '') return null;
  const parsed = Number(s);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.round(parsed);
  const signed = negative ? -rounded : rounded;
  return signed === 0 ? 0 : signed;
}

function extractMoneyAmounts(text: string): number[] {
  const amounts: number[] = [];
  const re = new RegExp(MONEY_TOKEN_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const parsed = parseMoneyToken(match[0]);
    if (parsed !== null) {
      amounts.push(parsed);
    }
  }
  return amounts;
}

function extractAmountsAfterLabel(line: string, rule: RegExp): number[] {
  if (line.includes('\t')) {
    const cells = line.split('\t');
    const cellIdx = cells.findIndex((cell) => rule.test(cell));
    const matchedCell = cellIdx !== -1 ? cells[cellIdx] : undefined;
    if (matchedCell !== undefined) {
      const trailingAmounts = extractMoneyAmounts(cells.slice(cellIdx + 1).join(' '));
      if (trailingAmounts.length > 0) {
        return trailingAmounts;
      }
      const cellMatch = rule.exec(matchedCell);
      if (cellMatch) {
        return extractMoneyAmounts(matchedCell.slice(cellMatch.index + cellMatch[0].length));
      }
      return [];
    }
  }

  const match = rule.exec(line);
  if (!match) return [];
  return extractMoneyAmounts(line.slice(match.index + match[0].length));
}

function extractLastAmountForRule(lines: readonly string[], rule: RegExp): number | null {
  for (const line of lines) {
    if (!rule.test(line)) continue;
    const amounts = extractAmountsAfterLabel(line, rule);
    if (amounts.length > 0) {
      return amounts[amounts.length - 1] ?? null;
    }
  }
  return null;
}

function extractGrossSalary(lines: readonly string[]): number | null {
  let inGrossSection = false;
  for (const line of lines) {
    if (!inGrossSection) {
      if (FORM16_RULES.grossSalaryHeading.test(line)) {
        inGrossSection = true;
      }
      continue;
    }
    if (FORM16_RULES.grossSalarySectionEnd.test(line)) {
      inGrossSection = false;
      continue;
    }
    if (FORM16_RULES.grossSalaryTotalRow.test(line)) {
      const amounts = extractAmountsAfterLabel(line, FORM16_RULES.grossSalaryTotalRow);
      if (amounts.length > 0) {
        return amounts[amounts.length - 1] ?? null;
      }
    }
  }

  return extractLastAmountForRule(lines, FORM16_RULES.grossSalaryFallback17_1);
}

function extractTdsDeducted(lines: readonly string[]): number | null {
  for (const line of lines) {
    if (!FORM16_RULES.tdsSummaryRow.test(line)) continue;
    const amounts = extractAmountsAfterLabel(line, FORM16_RULES.tdsSummaryRow);
    // Part A summary row columns are [amount paid/credited, tax deducted, tax deposited].
    if (amounts.length >= 3) {
      return amounts[1] ?? null;
    }
  }

  return extractLastAmountForRule(lines, FORM16_RULES.tdsFallbackRow);
}

function extractAssessmentYear(lines: readonly string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined || !FORM16_RULES.assessmentYearLabel.test(line)) continue;
    const sameLineMatch = FORM16_RULES.assessmentYearValue.exec(line);
    if (sameLineMatch) return sameLineMatch[0];
    const nextLine = lines[i + 1];
    if (nextLine !== undefined) {
      const nextLineMatch = FORM16_RULES.assessmentYearValue.exec(nextLine);
      if (nextLineMatch) return nextLineMatch[0];
    }
  }
  return null;
}

function extractPan(text: string): string | null {
  const match = FORM16_RULES.employeePan.exec(text);
  return match ? match[0] : null;
}

function trimPartyValue(raw: string): string | null {
  const beforeComma = (raw.split(',')[0] ?? '').trim();
  return beforeComma === '' ? null : beforeComma;
}

function extractPartyName(lines: readonly string[], labelRule: RegExp): string | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined || !labelRule.test(line)) continue;

    const cells = line.split('\t');
    const cellIdx = cells.findIndex((cell) => labelRule.test(cell));
    const cell = cellIdx !== -1 ? cells[cellIdx] : undefined;
    if (cell !== undefined) {
      const match = labelRule.exec(cell);
      if (match) {
        const afterLabel = cell.slice(match.index + match[0].length);
        const colonMatch = /^\s*:\s*(.*)$/.exec(afterLabel);
        if (colonMatch) {
          const val = trimPartyValue(colonMatch[1] ?? '');
          if (val !== null) return val;
        }
      }

      const nextCellRaw = cells[cellIdx + 1];
      if (nextCellRaw !== undefined) {
        const nextCell = nextCellRaw.trim();
        // Skip the next cell if it is the adjacent column's header (e.g. Employer\tEmployee).
        if (nextCell !== '' && !ANY_HEADER_LABEL_RE.test(nextCell)) {
          const val = trimPartyValue(nextCell);
          if (val !== null) return val;
        }
      }
    }

    const nextLine = lines[i + 1];
    if (nextLine !== undefined) {
      const nextCells = nextLine.split('\t');
      const targetCell =
        (cellIdx >= 0 ? nextCells[cellIdx] : undefined) ?? nextCells[0] ?? '';
      const candidate = targetCell.trim();
      if (candidate !== '' && !ANY_HEADER_LABEL_RE.test(candidate)) {
        const val = trimPartyValue(candidate);
        if (val !== null) return val;
      }
    }
  }
  return null;
}

function zeroToNull(amount: number | null): number | null {
  return amount === 0 ? null : amount;
}

/**
 * Parses extracted Form 16 plain text into structured tax fields using deterministic rules.
 * Returns null if the document does not look like a Form 16 or lacks a gross salary.
 */
export function parseForm16Text(text: string): Form16Fields | null {
  if (!FORM16_RULES.formMarker.test(text)) {
    return null;
  }

  const lines = text.split(/\r?\n/);
  const grossSalary = extractGrossSalary(lines);
  if (grossSalary === null) {
    return null;
  }

  const fields: Form16Fields = {
    assessmentYear: extractAssessmentYear(lines),
    employeeName: extractPartyName(lines, FORM16_RULES.employeeName),
    pan: extractPan(text),
    grossSalary,
    hraExemption: null,
    ltaExemption: null,
    otherIncome: null,
    deduction80C: null,
    deduction80D: null,
    deduction80CCD1B: null,
    deduction80E: null,
    deduction80G: null,
    deduction80TTA: null,
    section24b: null,
    basicSalary: null,
    tdsDeducted: extractTdsDeducted(lines),
    employerName: extractPartyName(lines, FORM16_RULES.employerName),
    pfContribution: null,
  };

  for (const [field, rule] of ZERO_AS_NULL_RULES) {
    fields[field] = zeroToNull(extractLastAmountForRule(lines, rule));
  }

  return fields;
}
