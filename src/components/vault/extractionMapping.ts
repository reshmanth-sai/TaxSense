import type { ConfirmedDeductions } from '../../store/useTaxStore';

export type MappedDeductionKey = Extract<
  keyof ConfirmedDeductions,
  '80C' | '80D' | 'HRA exemption' | '80CCD(1B)' | 'section24b' | '80E' | '80G' | '80TTA'
>;

export interface ExtractedForm16Input {
  assessmentYear?: unknown;
  employeeName?: unknown;
  pan?: unknown;
  grossSalary?: unknown;
  hraExemption?: unknown;
  ltaExemption?: unknown;
  otherIncome?: unknown;
  deduction80C?: unknown;
  deduction80D?: unknown;
  deduction80CCD1B?: unknown;
  deduction80E?: unknown;
  deduction80G?: unknown;
  deduction80TTA?: unknown;
  section24b?: unknown;
  basicSalary?: unknown;
  tdsDeducted?: unknown;
  employerName?: unknown;
  pfContribution?: unknown;
}

export interface MappedIncomeProfile {
  grossSalary: number;
  otherIncome: number;
  tdsDeducted: number;
  employerName: string;
  employeeName: string;
  pan: string;
  pfContribution: number;
  basicSalary: number;
}

export type OptionalMappedDeductionKey = Extract<
  MappedDeductionKey,
  '80E' | '80G' | '80TTA'
>;

export type MappedDeductions = {
  '80C': number;
  '80D': number;
  'HRA exemption': number;
  '80CCD(1B)': number;
  section24b: number;
  '80E'?: number;
  '80G'?: number;
  '80TTA'?: number;
};

export interface MappedExtractionResult {
  income: MappedIncomeProfile;
  deductions: MappedDeductions;
}

const STATUTORY_DEDUCTION_CAPS: Partial<Record<MappedDeductionKey, number>> = {
  '80C': 150000,
  '80D': 100000, // the store applies the limit for the person's age
  '80CCD(1B)': 50000,
  '80TTA': 10000,
  section24b: 200000,
};

function repairNumber(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return 0;
  }
  if (value === '') {
    return 0;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.max(0, parsed);
}

function repairDeduction(key: MappedDeductionKey, value: unknown): number {
  const repaired = repairNumber(value);
  const cap = STATUTORY_DEDUCTION_CAPS[key];
  return cap !== undefined ? Math.min(repaired, cap) : repaired;
}

function hasProvidedValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

function repairString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Validates, repairs, caps, and maps Form 16 extraction output into the
 * income profile fields and deduction keys stored in Zustand.
 */
export function mapExtractionToStore(
  data: ExtractedForm16Input | Record<string, unknown> | null | undefined
): MappedExtractionResult {
  const input: Record<string, unknown> =
    data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

  // 1. Validate mandatory fields
  const errors: string[] = [];
  const rawGrossSalary = input.grossSalary;
  const grossSalary = Number(rawGrossSalary);
  if (
    rawGrossSalary === undefined ||
    rawGrossSalary === null ||
    (typeof rawGrossSalary !== 'number' && typeof rawGrossSalary !== 'string') ||
    !Number.isFinite(grossSalary) ||
    grossSalary <= 0
  ) {
    errors.push('Gross Salary (Section 17(1))');
  }

  if (errors.length > 0) {
    throw new Error(`Ingestion failed: Missing or invalid value for ${errors.join(', ')}.`);
  }

  // 2. Normalize and repair numbers in client sandbox, enforcing statutory caps
  // Leave identity fields blank when the document does not carry them. A
  // placeholder PAN would be indistinguishable from an extracted one and
  // would flow straight into the computation export.
  const income: MappedIncomeProfile = {
    grossSalary: repairNumber(input.grossSalary),
    otherIncome: repairNumber(input.otherIncome),
    tdsDeducted: repairNumber(input.tdsDeducted),
    employerName: repairString(input.employerName),
    employeeName: repairString(input.employeeName),
    pan: repairString(input.pan),
    pfContribution: repairNumber(input.pfContribution),
    basicSalary: repairNumber(input.basicSalary),
  };

  // LTA not stored, tracked as open question.
  const deductions: MappedDeductions = {
    '80C': repairDeduction('80C', input.deduction80C),
    '80D': repairDeduction('80D', input.deduction80D),
    'HRA exemption': repairDeduction('HRA exemption', input.hraExemption),
    '80CCD(1B)': repairDeduction('80CCD(1B)', input.deduction80CCD1B),
    section24b: repairDeduction('section24b', input.section24b),
  };

  // Only populate optional deductions when the extraction carried a value,
  // so missing Form 16 fields do not overwrite manual user entries with 0.
  const optionalDeductionInputs: ReadonlyArray<readonly [OptionalMappedDeductionKey, unknown]> = [
    ['80E', input.deduction80E],
    ['80G', input.deduction80G],
    ['80TTA', input.deduction80TTA],
  ];

  for (const [key, rawValue] of optionalDeductionInputs) {
    if (hasProvidedValue(rawValue)) {
      deductions[key] = repairDeduction(key, rawValue);
    }
  }

  return { income, deductions };
}
