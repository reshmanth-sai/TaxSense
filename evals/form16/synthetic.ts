import { jsPDF } from 'jspdf';
import type { Expected } from './score.js';

export interface SyntheticForm16Case {
  id: string;
  mimeType: 'application/pdf';
  base64Data: string;
  expected: Expected;
}

interface PdfTemplateSpec {
  id: string;
  employeeName: string;
  pan: string;
  employerName: string;
  assessmentYear: string;
  lines: ReadonlyArray<readonly [label: string, amount: string]>;
  expected: Expected;
}

function renderForm16PartBPdfBase64(spec: PdfTemplateSpec): string {
  const doc = new jsPDF();
  const margin = 15;
  let y = 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('FORM NO. 16 - PART B', margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Certificate under section 203 of the Income-tax Act, 1961 (Synthetic Test Fixture)', margin, y);
  y += 8;

  doc.line(margin, y, 195, y);
  y += 7;

  doc.setFontSize(10);
  doc.text(`Assessment Year: ${spec.assessmentYear}`, margin, y);
  y += 6;
  doc.text(`Name of Employer: ${spec.employerName}`, margin, y);
  y += 6;
  doc.text(`Name of Employee: ${spec.employeeName}`, margin, y);
  y += 6;
  doc.text(`PAN of Employee: ${spec.pan}`, margin, y);
  y += 8;

  doc.line(margin, y, 195, y);
  y += 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Details of Salary Paid, Deductions and Tax Deducted (Amount in INR)', margin, y);
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  for (const [label, amount] of spec.lines) {
    doc.text(`${label} ... ${amount}`, margin, y);
    y += 7;
  }

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer).toString('base64');
}

/**
 * Generates three synthetic Form 16 Part B PDF cases in memory for extraction evaluation.
 */
export function syntheticCases(): SyntheticForm16Case[] {
  const specs: PdfTemplateSpec[] = [
    {
      id: 'basic',
      employeeName: 'Test Employee One',
      pan: 'ABCDE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      lines: [
        ['1. Gross Salary (Section 17(1))', '12,50,000'],
        ['   Basic Salary', '5,00,000'],
        ['2. Deductions under Chapter VI-A - Section 80C', '1,50,000'],
        ['3. Total Tax Deducted at Source (TDS)', '98,000'],
      ],
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee One',
        pan: 'ABCDE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 1250000,
        basicSalary: 500000,
        hraExemption: null,
        ltaExemption: null,
        deduction80C: 150000,
        deduction80D: null,
        deduction80CCD1B: null,
        deduction80E: null,
        deduction80G: null,
        deduction80TTA: null,
        section24b: null,
        tdsDeducted: 98000,
      },
    },
    {
      id: 'full',
      employeeName: 'Test Employee Two',
      pan: 'ABCDE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      lines: [
        ['1. Gross Salary (Section 17(1))', '24,00,000'],
        ['2. House Rent Allowance (HRA) Exemption under Section 10(13A)', '1,20,000'],
        ['3. Interest on Borrowed Capital / Home Loan Interest under Section 24(b)', '2,00,000'],
        ['4. Deductions under Chapter VI-A - Section 80C', '1,50,000'],
        ['5. Provident Fund (PF) Contribution', '86,400'],
        ['6. Health Insurance Premium under Section 80D', '25,000'],
        ['7. Standalone NPS under Section 80CCD(1B)', '50,000'],
        ['8. Savings Bank Interest under Section 80TTA', '8,000'],
        ['9. Total Tax Deducted at Source (TDS)', '3,10,000'],
      ],
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee Two',
        pan: 'ABCDE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 2400000,
        hraExemption: 120000,
        ltaExemption: null,
        deduction80C: 150000,
        deduction80D: 25000,
        deduction80CCD1B: 50000,
        deduction80E: null,
        deduction80G: null,
        deduction80TTA: 8000,
        section24b: 200000,
        pfContribution: 86400,
        tdsDeducted: 310000,
      },
    },
    {
      id: 'minimal',
      employeeName: 'Test Employee Three',
      pan: 'ABCDE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      lines: [
        ['1. Gross Salary (Section 17(1))', '6,00,000'],
        ['2. Total Tax Deducted at Source (TDS)', '0'],
      ],
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee Three',
        pan: 'ABCDE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 600000,
        hraExemption: null,
        ltaExemption: null,
        deduction80C: null,
        deduction80D: null,
        deduction80CCD1B: null,
        deduction80E: null,
        deduction80G: null,
        deduction80TTA: null,
        section24b: null,
        tdsDeducted: 0,
      },
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    mimeType: 'application/pdf',
    base64Data: renderForm16PartBPdfBase64(spec),
    expected: spec.expected,
  }));
}
