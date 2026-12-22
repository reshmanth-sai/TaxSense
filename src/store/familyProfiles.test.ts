import { expect, it } from 'vitest';
import { sanitizeWorkspacePayload } from '../../services/db/authRepository';
import { workspaceSnapshot } from '../services/CloudWorkspaceSync';
import { defaultChatHistory, useTaxStore } from './useTaxStore';

it('adding a family member keeps the current person\'s figures', () => {
  const store = useTaxStore.getState;
  const self = store().taxProfiles[0];
  const file = {
    id: 'f1', name: 'form16.pdf', size: '10 KB', employer: 'Synthetic Ltd', financialYear: 'FY 2025-26',
    uploadTime: 'now', status: 'Verified' as const, confidence: 90,
  };
  useTaxStore.setState({
    incomeProfile: { ...store().incomeProfile, grossSalary: 1_500_000 },
    confirmedDeductions: { ...store().confirmedDeductions, '80C': 150_000 },
    uploadedFiles: [file],
  });

  store().addTaxProfile({ ...self, id: 'parent', name: 'Parent', relation: 'Parent' });
  expect(store().activeProfileId).toBe('parent');
  expect(store().incomeProfile.grossSalary).toBe(self.incomeProfile.grossSalary);

  store().switchProfile(self.id);
  expect(store().incomeProfile.grossSalary).toBe(1_500_000);
  expect(store().confirmedDeductions['80C']).toBe(150_000);
  expect(store().uploadedFiles).toEqual([file]);
});

it('clicking the profile already open keeps its figures', () => {
  const store = useTaxStore.getState;
  store().setIncomeProfile({ grossSalary: 1_600_000 });
  store().switchProfile(store().activeProfileId);
  expect(store().incomeProfile.grossSalary).toBe(1_600_000);
});

it('each person keeps their own chat, and Form 16 text never follows a switch', () => {
  const store = useTaxStore.getState;
  const [first] = store().taxProfiles;
  store().switchProfile(first.id);
  const mine = { role: 'user' as const, content: 'my salary is 15 lakh' };
  useTaxStore.setState({ chatHistory: [mine], rawForm16Text: 'FIRST PERSON FORM 16' });

  store().switchProfile(first.id);
  expect(store().rawForm16Text).toBe('FIRST PERSON FORM 16');

  store().addTaxProfile({ ...first, id: 'aunt', name: 'Aunt', relation: 'Dependent', chatHistory: undefined });
  expect(store().chatHistory).toEqual(defaultChatHistory);
  expect(store().rawForm16Text).toBe('');

  // A reply that arrives after the switch belongs to the person who asked.
  store().addChatMessage({ role: 'assistant', content: 'late reply' }, first.id);
  expect(store().chatHistory).toEqual(defaultChatHistory);
  store().addChatMessage({ role: 'user', content: 'aunt question' }, 'aunt');

  store().setRawForm16Text('AUNT FORM 16');
  store().switchProfile(first.id);
  expect(store().rawForm16Text).toBe('');
  expect(store().chatHistory).toEqual([mine, { role: 'assistant', content: 'late reply' }]);

  store().switchProfile('aunt');
  expect(store().chatHistory.at(-1)?.content).toBe('aunt question');
});

it('saved profiles carry the other people\'s recent chat once, in a form the server accepts', () => {
  const store = useTaxStore.getState;
  const [first] = store().taxProfiles;
  const many = Array.from({ length: 90 }, (_, i) => ({ role: 'user' as const, content: `m${i}` }));
  store().switchProfile(first.id);
  useTaxStore.setState({ chatHistory: many });
  store().switchProfile('aunt');

  const saved: any = sanitizeWorkspacePayload(JSON.parse(JSON.stringify(workspaceSnapshot(store()))));
  const byId = (id: string) => saved.taxProfiles.find((p: any) => p.id === id);
  expect(byId(first.id).chatHistory).toEqual(many.slice(-30));
  expect(byId('aunt').chatHistory).toBeUndefined();
  expect(saved.chatHistory).toEqual(store().chatHistory);
});
