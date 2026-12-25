import { expect, test } from '@playwright/test';
import { LIVE, stubApi } from './fixtures';

test.skip(LIVE, 'needs the test build, whose error reports go to an address that does not exist');

test('a crash shows plain words, keeps the figures on reload, and reports no personal data', async ({ page }) => {
  const reports: string[] = [];
  await stubApi(page);
  await page.route('**/*.sentry.invalid/**', async (route) => {
    reports.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/');
  await page.evaluate(() => {
    sessionStorage.setItem('crash-test', 'kept');
    setTimeout(() => {
      throw new TypeError("Cannot create property 'x' on string 'Asha Rao ABCDE1234F 1234567'");
    }, 3000);
  });
  await expect.poll(() => reports.length, { timeout: 10_000 }).toBe(1);
  expect(reports[0]).toContain('TypeError');
  expect(reports[0]).toContain('"infer_ip":"never"');
  expect(reports[0]).not.toMatch(/Asha|ABCDE|1234567|breadcrumbs|"user"|"request"/);

  // A page file that no longer exists: what happens to an open tab after a release.
  await page.route('**/assets/LegalPage-*.js', (route) => route.abort());
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText(/TypeError|dynamically|assets/);
  await expect.poll(() => reports.length).toBe(2);

  await page.unroute('**/assets/LegalPage-*.js');
  await page.getByRole('button', { name: 'Reload the page' }).click();
  await expect(page.getByRole('heading', { name: 'What we do with your data' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('crash-test'))).toBe('kept');
});
