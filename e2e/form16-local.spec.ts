import { test, expect } from '@playwright/test';
import { jsPDF } from 'jspdf';
import { syntheticCases } from '../evals/form16/synthetic';
import { LIVE, stubApi, launchGuestSandbox, openSidebarItem } from './fixtures';

test.skip(LIVE, 'Local Form 16 device-parsing tests run against the stubbed API only');

test('digital Form 16 PDF is read on the device with zero extract API calls', async ({ page }) => {
  const fullCase = syntheticCases().find((c) => c.id === 'full');
  if (!fullCase) {
    throw new Error('Missing "full" synthetic Form 16 case');
  }

  const extractRequests: string[] = [];
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.startsWith('/api/extract')) {
      extractRequests.push(`${req.method()} ${pathname}`);
    }
  });

  await stubApi(page);
  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Document Vault');

  await page.locator('#vault-file-input').setInputFiles({
    name: 'form16-full.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(fullCase.base64Data, 'base64'),
  });

  const viewExtractedBtn = page.getByRole('button', { name: /^view extracted data$/i });
  await viewExtractedBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await viewExtractedBtn.click();

  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();

  await expect
    .poll(() =>
      confirmDialog
        .locator('input')
        .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    )
    .toEqual(expect.arrayContaining(['2400000']));

  // Each figure that was read is shown beside its box. This PDF has no provident fund figure.
  const readings = confirmDialog.getByTestId('form16-reading');
  await expect(readings).toHaveCount(5);
  await expect(readings.nth(1)).toHaveText('₹24,00,000');
  await expect(readings.filter({ hasText: 'Not detected' })).toHaveCount(1);
  await expect(readings.nth(3)).toHaveText('Not detected');
  await expect(confirmDialog.getByText(/action required/i)).toHaveCount(0);

  // Reopening keeps the user's correction and still shows what the document said.
  await confirmDialog.getByLabel('Gross salary', { exact: true }).fill('2500000');
  await confirmDialog.getByRole('button', { name: 'Confirm & Start Chat Copilot', exact: true }).click();
  await openSidebarItem(page, 'Document Vault');
  await viewExtractedBtn.click();
  await expect(confirmDialog.getByLabel('Gross salary', { exact: true })).toHaveValue('2500000');
  await expect(readings.nth(1)).toHaveText('₹24,00,000');

  expect(extractRequests).toEqual([]);
});

test('photo upload asks for Gemini consent and Cancel sends nothing', async ({ page }) => {
  const extractRequests: string[] = [];
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.startsWith('/api/extract')) {
      extractRequests.push(`${req.method()} ${pathname}`);
    }
  });

  await stubApi(page);
  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Document Vault');

  await page.locator('#vault-file-input').setInputFiles({
    name: 'form16-photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    ),
  });

  const consentHeading = page.getByRole('heading', {
    name: 'Send this document to Google Gemini?',
    exact: true,
  });
  await expect(consentHeading).toBeVisible();

  const sendToGeminiBtn = page.getByRole('button', { name: 'Send to Gemini', exact: true });
  await expect(sendToGeminiBtn).toBeFocused();

  const consentPanel = page.getByRole('region', {
    name: 'Send this document to Google Gemini?',
  });
  await consentPanel.getByRole('button', { name: 'Cancel', exact: true }).click();

  await expect(consentPanel).toBeHidden();
  await expect(consentHeading).toBeHidden();
  expect(extractRequests).toEqual([]);
});

test('unrecognised PDF falls back to consent and sends to Gemini only after confirmation', async ({
  page,
}) => {
  let extractPdfPosts = 0;
  await stubApi(page, {
    '/api/extract-pdf': async (route) => {
      if (route.request().method().toUpperCase() === 'POST') {
        extractPdfPosts += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ text: 'Gross Salary 15,00,000' }),
      });
    },
  });

  await launchGuestSandbox(page);
  await openSidebarItem(page, 'Document Vault');

  const doc = new jsPDF();
  doc.text('Hello', 10, 10);
  const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

  await page.locator('#vault-file-input').setInputFiles({
    name: 'not-form16.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuffer,
  });

  await expect(
    page.getByText(
      /This PDF couldn't be read on your device \(it may be a scan, protected, or damaged\)\.|This doesn't look like a standard TRACES Form 16, so it couldn't be read on your device\./,
    ),
  ).toBeVisible();

  const extractPdfRequestPromise = page.waitForRequest(
    (req) => new URL(req.url()).pathname === '/api/extract-pdf' && req.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Send to Gemini', exact: true }).click();
  await extractPdfRequestPromise;
  await expect.poll(() => extractPdfPosts).toBe(1);

  await expect(page.getByRole('button', { name: /^view extracted data$/i })).toBeVisible({
    timeout: 15_000,
  });
});
