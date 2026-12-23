import type { Page, Route } from '@playwright/test';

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

/** Opens the landing page, chooses guest sandbox mode, and waits for the workspace sidebar. */
export async function launchGuestSandbox(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Upload Form 16', exact: true }).first().click();
  await page.getByRole('button', { name: 'Launch Sandbox', exact: true }).click();
  await page.getByRole('button', { name: 'Document Vault', exact: true }).first().waitFor({ state: 'visible' });
}

/** Clicks a sidebar item, then moves the pointer off the sidebar: hovering expands it over the page. */
export async function openSidebarItem(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).first().click();
  await page.mouse.move(1000, 450);
}
