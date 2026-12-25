import { test, expect, type Page } from '@playwright/test';
import { stubApi, launchGuestSandbox, openSidebarItem, LIVE } from './fixtures';

test.skip(LIVE, 'needs fixed extraction figures');

async function openDashboardWith(page: Page, data: Record<string, unknown>) {
  await stubApi(page, {
    '/api/extract': (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) }),
  });
  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Document Vault');
  await page.getByRole('button', { name: /paste raw text/i }).click();
  await page.getByPlaceholder('Paste the raw text content of your Form 16 here...').first().fill('Synthetic Form 16 text');
  await page.getByRole('button', { name: 'Submit Payload', exact: true }).click();
  await page.getByRole('button', { name: 'Send to Gemini', exact: true }).click();
  await page.getByRole('button', { name: /^view extracted data$/i }).click();
  await page.getByRole('button', { name: 'Confirm & Start Chat Copilot', exact: true }).click();
  await openSidebarItem(page, 'Dashboard');
}

const PERSON = { employerName: 'Synthetic Employer Pvt Ltd', employeeName: 'Test Person', pan: 'ABCDE1234F' };

test('a ₹4 lakh salary shows no saving and a refund of the TDS paid', async ({ page }) => {
  await openDashboardWith(page, { ...PERSON, grossSalary: 400000, tdsDeducted: 10000 });

  await expect(page.getByText('difference: both regimes give the same tax')).toBeVisible();
  await expect(page.getByText('SAME TAX IN BOTH REGIMES', { exact: true })).toBeVisible();
  await expect(page.getByText('Estimated Refund').locator('..')).toContainText('₹10,000');
  await expect(page.getByText(/\bverified\b/i).filter({ visible: true })).toHaveCount(0);
});

test('the headline refund is TDS minus tax, and 80D quick entry never invents an amount', async ({ page }) => {
  await openDashboardWith(page, { ...PERSON, grossSalary: 1500000, tdsDeducted: 120000 });

  // New Regime tax on ₹15,00,000 is ₹97,500.
  await expect(page.getByText('Estimated Refund').locator('..')).toContainText('₹22,500');

  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const apply = page.getByRole('button', { name: 'Apply 80D Deduction' });
  const amount = page.getByLabel('Health insurance premium paid');
  await expect(apply).toBeDisabled();
  await amount.fill('-5');
  await expect(apply).toBeDisabled();
  await amount.fill('0');
  await apply.click();
  await expect(page.getByText('Applied!')).toBeVisible();
  const saved = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
  expect(saved).not.toMatch(/80D\\*":\s*25000/);
});
