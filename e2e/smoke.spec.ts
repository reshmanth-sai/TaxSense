import { test, expect } from '@playwright/test';

test('the landing page loads on the production build', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Upload Form 16' }).first()).toBeVisible();
});
