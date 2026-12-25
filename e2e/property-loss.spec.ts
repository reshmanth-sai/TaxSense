import { test, expect } from '@playwright/test';
import { stubApi, getUnstubbedPaths, launchGuestSandbox, openSidebarItem } from './fixtures';

test('a house-property loss left over is shown with the regime comparison', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Tax Return');
  await page.getByRole('button', { name: 'Deductions', exact: true }).click();
  await page.getByRole('button', { name: 'Need changes? Edit Deductions' }).click();
  await page.getByRole('button', { name: 'Home Loan & Rent (Section 24b)' }).click();
  await page.getByLabel(/^Rent received in the year/).fill('100000');
  await page.getByLabel(/^House-property loss from earlier years/).fill('90000');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/loss.png` });

  await openSidebarItem(page, 'Optimize');
  await page.getByRole('button', { name: 'View Detailed Breakdown' }).click();
  await page.getByRole('button', { name: 'Calculation', exact: true }).click();
  // Rent of ₹1,00,000 less 30% uses ₹70,000 of the earlier loss.
  await expect(page.getByText(/House-property loss left to carry forward: ₹20,000/)).toBeVisible();

  expect(getUnstubbedPaths(page)).toEqual([]);
});
