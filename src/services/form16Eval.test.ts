// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateFileSignature } from '../../api/extract-pdf';
import { SCORED_FIELDS, scoreExtraction, summarise } from '../../evals/form16/score';
import { syntheticCases } from '../../evals/form16/synthetic';
import {
  DEFAULT_GEMINI_MODEL,
  generateContentWithRetryAndFallback,
} from '../../services/ai/googleClient';
import { extractForm16Fields, extractForm16Text } from '../../services/ai/form16Extraction';

vi.mock('../../services/ai/googleClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/ai/googleClient')>();
  return {
    ...actual,
    generateContentWithRetryAndFallback: vi.fn(),
  };
});

const mockedGenerateContent = vi.mocked(generateContentWithRetryAndFallback);

describe('scoreExtraction', () => {
  it('scores numbers within ±1 as ok and ±2 as a miss', () => {
    const scores = scoreExtraction(
      {
        grossSalary: 1250000,
        basicSalary: 500000,
        deduction80C: 150000,
        tdsDeducted: 98000,
        pfContribution: 86400,
      },
      {
        grossSalary: 1250000,
        basicSalary: 500001,
        deduction80C: 149999,
        tdsDeducted: 98002,
        pfContribution: 86398,
      }
    );

    expect(scores).toEqual([
      { field: 'grossSalary', expected: 1250000, actual: 1250000, ok: true },
      { field: 'deduction80C', expected: 150000, actual: 149999, ok: true },
      { field: 'basicSalary', expected: 500000, actual: 500001, ok: true },
      { field: 'tdsDeducted', expected: 98000, actual: 98002, ok: false },
      { field: 'pfContribution', expected: 86400, actual: 86398, ok: false },
    ]);
  });

  it('treats null expected as ok only for null or undefined, and misses on 0', () => {
    const scores = scoreExtraction(
      {
        hraExemption: null,
        ltaExemption: null,
        deduction80D: null,
      },
      {
        hraExemption: null,
        deduction80D: 0,
      }
    );

    expect(scores).toEqual([
      { field: 'hraExemption', expected: null, actual: null, ok: true },
      { field: 'ltaExemption', expected: null, actual: undefined, ok: true },
      { field: 'deduction80D', expected: null, actual: 0, ok: false },
    ]);
  });

  it('normalises strings by trimming, collapsing whitespace, and lowercasing', () => {
    const scores = scoreExtraction(
      {
        employeeName: 'Test Employee One',
        employerName: 'Example Employer Pvt Ltd',
        pan: 'ABCDE1234F',
      },
      {
        employeeName: '  test   employee   one  ',
        employerName: 'EXAMPLE\tEMPLOYER\nPVT LTD',
        pan: 'ABCDE9999F',
      }
    );

    expect(scores).toEqual([
      { field: 'employeeName', expected: 'Test Employee One', actual: '  test   employee   one  ', ok: true },
      { field: 'pan', expected: 'ABCDE1234F', actual: 'ABCDE9999F', ok: false },
      {
        field: 'employerName',
        expected: 'Example Employer Pvt Ltd',
        actual: 'EXAMPLE\tEMPLOYER\nPVT LTD',
        ok: true,
      },
    ]);
  });

  it('treats numeric strings in actual as numbers and rejects empty strings', () => {
    const scores = scoreExtraction(
      {
        deduction80C: 150000,
        tdsDeducted: 0,
      },
      {
        deduction80C: '150000',
        tdsDeducted: '',
      }
    );

    expect(scores).toEqual([
      { field: 'deduction80C', expected: 150000, actual: '150000', ok: true },
      { field: 'tdsDeducted', expected: 0, actual: '', ok: false },
    ]);
  });

  it('skips fields missing from expected even if present in actual', () => {
    const scores = scoreExtraction(
      { grossSalary: 600000 },
      { grossSalary: 600000, deduction80C: 150000, pan: 'ABCDE1234F' }
    );

    expect(scores).toEqual([
      { field: 'grossSalary', expected: 600000, actual: 600000, ok: true },
    ]);
  });
});

