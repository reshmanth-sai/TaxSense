import { expect, test, type Page } from '@playwright/test';
import { accessibilityProblems, launchGuestSandbox, openSidebarItem, stubApi } from './fixtures';

const PHONE = { width: 390, height: 844 };

/** Scrolls through the page, so sections that load on scroll are checked too. */
async function showWholePage(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.waitForTimeout(1200);
}

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`${colorScheme} mode`, () => {
    test.use({ colorScheme });

    test.beforeEach(async ({ page }) => {
      // Once started, the guest session survives page loads, as it does with the real cookie.
      let guest = false;
      page.on('request', (r) => { guest ||= r.url().endsWith('/api/session/guest'); });
      await stubApi(page, {
        '/api/session': (route) =>
          route.fulfill({
            json: guest
              ? { authenticated: false, authMode: 'GUEST', user: null, csrfToken: 'csrf-e2e', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }
              : { authenticated: false, authMode: null, user: null, csrfToken: null },
          }),
      });
      await page.addInitScript(
        (theme) => localStorage.setItem('taxsense_sidebar_store', JSON.stringify({ state: { theme }, version: 0 })),
        colorScheme,
      );
    });

    for (const path of ['/', '/privacy', '/terms', '/no-such-page']) {
      test(`${path} has no serious accessibility problem`, async ({ page }) => {
        await page.goto(path);
        await showWholePage(page);
        await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*dark)/);
        expect(await accessibilityProblems(page)).toEqual([]);
      });
    }

    test('pop-ups have no serious accessibility problem', async ({ page }) => {
      await launchGuestSandbox(page);
      await openSidebarItem(page, 'What-if Simulator');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.waitForTimeout(600);
      expect.soft(await accessibilityProblems(page), 'what-if').toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByPlaceholder(/^(Search pages|Type a command)/)).toBeVisible();
      await page.waitForTimeout(600);
      expect.soft(await accessibilityProblems(page), 'search').toEqual([]);
    });

    for (const size of [undefined, PHONE]) {
      test(`the workspace has no serious accessibility problem${size ? ' on a phone' : ''}`, async ({ page }) => {
        test.setTimeout(90_000);
        await launchGuestSandbox(page);
        if (size) await page.setViewportSize(size);
        for (const path of ['/dashboard', '/start', '/vault', '/audit', '/recommendations', '/filing', '/history']) {
          await page.goto(path);
          await expect(page.getByRole('button', { name: 'Launch Sandbox' })).toHaveCount(0);
          await showWholePage(page);
          expect.soft(await accessibilityProblems(page), path).toEqual([]);
        }
      });
    }
  });
}

test('the phone menu cannot take focus while closed, and covers the page while open', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await stubApi(page);
  await launchGuestSandbox(page);
  const canFocus = () =>
    page.locator('aside button', { hasText: 'Document Vault' }).first().evaluate((el: HTMLElement) => {
      el.focus();
      return document.activeElement === el;
    });
  await expect.poll(canFocus).toBe(false);
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await expect.poll(canFocus).toBe(true);

  // The floating chat button must stay behind the open menu.
  const chat = page.getByTitle('Open TaxSense AI Copilot');
  await expect.poll(() => chat.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.right - 10, r.top + r.height / 2));
  })).toBe(false);
});
