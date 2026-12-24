import { test, expect } from '@playwright/test';
import { onPhone } from './fixtures';

// Sections above the target load and grow while the page scrolls past them, so a
// jump from the top used to stop about 2,000px short of Security and FAQ.
for (const { label, id, inResources } of [
  { label: 'Security & Privacy', id: 'security', inResources: false },
  { label: 'FAQs & Compliance', id: 'faq', inResources: true },
]) {
  test(`the ${label} link lands on its section from the top of the page`, async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('banner');
    if (onPhone(page)) await nav.getByRole('button', { name: 'Open menu' }).click();
    else if (inResources) await nav.getByRole('button', { name: 'Resources' }).click();
    // The phone menu opens below the header, not inside it.
    await (onPhone(page) ? page : nav).getByRole('button', { name: label }).first().click();

    // 112px is the section's scroll-mt-28, which clears the fixed bars.
    await expect
      .poll(() => page.locator(`#${id}`).evaluate((el) => Math.abs(el.getBoundingClientRect().top - 112)), { timeout: 10_000 })
      .toBeLessThan(5);
  });
}

// Jumping straight to the footer skips the legal section, so it has not loaded
// when its link is clicked. These links used to do nothing.
for (const { label, id } of [
  { label: 'Privacy Policy', id: 'privacy-policy' },
  { label: 'Terms of Service', id: 'terms-of-service' },
]) {
  test(`the footer ${label} link works before the legal section has loaded`, async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'The 4-Step Journey' })).toBeAttached();
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await expect(page.locator(`#${id}`)).toHaveCount(0);
    await page.getByRole('contentinfo').getByRole('button', { name: label }).click();

    await expect
      .poll(
        () => page.evaluate((i) => Math.abs((document.getElementById(i)?.getBoundingClientRect().top ?? Infinity) - 112), id),
        { timeout: 10_000 }
      )
      .toBeLessThan(5);
  });
}

// Google's sign-in setup needs a web address for each document.
for (const { path, shown, hidden } of [
  { path: '/privacy', shown: 'What we do with your data', hidden: "What TaxSense is, and isn't" },
  { path: '/terms', shown: "What TaxSense is, and isn't", hidden: 'What we do with your data' },
]) {
  test(`${path} opens its own document and links home`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: shown })).toBeVisible();
    await expect(page.getByRole('heading', { name: hidden })).toHaveCount(0);

    await page.getByRole('link', { name: 'Back to TaxSense' }).click();
    await expect(page.getByRole('heading', { name: 'The 4-Step Journey' })).toBeAttached();

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: shown })).toBeVisible();
  });
}

// Google would treat pages that all name the home page as their main address as copies of it.
test('each public page has its own title and main address', async ({ page }) => {
  const canonical = page.locator('link[rel="canonical"]');
  for (const [path, title] of [
    ['/', /^TaxSense — Old vs New/],
    ['/privacy', 'Privacy Policy — TaxSense'],
    ['/terms', 'Terms of Service — TaxSense'],
    ['/start', 'Get Started — TaxSense'],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
    await expect(canonical).toHaveCount(1);
    await expect(canonical).toHaveAttribute('href', `https://taxsenseindia.vercel.app${path}`);
  }
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(canonical).toHaveCount(0);
});
