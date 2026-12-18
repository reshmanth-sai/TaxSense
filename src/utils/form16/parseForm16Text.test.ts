// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scoreExtraction } from '../../../evals/form16/score';
import { syntheticCases } from '../../../evals/form16/synthetic';
import { parseForm16Text } from './parseForm16Text';
import { extractPdfText } from './pdfText';

describe('parseForm16Text', () => {
  it('extracts every field from hand-written TRACES-style text with TABs', () => {
    const text = [
      'FORM NO. 16',
      'PART A',
      'Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source on salary',
      'Name and address of the Employer\tName and address of the Employee',
      'Acme Tech India Pvt Ltd, Bengaluru\tPriya Nair, Chennai',
      'PAN of the Deductor\tTAN of the Deductor\tPAN of the Employee',
      'AAACA1111C\tBLRA12345B\tABCPN9876K',
      'Assessment Year\t2026-27',
      'Total (Rs.)\t19,50,000.00\t2,45,000.00\t2,45,000.00',
      'PART B (Annexure)',
      '1. Gross Salary',
      '(a) Salary as per provisions contained in section 17(1)\t18,00,000.00',
      '(b) Value of perquisites under section 17(2) (as per Form No. 12BA, wherever applicable)\t1,50,000.00',
      '(c) Profits in lieu of salary under section 17(3) (as per Form No. 12BA, wherever applicable)\t0.00',
      '(d) Total\t19,50,000.00',
      '2. Less: Allowances to the extent exempt under section 10',
      '(a) Travel concession or assistance under section 10(5)\t45,000.40',
      '(e) House rent allowance under section 10(13A)\t1,20,000.60',
      '7. Add: Any other income reported by the employee under as per section 192 (2B)',
      '(a) Income (or admissible loss) from house property reported by employee offered for TDS\t-2,00,000.00',
      'Interest on housing loan under section 24(b)\t200000',
      '(b) Income under the head Other Sources offered for TDS\tRs. 15,000',
      '10. Deductions under Chapter VI-A',
      'Gross Amount\tDeductible Amount',
      '(a) Deduction in respect of life insurance premia, contributions to provident fund etc. under section 80C\t2,10,000.00\t1,50,000.00',
      '(d) Total amount deductible under section 80C, 80CCC and 80CCD(1)\t1,50,000.00',
      '(e) Deductions in respect of amount paid/deposited to notified pension scheme under section 80CCD (1B)\t50,000.00\t50,000.00',
      '(g) Deduction in respect of health insurance premia under section 80D\t₹25,000.00\t25000',
      '(h) Deduction in respect of interest on loan taken for higher education under section 80E\t32,500.50\t32,500.50',
      '(i) Deduction in respect of donations to certain funds etc. under section 80G\t20,000\t10,000',
      '(k) Deduction in respect of interest on deposits in savings account under section 80TTA\t12,000\t10,000',
      'Basic Salary\t9,00,000',
      'PF Contribution\t1,08,000',
    ].join('\n');

    expect(parseForm16Text(text)).toEqual({
      assessmentYear: '2026-27',
      employeeName: 'Priya Nair',
      pan: 'ABCPN9876K',
      employerName: 'Acme Tech India Pvt Ltd',
      grossSalary: 1950000,
      hraExemption: 120001,
      ltaExemption: 45000,
      otherIncome: 15000,
      deduction80C: 150000,
      deduction80D: 25000,
      deduction80CCD1B: 50000,
      deduction80E: 32501,
      deduction80G: 10000,
      deduction80TTA: 10000,
      section24b: 200000,
      basicSalary: null,
      tdsDeducted: 245000,
      pfContribution: null,
    });
  });

  it('handles Indian/plain formats, paise rounding, and negative amounts (minus and parentheses)', () => {
    const text = [
      'FORM NO. 16',
      '1. Gross Salary',
      '(d) Total\t2400000.49',
      '(b) Income under the head Other Sources offered for TDS\t(12,345.75)',
      'Interest on home loan\t-1,25,000.50',
      'Deduction under section 80C\t₹140000.49',
      'Deduction under section 80D\t(Rs. 10,000.25)',
    ].join('\n');

    const result = parseForm16Text(text);
    expect(result).not.toBeNull();
    expect(result?.grossSalary).toBe(2400000);
    expect(result?.otherIncome).toBe(-12346);
    expect(result?.section24b).toBe(-125001);
    expect(result?.deduction80C).toBe(140000);
    expect(result?.deduction80D).toBe(-10000);
  });

  it('ignores 80C/80CCC/80CCD(1) total row for 80C and maps 0.00 deductions to null while keeping tdsDeducted 0', () => {
    const text = [
      'FORM NO. 16',
      'Total (Rs.)\t6,00,000.00\t0.00\t0.00',
      '1. Gross Salary',
      '(d) Total\t6,00,000.00',
      '(a) Travel concession or assistance under section 10(5)\t0.00',
      '(e) House rent allowance under section 10(13A)\t0.00',
      '(b) Income under the head Other Sources offered for TDS\t0.00',
      '(d) Total amount deductible under section 80C, 80CCC and 80CCD(1)\t1,50,000.00',
      '(e) Deductions under section 80CCD (1B)\t0.00\t0.00',
      '(g) Deduction under section 80D\t0.00\t0.00',
      '(h) Deduction under section 80E\t0.00\t0.00',
      '(i) Deduction under section 80G\t0.00\t0.00',
      '(k) Deduction under section 80TTA\t0.00\t0.00',
    ].join('\n');

    const result = parseForm16Text(text);
    expect(result).not.toBeNull();
    expect(result?.grossSalary).toBe(600000);
    expect(result?.tdsDeducted).toBe(0);
    expect(result?.deduction80C).toBeNull();
    expect(result?.ltaExemption).toBeNull();
    expect(result?.hraExemption).toBeNull();
    expect(result?.otherIncome).toBeNull();
    expect(result?.deduction80CCD1B).toBeNull();
    expect(result?.deduction80D).toBeNull();
    expect(result?.deduction80E).toBeNull();
    expect(result?.deduction80G).toBeNull();
    expect(result?.deduction80TTA).toBeNull();
  });

  it('prefers (d) Total over 17(1), falls back to 17(1) and TDS line, and supports single-column labels', () => {
    const fallbackText = [
      'Certificate under section 203 of the Income-tax Act, 1961',
      'Name of Employer: Foo Corp, Mumbai',
      'Name of Employee',
      'Bar Baz, Pune',
      'Assessment Year',
      '2025-26',
      '1. Gross Salary',
      '(a) Salary as per provisions contained in section 17(1)\t11,00,000.00',
      '2. Less: Allowances to the extent exempt under section 10',
      '(e) Deductions under section 80CCD(1B)\t50,000',
      '(d) Total amount deductible under section 80C, 80CCC and 80CCD(1)\t1,50,000.00',
      'Tax Deducted at Source\t85,000',
    ].join('\n');

    const result = parseForm16Text(fallbackText);
    expect(result).not.toBeNull();
    expect(result?.employerName).toBe('Foo Corp');
    expect(result?.employeeName).toBe('Bar Baz');
    expect(result?.assessmentYear).toBe('2025-26');
    expect(result?.grossSalary).toBe(1100000);
    expect(result?.deduction80CCD1B).toBe(50000);
    expect(result?.tdsDeducted).toBe(85000);
  });

  it('skips non-individual PANs and returns null when no P-type PAN is present', () => {
    const text = [
      'Form No 16',
      'PAN of the Deductor\tAAACE1234X',
      'Firm PAN\tAABFF9999Z',
      '1. Gross Salary',
      '(d) Total\t8,00,000',
    ].join('\n');

    const result = parseForm16Text(text);
    expect(result).not.toBeNull();
    expect(result?.pan).toBeNull();
  });

  it('never parses section numbers, row labels, years, or house-property loss as wrong fields', () => {
    const text = [
      'form  no. 16',
      '1. Gross Salary',
      '(a) Salary as per provisions contained in section 17(1)\t9,00,000',
      '2. Less: Allowances to the extent exempt under section 10',
      '(e) House rent allowance under section 10(13A) for AY 2026-27',
      '7. Add: Any other income reported by the employee under as per section 192 (2B)',
      '(a) Income (or admissible loss) from house property reported by employee offered for TDS\t-2,00,000.00',
      '(b) Income under the head Other Sources offered for TDS (2026-27)',
      'Deduction under section 80D for 2026-27',
      'Interest on borrowed capital under section 24(b) for 2026-27',
    ].join('\n');

    const result = parseForm16Text(text);
    expect(result).not.toBeNull();
    expect(result?.grossSalary).toBe(900000);
    expect(result?.hraExemption).toBeNull();
    expect(result?.otherIncome).toBeNull();
    expect(result?.deduction80D).toBeNull();
    expect(result?.section24b).toBeNull();
  });

  it('returns null when Form 16 marker or gross salary is missing', () => {
    const withoutMarker = [
      '1. Gross Salary',
      '(d) Total\t12,50,000.00',
      'Total (Rs.)\t12,50,000.00\t98,000.00\t98,000.00',
    ].join('\n');
    expect(parseForm16Text(withoutMarker)).toBeNull();

    const withoutGross = [
      'FORM NO. 16',
      'PART A',
      'Total (Rs.)\t12,50,000.00\t98,000.00\t98,000.00',
    ].join('\n');
    expect(parseForm16Text(withoutGross)).toBeNull();
  });
});

describe('syntheticCases end-to-end PDF extraction and rules parsing', () => {
  it('extracts text from each synthetic PDF and achieves 100% score with parseForm16Text', async () => {
    const cases = syntheticCases();
    expect(cases).toHaveLength(3);

    for (const c of cases) {
      const pdfBytes = new Uint8Array(Buffer.from(c.base64Data, 'base64'));
      const { text, pages } = await extractPdfText(pdfBytes);

      expect(pages).toBe(1);
      expect(text).toContain('\t');

      const parsed = parseForm16Text(text);
      expect(parsed).not.toBeNull();

      const scores = scoreExtraction(c.expected, parsed!);
      expect(scores.length).toBeGreaterThan(0);
      for (const s of scores) {
        expect(
          s.ok,
          `${c.id}.${s.field}: expected=${String(s.expected)} actual=${String(s.actual)}`
        ).toBe(true);
      }
    }
  });

  it('throws on invalid non-PDF bytes', async () => {
    const invalidBytes = new TextEncoder().encode('not a pdf document');
    await expect(extractPdfText(invalidBytes)).rejects.toThrow();
  });
});
