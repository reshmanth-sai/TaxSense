import { buildTaxData, calculateTax } from '../../../utils/taxCalculator';

/**
 * Computes Old and New regime tax payable for landing-page calculators
 * using the canonical tax engine (`buildTaxData` + `calculateTax`).
 */
export function landingRegimeTax(
  salary: number,
  deductions: {
    d80C?: number;
    d80D?: number;
    hra?: number;
    nps80CCD1B?: number;
  } = {}
): { oldTax: number; newTax: number } {
  const result = calculateTax(
    buildTaxData(
      { grossSalary: salary },
      {
        '80C': deductions.d80C ?? 0,
        '80D': deductions.d80D ?? 0,
        'HRA exemption': deductions.hra ?? 0,
        '80CCD(1B)': deductions.nps80CCD1B ?? 0,
      }
    )
  );

  return {
    oldTax: result.oldRegime.totalTaxPayable,
    newTax: result.newRegime.totalTaxPayable,
  };
}
