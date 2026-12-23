import { test, expect } from '@playwright/test';
import { accessibilityProblems, LIVE, stubApi, getUnstubbedPaths, launchGuestSandbox, openSidebarItem } from './fixtures';

const SYNTHETIC_FORM_16_TEXT = [
  'Assessment Year: 2026-27 (FY 2025-26)',
  'Name and address of the Employer: Synthetic Employer Pvt Ltd, Bengaluru',
  'Name and address of the Employee: Test Person',
  'PAN of the Employee: ABCDE1234F',
  'Gross Salary (Section 17(1)): Rs. 15,00,000',
  'Basic Salary: Rs. 6,00,000',
  'Employer / Employee PF Contribution: Rs. 72,000',
  'Deduction under Section 80C: Rs. 1,50,000',
  'Deduction under Section 80D: Rs. 25,000',
  'Total Tax Deducted at Source (TDS): Rs. 1,20,000',
].join('\n');

test('guest sandbox Form 16 paste -> confirm -> Optimize -> Generate PDF flow', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);

  await openSidebarItem(page, 'Document Vault');
  await page.getByRole('button', { name: /paste raw text/i }).click();
  await page
    .getByPlaceholder('Paste the raw text content of your Form 16 here...')
    .first()
    .fill(SYNTHETIC_FORM_16_TEXT);

  await page.getByRole('button', { name: 'Submit Payload', exact: true }).click();

  const consentRegion = page.getByRole('region', {
    name: 'Send this document to Google Gemini?',
  });
  await expect(consentRegion).toBeVisible();
  await expect(
    consentRegion.getByRole('heading', {
      name: 'Send this document to Google Gemini?',
      exact: true,
    }),
  ).toBeVisible();

  const extractRequestPromise = page.waitForRequest(
    (req) => new URL(req.url()).pathname === '/api/extract' && req.method() === 'POST',
  );
  await consentRegion.getByRole('button', { name: 'Send to Gemini', exact: true }).click();
  const extractRequest = await extractRequestPromise;

  expect(extractRequest.postDataJSON()).toMatchObject({ text: SYNTHETIC_FORM_16_TEXT });
  const csrfHeader = await extractRequest.headerValue('x-csrf-token');
  if (LIVE) {
    expect(csrfHeader).toBeTruthy();
  } else {
    expect(csrfHeader).toBe('csrf-e2e');
  }

  const viewExtractedBtn = page.getByRole('button', { name: /^view extracted data$/i });
  await viewExtractedBtn.waitFor({ state: 'visible', timeout: LIVE ? 45_000 : 15_000 });
  await viewExtractedBtn.click();

  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  const confirmBtn = confirmDialog.getByRole('button', {
    name: 'Confirm & Start Chat Copilot',
    exact: true,
  });
  await expect(confirmBtn).toBeVisible();
  expect(await accessibilityProblems(page)).toEqual([]);

  if (!LIVE) {
    await expect
      .poll(() =>
        confirmDialog
          .locator('input')
          .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
      )
      .toEqual(expect.arrayContaining(['Synthetic Employer Pvt Ltd', '1500000']));
  } else {
    await expect(confirmDialog.locator('input').first()).toBeVisible();
  }

  await confirmBtn.click();
  await expect(confirmDialog).toBeHidden();

  await openSidebarItem(page, 'Optimize');
  if (!LIVE) {
    await expect(page.getByText(/switch to new regime/i)).toBeVisible();
    await expect(page.getByText('₹15,00,000').filter({ visible: true }).first()).toBeVisible();
  }

  await openSidebarItem(page, 'Dashboard');
  await page.getByRole('button', { name: /generate pdf/i }).click();

  const pdfDialog = page.getByRole('dialog', { name: /tax computation statement/i });
  await expect(pdfDialog).toBeVisible();
  await expect(pdfDialog.getByRole('button', { name: /print \/ save pdf/i })).toBeVisible();
  await expect(pdfDialog.getByRole('button', { name: 'Copy Summary', exact: true })).toBeVisible();
  const closeBtn = pdfDialog.getByRole('button', { name: 'Close statement', exact: true });
  await expect(closeBtn).toBeVisible();
  expect(await accessibilityProblems(page)).toEqual([]);

  if (!LIVE) {
    // PDFComputationExporter renders PAN, Taxpayer Name, Gross Salary, and TDS
    // (it does not render incomeProfile.employerName).
    await expect(pdfDialog).toContainText('ABCDE1234F');
    await expect(pdfDialog).toContainText('₹15,00,000');
    await expect(pdfDialog).toContainText('₹1,20,000');
  }

  await closeBtn.click();
  await expect(pdfDialog).toBeHidden();

  expect(getUnstubbedPaths(page)).toEqual([]);
});
