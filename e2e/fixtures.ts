import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';

export const LIVE = Boolean(process.env.E2E_LIVE);

export type ApiOverride = (route: Route) => Promise<void> | void;

const unstubbedByPage = new WeakMap<Page, string[]>();

/** Returns API pathnames that fell through to the 404 unstubbed fallback for `page`. */
export function getUnstubbedPaths(page: Page): string[] {
  return [...(unstubbedByPage.get(page) ?? [])];
}

function jsonReply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/**
 * Intercepts all `/api/**` calls unless `LIVE` is enabled.
 * Applies `overrides` by pathname first, then default signed-out/guest/extract stubs,
 * and fulfills any remaining path with 404 while recording it.
 */
export async function stubApi(
  page: Page,
  overrides: Record<string, ApiOverride> = {},
): Promise<void> {
  const unstubbed: string[] = [];
  unstubbedByPage.set(page, unstubbed);

  if (LIVE) return;

  // Vercel serves these scripts; the local server would answer with the page's HTML, a script error.
  await page.route('**/_vercel/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method().toUpperCase();

    const override = Object.prototype.hasOwnProperty.call(overrides, pathname)
      ? overrides[pathname]
      : undefined;
    if (override) {
      await override(route);
      return;
    }

    if (pathname === '/api/session' && method === 'GET') {
      await jsonReply(route, 200, {
        authenticated: false,
        authMode: null,
        user: null,
        csrfToken: null,
      });
      return;
    }

    if (pathname === '/api/session/guest' && method === 'POST') {
      await jsonReply(route, 201, {
        authenticated: false,
        authMode: 'GUEST',
        user: null,
        csrfToken: 'csrf-e2e',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
      return;
    }

    if (pathname === '/api/extract' && method === 'POST') {
      await jsonReply(route, 200, {
        success: true,
        data: {
          grossSalary: 1500000,
          tdsDeducted: 120000,
          employerName: 'Synthetic Employer Pvt Ltd',
          employeeName: 'Test Person',
          pan: 'ABCDE1234F',
          basicSalary: 600000,
          pfContribution: 72000,
          deduction80C: 150000,
          deduction80D: 25000,
        },
      });
      return;
    }

    unstubbed.push(pathname);
    await jsonReply(route, 404, { error: 'unstubbed in e2e' });
  });
}

/** Below the width where the header buttons and the sidebar move into menus. */
export const onPhone = (page: Page) => page.viewportSize()!.width < 768;

export async function startFromLanding(page: Page): Promise<void> {
  if (onPhone(page)) await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('button', { name: 'Upload Form 16', exact: true }).filter({ visible: true }).first().click();
}

/** Opens the landing page, chooses guest sandbox mode, and waits for the workspace sidebar. */
export async function launchGuestSandbox(page: Page): Promise<void> {
  await page.goto('/');
  await startFromLanding(page);
  await page.getByRole('button', { name: 'Launch Sandbox', exact: true }).click();
  await page.getByRole('button', { name: onPhone(page) ? 'Open navigation menu' : 'Document Vault', exact: true }).first().waitFor();
}

/** Opens the sidebar until `target` shows. Phones have a menu button; elsewhere hovering opens it. */
export async function openSidebar(page: Page, target: Locator): Promise<void> {
  // On a busy machine one instant jump can be missed, so move away and back like a person would.
  await expect(async () => {
    if (onPhone(page)) {
      // The closed menu waits off-screen, which still counts as "visible".
      if (!(await page.getByRole('dialog', { name: 'Navigation' }).isVisible())) await page.getByRole('button', { name: 'Open navigation menu' }).click({ timeout: 1_500 });
    } else {
      await page.mouse.move(1000, 450);
      await page.getByRole('button', { name: 'Dashboard', exact: true }).first().hover();
    }
    await target.scrollIntoViewIfNeeded({ timeout: 1_500 }); // the menu keeps its scroll position
    await expect(target).toBeInViewport({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
}

/** Clicks a sidebar item, then moves the pointer off the sidebar: hovering expands it over the page. */
export async function openSidebarItem(page: Page, name: string): Promise<void> {
  if (onPhone(page)) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
    return;
  }
  await page.getByRole('button', { name, exact: true }).first().click();
  await page.mouse.move(1000, 450);
}

/** Serious WCAG 2.1 A and AA problems on the page as it is now. Set A11Y_HTML=1 to print the elements. */
export async function accessibilityProblems(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${process.env.A11Y_HTML ? n.html.slice(0, 420) : n.target.join(" ")}${v.id === 'color-contrast' ? ` (${n.any[0]?.data?.contrastRatio})` : ''}`));
}
