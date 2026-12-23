import { test, expect } from '@playwright/test';
import { stubApi, launchGuestSandbox, onPhone } from './fixtures';

// Opening the sidebar redraws the item icon under the pointer. If the pointer leaves in that same frame,
// the browser sends "pointer left" to the old icon, which is no longer on the page, so nothing reaches
// the sidebar; the next thing the page hears is "pointer is over the main area". A failing e2e run
// recorded exactly that order. Real timing hits it rarely, so this test replays the recorded events.
test.beforeEach(({ page }) => {
  test.skip(onPhone(page), 'phones have a menu button instead of hover');
});

test('sidebar closes when the pointer is over the page even if "pointer left" never arrived', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);
  const sidebar = page.getByRole('complementary').first();
  const width = async () => (await sidebar.boundingBox())?.width ?? 0;

  const over = (selector: string) =>
    page.evaluate((sel) => {
      const target = document.querySelector(sel)!;
      for (const [Type, name] of [[PointerEvent, 'pointerover'], [MouseEvent, 'mouseover']] as const) {
        target.dispatchEvent(new Type(name, { bubbles: true, relatedTarget: null }));
      }
    }, selector);

  // The real pointer still rests on the page, and the browser reports it again whenever the layout moves,
  // which cancels this pretend hover. So hover again until it opens.
  await expect(async () => {
    await over('aside nav button');
    await expect.poll(width, { timeout: 1500 }).toBeGreaterThan(200);
  }).toPass({ timeout: 15_000 });

  await over('main');
  await expect.poll(width, { timeout: 3000 }).toBeLessThan(100);
});

// If opening the sidebar rebuilds the button under the pointer, a click that spans the moment it opens
// is lost (mouse-down and mouse-up land on different elements), and so is the "pointer left" event.
test('opening the sidebar keeps the same item button on the page', async ({ page }) => {
  await stubApi(page);
  await launchGuestSandbox(page);
  const sidebar = page.getByRole('complementary').first();
  const item = page.getByRole('button', { name: 'Document Vault', exact: true }).first();
  const before = await item.elementHandle();

  await item.hover();
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(200);

  expect(await before!.evaluate((node) => node.isConnected)).toBe(true);
});
