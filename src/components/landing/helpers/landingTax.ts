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

/**
 * Smallest total deduction (to the nearest ₹1,000 up) at which the Old Regime
 * is strictly cheaper than the New Regime, or null if no claim gets there.
 * Old Regime tax never rises as deductions grow, so a binary search is enough.
 */
export function regimeTippingPoint(salary: number): number | null {
  const oldWins = (thousands: number) => {
    const { oldTax, newTax } = landingRegimeTax(salary, { hra: thousands * 1000 });
    return oldTax < newTax;
  };

  let low = 0;
  let high = Math.floor(salary / 1000);
  if (!oldWins(high)) return null;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (oldWins(mid)) high = mid;
    else low = mid + 1;
  }
  return low * 1000;
}
