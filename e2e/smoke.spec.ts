import { test, expect } from '@playwright/test';

test('the landing page loads on the production build', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Compare My Tax Regime' }).first()).toBeVisible();
});
