import { test, expect } from '@playwright/test';
import { LIVE, stubApi, getUnstubbedPaths } from './fixtures';

test('signed-in logout 503 shows pending dialog and recovers on retry', async ({ page }) => {
  test.skip(LIVE, 'Needs a real Google account in live mode');

  let logoutCalls = 0;
  const logoutCsrfTokens: (string | null)[] = [];
  let signedOut = false;

  await stubApi(page, {
    '/api/session': async (route) => {
      if (route.request().method().toUpperCase() !== 'GET') {
        await route.fulfill({
          status: 405,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Method Not Allowed' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          signedOut
            ? { authenticated: false, authMode: null, user: null, csrfToken: null }
            : {
                authenticated: true,
                authMode: 'GOOGLE',
                user: {
                  id: '00000000-0000-4000-8000-000000000001',
                  google_sub: 'e2e-sub',
                  email: 'e2e@example.com',
                  display_name: 'E2E User',
                  avatar_url: null,
                },
                csrfToken: 'csrf-e2e',
                expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
              },
        ),
      });
    },
    '/api/workspace': async (route) => {
      const method = route.request().method().toUpperCase();
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            assessmentYear: '2026-27',
            workspace: null,
            updatedAt: null,
            version: null,
          }),
        });
        return;
      }
      if (method === 'PUT') {
        const body = route.request().postDataJSON() as {
          assessmentYear?: string;
          workspace?: Record<string, unknown>;
        } | null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            assessmentYear: body?.assessmentYear || '2026-27',
            workspace: body?.workspace ?? {},
            updatedAt: new Date().toISOString(),
            version: 1,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 405,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Method Not Allowed' }),
      });
    },
    '/api/auth/logout': async (route) => {
      if (route.request().method().toUpperCase() !== 'POST') {
        await route.fulfill({
          status: 405,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Method Not Allowed' }),
        });
        return;
      }
      logoutCalls += 1;
      logoutCsrfTokens.push(await route.request().headerValue('x-csrf-token'));

      if (logoutCalls === 1) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Sign-out could not be confirmed',
            code: 'LOGOUT_NOT_CONFIRMED',
            status: 503,
          }),
        });
        return;
      }

      signedOut = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    },
  });

  // '/' is always the landing page; a signed-in user works from /dashboard.
  await page.goto('/dashboard');

  const dashboardBtn = page.getByRole('button', { name: 'Dashboard', exact: true });
  await dashboardBtn.waitFor({ state: 'visible' });
  await dashboardBtn.hover();

  const signOutBtn = page.getByRole('button', { name: 'Sign Out Session', exact: true });
  await signOutBtn.waitFor({ state: 'visible' });
  await signOutBtn.click();

  const pendingDialog = page.getByRole('alertdialog', { name: 'Sign-out did not finish' });
  await expect(pendingDialog).toBeVisible();
  await expect(
    pendingDialog.getByRole('heading', { name: 'Sign-out did not finish', exact: true }),
  ).toBeVisible();
  expect(logoutCalls).toBe(1);
  expect(logoutCsrfTokens[0]).toBe('csrf-e2e');

  await pendingDialog.getByRole('button', { name: 'Try again', exact: true }).click();

  await expect(pendingDialog).toBeHidden();
  // A confirmed sign-out lands on the sandbox-or-Google chooser (/start).
  await expect(page.getByRole('button', { name: 'Launch Sandbox', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/start(\?|$)/);
  expect(logoutCalls).toBe(2);
  expect(getUnstubbedPaths(page)).toEqual([]);
});
