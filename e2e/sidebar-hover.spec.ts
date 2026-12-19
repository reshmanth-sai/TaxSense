import { test, expect } from '@playwright/test';
import { stubApi, launchGuestSandbox } from './fixtures';

// Opening the sidebar redraws the item icon under the pointer. If the pointer leaves in that same frame,
// the browser sends "pointer left" to the old icon, which is no longer on the page, so nothing reaches
// the sidebar; the next thing the page hears is "pointer is over the main area". A failing e2e run
// recorded exactly that order. Real timing hits it rarely, so this test replays the recorded events.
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

  await over('aside nav button');
  await expect.poll(width).toBeGreaterThan(200);

  await over('main');
  await expect.poll(width, { timeout: 3000 }).toBeLessThan(100);
});
