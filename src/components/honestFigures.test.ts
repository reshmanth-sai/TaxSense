import { describe, expect, it } from 'vitest';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { useTaxStore } from '../store/useTaxStore';
import { DeductionCard } from './DeductionCard';
import { FilingReviewCard } from './FilingReviewCard';
import { GenerateReturnCard } from './GenerateReturnCard';

// Server rendering reads the store's initial state: an empty profile, so every real figure is 0.
const render = (component: React.ComponentType<any>) =>
  renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(component, { onContinue() {}, onBack() {} })),
  ).replace(/<[^>]+>/g, '|');

const SCREENS: Array<[string, React.ComponentType<any>]> = [
  ['DeductionCard', DeductionCard],
  ['FilingReviewCard', FilingReviewCard],
  ['GenerateReturnCard', GenerateReturnCard],
];

describe('screens show only real figures and claims', () => {
  it.each(SCREENS)('%s shows a zero saving as zero, not an invented one', (_name, component) => {
    const text = render(component);
    // The only non-zero amounts allowed on an empty profile are the standard deductions.
    const amounts = (text.match(/₹\s?[\d,]+/g) ?? []).map((a) => Number(a.replace(/[^\d]/g, '')));
    expect(amounts.filter((a) => ![0, 50000, 75000].includes(a))).toEqual([]);
  });

  it.each(SCREENS)('%s claims no check that never ran', (_name, component) => {
    expect(render(component)).not.toMatch(/verified|audited|matched|cross.?checked|no issues|\d{2}%|very high confidence/i);
  });

  // ₹7,00,000 pays no New Regime tax after the rebate, so employer NPS cannot save anything.
  it('DeductionCard shows no NPS saving when the rebate already clears the tax', () => {
    const initial = useTaxStore.getInitialState();
    const { incomeProfile, confirmedDeductions } = initial;
    Object.assign(initial, {
      incomeProfile: { ...incomeProfile, grossSalary: 700000 },
      confirmedDeductions: { ...confirmedDeductions, '80CCD(2)': 40000 },
    });
    try {
      expect(render(DeductionCard)).toContain('Save ₹0|');
    } finally {
      Object.assign(initial, { incomeProfile, confirmedDeductions });
    }
  });
});