describe('summarise', () => {
  it('computes per-field and overall accuracy across cases', () => {
    const summary = summarise([
      {
        caseId: 'case-1',
        fields: [
          { field: 'grossSalary', expected: 1000, actual: 1000, ok: true },
          { field: 'deduction80C', expected: 150000, actual: 0, ok: false },
        ],
      },
      {
        caseId: 'case-2',
        fields: [
          { field: 'grossSalary', expected: 2000, actual: 2000, ok: true },
          { field: 'deduction80C', expected: 150000, actual: 150000, ok: true },
          { field: 'tdsDeducted', expected: 5000, actual: 4000, ok: false },
        ],
      },
    ]);

    expect(summary).toEqual({
      perField: {
        grossSalary: { correct: 2, scored: 2, accuracy: 1 },
        deduction80C: { correct: 1, scored: 2, accuracy: 0.5 },
        tdsDeducted: { correct: 0, scored: 1, accuracy: 0 },
      },
      overall: {
        correct: 3,
        scored: 5,
        accuracy: 0.6,
      },
    });
  });
});

describe('syntheticCases', () => {
  it('builds 3 unique PDF cases with valid %PDF headers and SCORED_FIELDS keys', () => {
    const cases = syntheticCases();
    expect(cases).toHaveLength(3);

    const ids = new Set(cases.map((c) => c.id));
    expect(ids.size).toBe(3);

    const allowedFields = new Set<string>(SCORED_FIELDS);
    for (const c of cases) {
      expect(c.mimeType).toBe('application/pdf');
      const bytes = Buffer.from(c.base64Data, 'base64');
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('%PDF');
      expect(validateFileSignature(c.base64Data, c.mimeType)).toBe(true);

      for (const key of Object.keys(c.expected)) {
        expect(allowedFields.has(key)).toBe(true);
      }
    }
  });
});

describe('extractForm16Fields & extractForm16Text', () => {
  beforeEach(() => {
    mockedGenerateContent.mockReset();
  });

  it('extractForm16Fields clamps negatives to 0, caps 80C at 150000, and wraps text in <document_content>', async () => {
    mockedGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        grossSalary: -500,
        basicSalary: -120,
        deduction80C: 900000,
        tdsDeducted: 10000,
      }),
    });

    const docText = 'Gross Salary 12,50,000\nSection 80C 9,00,000';
    const result = await extractForm16Fields({
      text: docText,
      requestId: 'req-1',
      correlationId: 'corr-1',
    });

    expect(result).toEqual({
      grossSalary: 0,
      basicSalary: 0,
      deduction80C: 150000,
      tdsDeducted: 10000,
    });

    expect(mockedGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockedGenerateContent.mock.calls[0][0];
    const docSectionMatch = /<document_content>([\s\S]*)<\/document_content>/.exec(
      String(callArg.contents)
    );
    expect(docSectionMatch).not.toBeNull();
    expect(docSectionMatch?.[1]).toContain(docText);
  });

  it('extractForm16Text passes inlineData with base64 and mimeType and returns reply text or empty string', async () => {
    mockedGenerateContent.mockResolvedValueOnce({ text: 'Extracted Form 16 Part B' });

    const text = await extractForm16Text({
      base64Data: 'JVBERi0xLjMK',
      mimeType: 'application/pdf',
      requestId: 'req-2',
      correlationId: 'corr-2',
    });

    expect(text).toBe('Extracted Form 16 Part B');
    expect(mockedGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: DEFAULT_GEMINI_MODEL,
        contents: expect.arrayContaining([
          {
            inlineData: {
              data: 'JVBERi0xLjMK',
              mimeType: 'application/pdf',
            },
          },
        ]),
        requestId: 'req-2',
        correlationId: 'corr-2',
      })
    );

    mockedGenerateContent.mockResolvedValueOnce({ text: undefined });
    const emptyText = await extractForm16Text({
      base64Data: 'JVBERi0xLjMK',
      mimeType: 'application/pdf',
    });
    expect(emptyText).toBe('');
  });
});
