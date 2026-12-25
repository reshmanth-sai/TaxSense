import type { TaxData } from '../types';
import {
  useTaxStore,
  type ConfirmedDeductions,
  type IncomeProfile,
} from '../store/useTaxStore';

export interface ExtractionConfirmValues {
  employerName: string;
  grossSalary: number;
  tdsDeducted: number;
  pfContribution: number;
  hraExemption: number;
  otherIncome: number;
  deduction80C: number;
  deduction80D: number;
  deduction80CCD1B: number;
  deduction80E: number;
  deduction80G: number;
  deduction80TTA: number;
  section24b: number;
  basicSalary: number;
}

/**
 * Derives the initial form values for ExtractionConfirm from optional freshly
 * extracted Form 16 fields, falling back to the persisted store slices.
 */
export function initialConfirmValues(
  extractedData: Partial<TaxData> | null | undefined,
  incomeProfile: Partial<IncomeProfile>,
  confirmedDeductions: Partial<ConfirmedDeductions>
): ExtractionConfirmValues {
  const grossSalary = extractedData?.grossSalary ?? incomeProfile.grossSalary ?? 0;

  return {
    employerName: extractedData?.employerName || incomeProfile.employerName || '',
    grossSalary,
    tdsDeducted: extractedData?.tdsDeducted ?? incomeProfile.tdsDeducted ?? 0,
    pfContribution: extractedData?.pfContribution ?? incomeProfile.pfContribution ?? 0,
    hraExemption: extractedData?.hraExemption ?? confirmedDeductions['HRA exemption'] ?? 0,
    otherIncome: extractedData?.otherIncome ?? incomeProfile.otherIncome ?? 0,
    deduction80C: extractedData?.deduction80C ?? confirmedDeductions['80C'] ?? 0,
    deduction80D: extractedData?.deduction80D ?? confirmedDeductions['80D'] ?? 0,
    deduction80CCD1B: extractedData?.deduction80CCD1B ?? confirmedDeductions['80CCD(1B)'] ?? 0,
    deduction80E: extractedData?.deduction80E ?? confirmedDeductions['80E'] ?? 0,
    deduction80G: extractedData?.deduction80G ?? confirmedDeductions['80G'] ?? 0,
    deduction80TTA: extractedData?.deduction80TTA ?? confirmedDeductions['80TTA'] ?? 0,
    section24b: extractedData?.section24b ?? confirmedDeductions['section24b'] ?? 0,
    basicSalary: extractedData?.basicSalary ?? incomeProfile.basicSalary ?? Math.round(grossSalary * 0.4),
  };
}

/**
 * Commits only the fields edited on ExtractionConfirm into the Zustand store,
 * leaving unrelated slices such as capital gains and hraReceived untouched.
 */
export function applyConfirmedValues(values: ExtractionConfirmValues): void {
  const { setIncomeProfile, updateDeduction } = useTaxStore.getState();

  setIncomeProfile({
    grossSalary: values.grossSalary,
    tdsDeducted: values.tdsDeducted,
    basicSalary: values.basicSalary,
    otherIncome: values.otherIncome,
    employerName: values.employerName || 'Not Declared',
    pfContribution: values.pfContribution,
  });

  updateDeduction('80C', values.deduction80C > 0 ? values.deduction80C : values.pfContribution);
  updateDeduction('80D', values.deduction80D);
  updateDeduction('HRA exemption', values.hraExemption);
  updateDeduction('80CCD(1B)', values.deduction80CCD1B);
  updateDeduction('80E', values.deduction80E);
  updateDeduction('80G', values.deduction80G);
  updateDeduction('80TTA', values.deduction80TTA);
  updateDeduction('section24b', values.section24b);
}
