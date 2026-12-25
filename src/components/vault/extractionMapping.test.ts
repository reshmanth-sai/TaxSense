import { describe, it, expect } from 'vitest';
import { mapExtractionToStore } from './extractionMapping';

describe('mapExtractionToStore', () => {
  it('maps 80E, 80G, and caps 80TTA at 10,000 alongside existing fields', () => {
    const result = mapExtractionToStore({
      grossSalary: 1200000,
      otherIncome: 15000,
      tdsDeducted: 95000,
      pfContribution: 48000,
      basicSalary: 480000,
      employerName: 'Acme Corp',
      employeeName: 'Mohit Kumar',
      pan: 'ABCDE1234F',
      deduction80C: 120000,
      deduction80D: 25000,
      hraExemption: 60000,
      deduction80CCD1B: 30000,
      section24b: 150000,
      deduction80E: 50000,
      deduction80G: 10000,
      deduction80TTA: 12000,
      ltaExemption: 25000,
    });

    expect(result.income).toEqual({
      grossSalary: 1200000,
      otherIncome: 15000,
      tdsDeducted: 95000,
      pfContribution: 48000,
      basicSalary: 480000,
      employerName: 'Acme Corp',
      employeeName: 'Mohit Kumar',
      pan: 'ABCDE1234F',
    });

    expect(result.deductions).toEqual({
      '80C': 120000,
      '80D': 25000,
      'HRA exemption': 60000,
      '80CCD(1B)': 30000,
      section24b: 150000,
      '80E': 50000,
      '80G': 10000,
      '80TTA': 10000,
    });

    expect('ltaExemption' in result.income).toBe(false);
    expect('ltaExemption' in result.deductions).toBe(false);
  });

  it('does not invent caps for 80E or 80G and preserves 80TTA below 10,000', () => {
    const result = mapExtractionToStore({
      grossSalary: 2000000,
      deduction80E: 250000,
      deduction80G: 150000,
      deduction80TTA: 8000,
    });

    expect(result.deductions['80E']).toBe(250000);
    expect(result.deductions['80G']).toBe(150000);
    expect(result.deductions['80TTA']).toBe(8000);
  });

  it('applies existing statutory deduction caps', () => {
    const result = mapExtractionToStore({
      grossSalary: 1500000,
      deduction80C: 200000,
      deduction80D: 120000,
      deduction80CCD1B: 90000,
      section24b: 350000,
      hraExemption: 300000,
    });

    expect(result.deductions['80C']).toBe(150000);
    expect(result.deductions['80D']).toBe(100000);
    expect(result.deductions['80CCD(1B)']).toBe(50000);
    expect(result.deductions['section24b']).toBe(200000);
    expect(result.deductions['HRA exemption']).toBe(300000);
  });

  it('throws on missing or invalid grossSalary', () => {
    const expectedError = 'Ingestion failed: Missing or invalid value for Gross Salary (Section 17(1)).';

    expect(() => mapExtractionToStore({})).toThrow(expectedError);
    expect(() => mapExtractionToStore({ grossSalary: null })).toThrow(expectedError);
    expect(() => mapExtractionToStore({ grossSalary: 0 })).toThrow(expectedError);
    expect(() => mapExtractionToStore({ grossSalary: -50000 })).toThrow(expectedError);
    expect(() => mapExtractionToStore({ grossSalary: Number.NaN })).toThrow(expectedError);
    expect(() => mapExtractionToStore({ grossSalary: 'invalid' })).toThrow(expectedError);
    expect(() => mapExtractionToStore(undefined)).toThrow(expectedError);
  });

  it('repairs negative, NaN, and missing numeric fields to 0 and defaults missing strings', () => {
    const result = mapExtractionToStore({
      grossSalary: 900000,
      otherIncome: -500,
      tdsDeducted: Number.NaN,
      pfContribution: -100,
      basicSalary: null,
      deduction80C: -2000,
      deduction80D: Number.NaN,
      hraExemption: -1,
      deduction80CCD1B: Number.NaN,
      section24b: -5000,
      deduction80E: -100,
      deduction80G: Number.NaN,
      deduction80TTA: -50,
      employeeName: null,
      employerName: undefined,
      pan: '',
    });

    expect(result.income).toEqual({
      grossSalary: 900000,
      otherIncome: 0,
      tdsDeducted: 0,
      pfContribution: 0,
      basicSalary: 0,
      employerName: '',
      employeeName: '',
      pan: '',
    });

    expect(result.deductions).toEqual({
      '80C': 0,
      '80D': 0,
      'HRA exemption': 0,
      '80CCD(1B)': 0,
      section24b: 0,
      '80E': 0,
      '80G': 0,
      '80TTA': 0,
    });
  });

  it('omits 80E, 80G, and 80TTA when extraction provides no value for them', () => {
    const omittedResult = mapExtractionToStore({
      grossSalary: 1200000,
      deduction80C: 100000,
    });

    expect('80E' in omittedResult.deductions).toBe(false);
    expect('80G' in omittedResult.deductions).toBe(false);
    expect('80TTA' in omittedResult.deductions).toBe(false);
    expect(omittedResult.deductions).toEqual({
      '80C': 100000,
      '80D': 0,
      'HRA exemption': 0,
      '80CCD(1B)': 0,
      section24b: 0,
    });

    const blankResult = mapExtractionToStore({
      grossSalary: 1200000,
      deduction80E: undefined,
      deduction80G: null,
      deduction80TTA: '',
    });

    expect('80E' in blankResult.deductions).toBe(false);
    expect('80G' in blankResult.deductions).toBe(false);
    expect('80TTA' in blankResult.deductions).toBe(false);
  });
});
