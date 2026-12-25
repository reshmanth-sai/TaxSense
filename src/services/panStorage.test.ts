import { expect, it } from 'vitest';
import { sanitizeWorkspacePayload } from '../../services/db/authRepository';

const income = (pan: string) => ({ grossSalary: 1, pan });

it('no full PAN reaches the database, wherever it was typed', () => {
  const saved: any = sanitizeWorkspacePayload({
    incomeProfile: income('ABCDE1234F'),
    chatHistory: [{ role: 'user', content: 'my PAN is\nABCDE1234F, lower abcde1234f' }],
    taxProfiles: [
      {
        id: 'self', name: 'A', relation: 'Self', pan: 'abcde 1234 f', incomeProfile: income('ABCDE-1234-F'),
        confirmedDeductions: { '80C': 0 }, uploadedFiles: [],
      },
    ],
  });
  expect(saved.incomeProfile.pan).toBe('AB*****34F');
  expect(saved.taxProfiles[0].pan).toBe('ab*****34f');
  expect(saved.taxProfiles[0].incomeProfile.pan).toBe('AB*****34F');
  expect(saved.chatHistory[0].content).toBe('my PAN is\nAB*****34F, lower ab*****34f');
  expect(JSON.stringify(saved)).not.toMatch(/[a-z]{5}[ -]?\d{4}[ -]?[a-z]/i);
});

it('saving a masked, empty or partly typed PAN again is safe', () => {
  const pan = (value: string) => (sanitizeWorkspacePayload({ incomeProfile: income(value) }) as any).incomeProfile.pan;
  expect(pan('AB*****34F')).toBe('AB*****34F');
  expect(pan('')).toBe('');
  expect(pan('ABCDE1234')).toBe('AB*****234');
  expect(pan('ABC')).toBe('*****');
});
