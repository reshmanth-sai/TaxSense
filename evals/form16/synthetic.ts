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
  grossSalary: number;
  hraExemption: number;
  ltaExemption: number;
  housePropertyIncome: number;
  otherIncome: number;
  gross80C: number;
  deductible80C: number;
  deduction80CCD1B: number;
  deduction80D: number;
  deduction80E: number;
  deduction80TTA: number;
  tdsDeducted: number;
  expected: Expected;
}

function formatInr(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const [intPart = '0', decPart = '00'] = Math.abs(amount).toFixed(2).split('.');
  if (intPart.length <= 3) return `${sign}${intPart}.${decPart}`;
  const lastThree = intPart.slice(-3);
  const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}${rest},${lastThree}.${decPart}`;
}

function renderTracesForm16PdfBase64(spec: PdfTemplateSpec): string {
  const doc = new jsPDF();
  const left = 15;
  const grossColX = 160;
  const amountColX = 190;
  let y = 12;

  // Part A header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('FORM NO. 16', 105, y, { align: 'center' });
  y += 5;

  doc.setFontSize(10);
  doc.text('PART A', 105, y, { align: 'center' });
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(
    'Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source on salary',
    105,
    y,
    { align: 'center' }
  );
  y += 4;
  doc.line(left, y, 195, y);
  y += 5;

  // Employer & Employee two-column block
  doc.setFont('helvetica', 'bold');
  doc.text('Name and address of the Employer', left, y);
  doc.text('Name and address of the Employee', 105, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.text(`${spec.employerName}, Mumbai`, left, y);
  doc.text(`${spec.employeeName}, Pune`, 105, y);
  y += 6;

  // Deductor & Employee PAN/TAN
  doc.setFont('helvetica', 'bold');
  doc.text('PAN of the Deductor', left, y);
  doc.text('TAN of the Deductor', 75, y);
  doc.text('PAN of the Employee', 135, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.text('AAACE1234X', left, y);
  doc.text('MUME12345A', 75, y);
  doc.text(spec.pan, 135, y);
  y += 6;

  // Assessment Year
  doc.setFont('helvetica', 'bold');
  doc.text('Assessment Year', left, y);
  doc.setFont('helvetica', 'normal');
  doc.text(spec.assessmentYear, 75, y);
  y += 6;

  // Part A quarterly summary
  doc.setFont('helvetica', 'bold');
  doc.text(
    'Summary of amount paid/credited and tax deducted at source thereon in respect of the employee',
    left,
    y
  );
  y += 5;

  doc.setFontSize(7.5);
  doc.text('Quarter(s)', left, y);
  doc.text('Amount paid/credited', 125, y, { align: 'right' });
  doc.text('Tax deducted', 158, y, { align: 'right' });
  doc.text('Tax deposited', amountColX, y, { align: 'right' });
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  const qSalary = formatInr(spec.grossSalary / 4);
  const qTds = formatInr(spec.tdsDeducted / 4);
  for (const quarter of ['Q1', 'Q2', 'Q3', 'Q4']) {
    doc.text(quarter, left, y);
    doc.text(qSalary, 125, y, { align: 'right' });
    doc.text(qTds, 158, y, { align: 'right' });
    doc.text(qTds, amountColX, y, { align: 'right' });
    y += 4.5;
  }

  doc.setFont('helvetica', 'bold');
  doc.text('Total (Rs.)', left, y);
  doc.text(formatInr(spec.grossSalary), 125, y, { align: 'right' });
  doc.text(formatInr(spec.tdsDeducted), 158, y, { align: 'right' });
  doc.text(formatInr(spec.tdsDeducted), amountColX, y, { align: 'right' });
  y += 5;

  doc.line(left, y, 195, y);
  y += 6;

  // Part B Annexure
  doc.setFontSize(10);
  doc.text('PART B (Annexure)', 105, y, { align: 'center' });
  y += 5;

  doc.setFontSize(8);
  doc.text('Details of Salary Paid and any other income and tax deducted', left, y);
  y += 5.5;

  // 7pt keeps long official TRACES descriptions separated from x=160/190mm columns on one line.
  doc.setFontSize(7);
  const rowStep = 5.2;

  const drawSingleColRow = (label: string, amount?: number, bold = false): void => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, left, y);
    if (amount !== undefined) {
      doc.text(formatInr(amount), amountColX, y, { align: 'right' });
    }
    y += rowStep;
  };

  const drawChapter6ARow = (
    label: string,
    grossAmount: number,
    deductibleAmount: number
  ): void => {
    doc.setFont('helvetica', 'normal');
    doc.text(label, left, y);
    doc.text(formatInr(grossAmount), grossColX, y, { align: 'right' });
    doc.text(formatInr(deductibleAmount), amountColX, y, { align: 'right' });
    y += rowStep;
  };

  drawSingleColRow('1. Gross Salary', undefined, true);
  drawSingleColRow(
    '(a) Salary as per provisions contained in section 17(1)',
    spec.grossSalary
  );
  drawSingleColRow(
    '(b) Value of perquisites under section 17(2) (as per Form No. 12BA, wherever applicable)',
    0
  );
  drawSingleColRow(
    '(c) Profits in lieu of salary under section 17(3) (as per Form No. 12BA, wherever applicable)',
    0
  );
  drawSingleColRow('(d) Total', spec.grossSalary, true);

  drawSingleColRow('2. Less: Allowances to the extent exempt under section 10', undefined, true);
  drawSingleColRow(
    '(a) Travel concession or assistance under section 10(5)',
    spec.ltaExemption
  );
  drawSingleColRow(
    '(e) House rent allowance under section 10(13A)',
    spec.hraExemption
  );

  drawSingleColRow('4. Less: Deductions under section 16', undefined, true);
  drawSingleColRow('(a) Standard deduction under section 16(ia)', 75000);

  drawSingleColRow(
    '7. Add: Any other income reported by the employee under as per section 192 (2B)',
    undefined,
    true
  );
  drawSingleColRow(
    '(a) Income (or admissible loss) from house property reported by employee offered for TDS',
    spec.housePropertyIncome
  );
  drawSingleColRow(
    '(b) Income under the head Other Sources offered for TDS',
    spec.otherIncome
  );

  drawSingleColRow('10. Deductions under Chapter VI-A', undefined, true);
  doc.setFont('helvetica', 'bold');
  doc.text('Gross Amount', grossColX, y, { align: 'right' });
  doc.text('Deductible Amount', amountColX, y, { align: 'right' });
  y += rowStep;

  drawChapter6ARow(
    '(a) Deduction in respect of life insurance premia, contributions to provident fund etc. under section 80C',
    spec.gross80C,
    spec.deductible80C
  );
  drawChapter6ARow(
    '(e) Deductions in respect of amount paid/deposited to notified pension scheme under section 80CCD (1B)',
    spec.deduction80CCD1B,
    spec.deduction80CCD1B
  );
  drawChapter6ARow(
    '(g) Deduction in respect of health insurance premia under section 80D',
    spec.deduction80D,
    spec.deduction80D
  );
  drawChapter6ARow(
    '(h) Deduction in respect of interest on loan taken for higher education under section 80E',
    spec.deduction80E,
    spec.deduction80E
  );
  drawChapter6ARow(
    '(k) Deduction in respect of interest on deposits in savings account under section 80TTA',
    spec.deduction80TTA,
    spec.deduction80TTA
  );

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer).toString('base64');
}

/**
 * Generates three synthetic TRACES-style Form 16 (Part A + Part B) PDF cases in memory for extraction evaluation.
 */
export function syntheticCases(): SyntheticForm16Case[] {
  const specs: PdfTemplateSpec[] = [
    {
      id: 'basic',
      employeeName: 'Test Employee One',
      pan: 'ABCPE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      grossSalary: 1250000,
      hraExemption: 0,
      ltaExemption: 0,
      housePropertyIncome: 0,
      otherIncome: 0,
      gross80C: 180000,
      deductible80C: 150000,
      deduction80CCD1B: 0,
      deduction80D: 0,
      deduction80E: 0,
      deduction80TTA: 0,
      tdsDeducted: 98000,
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee One',
        pan: 'ABCPE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 1250000,
        hraExemption: null,
        ltaExemption: null,
        otherIncome: null,
        deduction80C: 150000,
        deduction80D: null,
        deduction80CCD1B: null,
        deduction80E: null,
        deduction80G: null,
        deduction80TTA: null,
        section24b: null,
        basicSalary: null,
        tdsDeducted: 98000,
        pfContribution: null,
      },
    },
    {
      id: 'full',
      employeeName: 'Test Employee Two',
      pan: 'ABCPE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      grossSalary: 2400000,
      hraExemption: 120000,
      ltaExemption: 0,
      housePropertyIncome: -200000,
      otherIncome: 0,
      gross80C: 210000,
      deductible80C: 150000,
      deduction80CCD1B: 50000,
      deduction80D: 25000,
      deduction80E: 0,
      deduction80TTA: 8000,
      tdsDeducted: 310000,
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee Two',
        pan: 'ABCPE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 2400000,
        hraExemption: 120000,
        ltaExemption: null,
        otherIncome: null,
        deduction80C: 150000,
        deduction80D: 25000,
        deduction80CCD1B: 50000,
        deduction80E: null,
        deduction80G: null,
        deduction80TTA: 8000,
        basicSalary: null,
        tdsDeducted: 310000,
        pfContribution: null,
      },
    },
    {
      id: 'minimal',
      employeeName: 'Test Employee Three',
      pan: 'ABCPE1234F',
      employerName: 'Example Employer Pvt Ltd',
      assessmentYear: '2026-27',
      grossSalary: 600000,
      hraExemption: 0,
      ltaExemption: 0,
      housePropertyIncome: 0,
      otherIncome: 0,
      gross80C: 0,
      deductible80C: 0,
      deduction80CCD1B: 0,
      deduction80D: 0,
      deduction80E: 0,
      deduction80TTA: 0,
      tdsDeducted: 0,
      expected: {
        assessmentYear: '2026-27',
        employeeName: 'Test Employee Three',
        pan: 'ABCPE1234F',
        employerName: 'Example Employer Pvt Ltd',
        grossSalary: 600000,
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
        tdsDeducted: 0,
        pfContribution: null,
      },
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    mimeType: 'application/pdf',
    base64Data: renderTracesForm16PdfBase64(spec),
    expected: spec.expected,
  }));
}
