import { test, expect } from '@playwright/test';
import { stubApi, getUnstubbedPaths, launchGuestSandbox, openSidebarItem } from './fixtures';

test('age, rent and home-loan interest reach the regime comparison', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Tax Return');
  await page.getByRole('button', { name: 'Deductions', exact: true }).click();
  await page.getByRole('button', { name: 'Need changes? Edit Deductions' }).click();

  await page.getByRole('button', { name: 'Home Loan & Rent (Section 24b)' }).click();
  await page.getByLabel(/^Rent received in the year/).fill('300000');
  await page.getByLabel(/^Loan interest, property you rent out/).fill('500000');
  await expect(page.getByLabel(/^Rent received in the year/)).toHaveValue('3,00,000');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rent.png` });

  await page.getByRole('button', { name: 'Age, Employer & Past Losses' }).click();
  await expect(page.getByLabel(/80TTB/)).toHaveCount(0);
  await page.getByLabel(/^Age on 31 March 2026/).selectOption('60to79');
  await expect(page.getByLabel(/80TTB/)).toBeVisible();
  await page.getByLabel(/^Long-term capital loss from earlier years/).fill('40000');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/about.png` });

  await openSidebarItem(page, 'Optimize');
  await page.getByRole('button', { name: 'View Detailed Breakdown' }).click();
  await page.getByRole('button', { name: 'Calculation', exact: true }).click();
  // The unused loss from earlier years is shown as carried forward.
  await expect(page.getByText(/₹40,000 long-term/)).toBeVisible();
  // Rent of ₹3,00,000 less 30%, with no salary entered.
  await expect(page.getByRole('row', { name: /Salary, Rent & Other Income/ })).toContainText('₹2,10,000');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/compare.png`, fullPage: true });

  expect(getUnstubbedPaths(page)).toEqual([]);
});
