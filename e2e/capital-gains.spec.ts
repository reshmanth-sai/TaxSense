import { test, expect } from '@playwright/test';
import { stubApi, getUnstubbedPaths, launchGuestSandbox, openSidebarItem } from './fixtures';

const ZERODHA_HEADER =
  'Symbol,ISIN,Quantity,Buy Date,Buy Price,Buy Value,Sell Date,Sell Price,Sell Value,Realised P&L,Period of Holding';

test('Zerodha CSV upload computes and displays STCG and LTCG', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);

  await openSidebarItem(page, 'Document Vault');
  await page.getByRole('button', { name: 'Zerodha', exact: true }).click();

  const csv = [
    ZERODHA_HEADER,
    'ALPHASYNT,INE000A01012,10,01-Oct-2025,2000,20000,10-Feb-2026,2500,25000,5000,132',
    'BETASYNT,INE000B01028,5,01-Jan-2024,3000,15000,10-Feb-2026,4200,21000,6000,771',
  ].join('\n');

  const fileInput = page
    .getByRole('button', { name: 'Browse for a CSV file', exact: true })
    .locator('..')
    .locator('input[type="file"]');

  await fileInput.setInputFiles({
    name: 'zerodha-tax-pnl.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf-8'),
  });

  const stcgCard = page.getByText(/^short-term \(stcg\)$/i).locator('..');
  const ltcgCard = page.getByText(/^long-term \(ltcg\)$/i).locator('..');
  await expect(stcgCard).toBeVisible();
  await expect(ltcgCard).toBeVisible();
  await expect(stcgCard).toContainText('₹5,000');
  await expect(ltcgCard).toContainText('₹6,000');
  await expect(page.getByText(/2 transactions parsed/)).toBeVisible();

  await page.getByRole('button', { name: /use these numbers/i }).click();
  await expect(stcgCard).toContainText('₹5,000');
  await expect(ltcgCard).toContainText('₹6,000');

  expect(getUnstubbedPaths(page)).toEqual([]);
});
