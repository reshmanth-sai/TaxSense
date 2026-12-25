export const SCORED_FIELDS = [
  'assessmentYear',
  'employeeName',
  'pan',
  'grossSalary',
  'hraExemption',
  'ltaExemption',
  'otherIncome',
  'deduction80C',
  'deduction80D',
  'deduction80CCD1B',
  'deduction80E',
  'deduction80G',
  'deduction80TTA',
  'section24b',
  'basicSalary',
  'tdsDeducted',
  'employerName',
  'pfContribution',
] as const;

export type ScoredField = (typeof SCORED_FIELDS)[number];

export const PRIVATE_FIELDS: readonly string[] = ['employeeName', 'pan'];

export type Expected = Partial<Record<ScoredField, number | string | null>>;

export interface FieldScore {
  field: string;
  expected: unknown;
  actual: unknown;
  ok: boolean;
}

export interface AccuracyStats {
  correct: number;
  scored: number;
  accuracy: number;
}

export interface EvalSummary {
  perField: Record<string, AccuracyStats>;
  overall: AccuracyStats;
}

const NUMERIC_STRING_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || !NUMERIC_STRING_RE.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isFieldMatch(expectedVal: number | string | null, actualVal: unknown): boolean {
  if (expectedVal === null) {
    return actualVal === null || actualVal === undefined;
  }
  if (typeof expectedVal === 'number') {
    const actualNum = toFiniteNumber(actualVal);
    return (
      actualNum !== null &&
      Number.isFinite(expectedVal) &&
      Math.abs(actualNum - expectedVal) <= 1
    );
  }
  if (typeof expectedVal === 'string') {
    if (typeof actualVal !== 'string') return false;
    return normalizeText(expectedVal) === normalizeText(actualVal);
  }
  return false;
}

/**
 * Scores extracted Form 16 fields against expected ground truth.
 * Omitted expected fields are skipped; `null` requires `null` or `undefined`.
 */
export function scoreExtraction(
  expected: Expected,
  actual: Record<string, unknown>
): FieldScore[] {
  const safeActual = actual ?? {};
  const results: FieldScore[] = [];

  for (const field of SCORED_FIELDS) {
    const expectedVal = expected[field];
    if (expectedVal === undefined) {
      continue;
    }
    const actualVal = safeActual[field];
    results.push({
      field,
      expected: expectedVal,
      actual: actualVal,
      ok: isFieldMatch(expectedVal, actualVal),
    });
  }

  return results;
}

/**
 * Computes per-field and overall extraction accuracy across scored cases.
 */
export function summarise(
  results: { caseId: string; fields: ReturnType<typeof scoreExtraction> }[]
): EvalSummary {
  const counts = new Map<string, { correct: number; scored: number }>();
  let totalCorrect = 0;
  let totalScored = 0;

  for (const result of results) {
    for (const item of result.fields) {
      const stat = counts.get(item.field) ?? { correct: 0, scored: 0 };
      stat.scored += 1;
      if (item.ok) {
        stat.correct += 1;
        totalCorrect += 1;
      }
      totalScored += 1;
      counts.set(item.field, stat);
    }
  }

  const perField: Record<string, AccuracyStats> = {};
  for (const field of SCORED_FIELDS) {
    const stat = counts.get(field);
    if (stat && stat.scored > 0) {
      perField[field] = {
        correct: stat.correct,
        scored: stat.scored,
        accuracy: stat.correct / stat.scored,
      };
      counts.delete(field);
    }
  }
  for (const [field, stat] of counts.entries()) {
    if (stat.scored > 0) {
      perField[field] = {
        correct: stat.correct,
        scored: stat.scored,
        accuracy: stat.correct / stat.scored,
      };
    }
  }

  return {
    perField,
    overall: {
      correct: totalCorrect,
      scored: totalScored,
      accuracy: totalScored > 0 ? totalCorrect / totalScored : 0,
    },
  };
}
