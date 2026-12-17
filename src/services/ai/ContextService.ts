import { useTaxStore } from '../../store/useTaxStore';
import { buildTaxData, calculateTax } from '../../utils/taxCalculator';

// Must match MAX_RAW_FORM16_LENGTH and MAX_TEXT_FIELD_LENGTH in services/ai/promptBuilder.ts.
const MAX_RAW_FORM16_LENGTH = 1500;
const MAX_TEXT_FIELD_LENGTH = 200;

export interface AIContextPayload {
  grossSalary: number;
  tdsDeducted: number;
  deductions: Record<string, number>;
  regime: 'NEW' | 'OLD';
  formType: 'ITR-1' | 'ITR-2';
  hasCapitalGains: boolean;
  uploadedFilesCount: number;
  currentStep: string;
  rawForm16Text?: string;
  employeeName?: string;
  employerName?: string;
  pan?: string;
  oldRegimeTax: number;
  newRegimeTax: number;
  recommendedRegime: 'OLD' | 'NEW';
  savings: number;
  otherIncome: number;
}

export class ContextService {
  /**
   * Captures the current snapshot of the user's financial profile
   * to build a highly contextual prompt for the AI.
   */
  static getCurrentContext(): AIContextPayload {
    const state = useTaxStore.getState();
    const income = state.incomeProfile;
    const deductions = state.confirmedDeductions;
    
    const hasCapitalGains = (income.stcg || 0) > 0 || (income.ltcg || 0) > 0;
    const formType = hasCapitalGains ? 'ITR-2' : state.formType || 'ITR-1';

    // Construct full TaxData snapshot for taxEngine run
    const taxData = buildTaxData(income, deductions);

    const calculation = calculateTax(taxData);

    return {
      grossSalary: income.grossSalary || 0,
      tdsDeducted: income.tdsDeducted || 0,
      otherIncome: income.otherIncome || 0,
      deductions: {
        '80C': deductions['80C'] || 0,
        '80D': deductions['80D'] || 0,
        'HRA': deductions['HRA exemption'] || deductions.hraExemption || 0,
        '80CCD(1B)': deductions['80CCD(1B)'] || 0,
        '80CCD(2)': deductions['80CCD(2)'] || 0,
        'Section 24b': deductions.section24b || 0,
      },
      regime: calculation.recommendedRegime,
      formType,
      hasCapitalGains,
      uploadedFilesCount: state.uploadedFiles?.length || 0,
      currentStep: (state.currentStep || '').slice(0, MAX_TEXT_FIELD_LENGTH),
      rawForm16Text: (state.rawForm16Text || '').slice(0, MAX_RAW_FORM16_LENGTH),
      employeeName: (income.employeeName || '').slice(0, MAX_TEXT_FIELD_LENGTH),
      employerName: (income.employerName || '').slice(0, MAX_TEXT_FIELD_LENGTH),
      pan: (income.pan || '').slice(0, MAX_TEXT_FIELD_LENGTH),
      oldRegimeTax: calculation.oldRegime.totalTaxPayable,
      newRegimeTax: calculation.newRegime.totalTaxPayable,
      recommendedRegime: calculation.recommendedRegime,
      savings: calculation.savings
    };
  }
}
