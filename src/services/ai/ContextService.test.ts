import { describe, it, expect, beforeEach } from 'vitest';
import { ContextService } from './ContextService';
import {
  useTaxStore,
  defaultIncomeProfile,
  defaultConfirmedDeductions,
  CurrentStep,
} from '../../store/useTaxStore';
import { validateChatContext } from '../../../services/ai/promptBuilder';

describe('ContextService.getCurrentContext', () => {
  beforeEach(() => {
    useTaxStore.setState({
      incomeProfile: { ...defaultIncomeProfile },
      confirmedDeductions: { ...defaultConfirmedDeductions },
      currentStep: 'HOME',
      formType: 'ITR-1',
      uploadedFiles: [],
      rawForm16Text: '',
    });
  });

  it('truncates oversized rawForm16Text and employerName to satisfy validateChatContext', () => {
    const longForm16 = 'A'.repeat(1500) + 'B'.repeat(8500);
    const longEmployerName = 'E'.repeat(200) + 'F'.repeat(100);

    useTaxStore.setState({
      rawForm16Text: longForm16,
      incomeProfile: {
        ...defaultIncomeProfile,
        employerName: longEmployerName,
      },
    });

    const context = ContextService.getCurrentContext();
    const validation = validateChatContext(context);

    expect(validation.valid).toBe(true);
    expect(context.rawForm16Text).toBe(longForm16.slice(0, 1500));
    expect(context.employerName).toBe(longEmployerName.slice(0, 200));
  });

  it('passes a short Form 16 text through unchanged', () => {
    const shortForm16 = 'Form 16 Part A & B summary: Gross Salary 8,50,000, TDS 15,000.';

    useTaxStore.setState({
      rawForm16Text: shortForm16,
    });

    const context = ContextService.getCurrentContext();
    const validation = validateChatContext(context);

    expect(validation.valid).toBe(true);
    expect(context.rawForm16Text).toBe(shortForm16);
  });

  it('truncates oversized employeeName, pan, and currentStep to 200 characters', () => {
    const longEmployeeName = 'N'.repeat(200) + 'X'.repeat(50);
    const longPan = 'P'.repeat(200) + 'X'.repeat(50);
    const longStep = 'S'.repeat(200) + 'X'.repeat(50);

    useTaxStore.setState({
      currentStep: longStep as CurrentStep,
      incomeProfile: {
        ...defaultIncomeProfile,
        employeeName: longEmployeeName,
        pan: longPan,
      },
    });

    const context = ContextService.getCurrentContext();
    const validation = validateChatContext(context);

    expect(validation.valid).toBe(true);
    expect(context.employeeName).toBe(longEmployeeName.slice(0, 200));
    expect(context.pan).toBe(longPan.slice(0, 200));
    expect(context.currentStep).toBe(longStep.slice(0, 200));
  });
});
