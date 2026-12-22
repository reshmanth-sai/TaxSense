import { expect, it } from 'vitest';
import { useTaxStore } from './useTaxStore';

it('adding a family member keeps the current person\'s figures', () => {
  const store = useTaxStore.getState;
  const self = store().taxProfiles[0];
  const file = { id: 'f1', name: 'form16.pdf' } as any;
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
