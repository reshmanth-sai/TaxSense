import { test, expect, type Page } from '@playwright/test';
import { LIVE, launchGuestSandbox, stubApi, type ApiOverride } from './fixtures';

test.beforeEach(() => {
  test.skip(LIVE, 'Uses a stubbed API');
});

const guest = {
  authenticated: false,
  authMode: 'GUEST',
  user: null,
  csrfToken: 'csrf-e2e',
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Minutes of app time, with one key press at the end of each step. */
async function stayActive(page: Page, minutes: number) {
  for (let done = 0; done < minutes; done += 5) {
    await page.clock.runFor('05:00');
    await page.keyboard.press('Shift');
  }
}

test('an active guest is renewed past 30 minutes; an idle one is signed out at 30, not 15', async ({ page }) => {
  let started = false;
  let checks = 0;
  let logouts = 0;
  const alerts: string[] = [];
  page.on('dialog', (dialog) => {
    alerts.push(dialog.message());
    void dialog.accept();
  });
  await page.clock.install();
  await stubApi(page, {
    '/api/session': (route) => {
      checks++;
      return route.fulfill(json(started ? guest : { ...guest, authMode: null, csrfToken: null }));
    },
    '/api/session/guest': (route) => {
      started = true;
      return route.fulfill({ ...json(guest), status: 201 });
    },
    '/api/auth/logout': (route) => {
      logouts++;
      return route.fulfill(json({ success: true }));
    },
  });
  await launchGuestSandbox(page);
  const checksAtStart = checks;

  await stayActive(page, 45);
  expect(checks - checksAtStart).toBeGreaterThanOrEqual(3);
  expect(logouts).toBe(0);

  await page.clock.runFor('25:00');
  expect(logouts).toBe(0);
  await expect(page.getByRole('button', { name: 'Document Vault', exact: true }).first()).toBeVisible();

  await page.clock.runFor('04:30');
  expect(logouts).toBe(0);
  // Small steps: one big jump would also pass the app's 15-second sign-out limit before the stub can answer.
  for (let i = 0; i < 24 && logouts === 0; i++) await page.clock.runFor('00:05');
  await expect.poll(() => logouts).toBe(1);
  await expect.poll(() => alerts.join()).toContain('30 minutes');
});

const person = (id: string, name: string, relation: string, grossSalary: number) => ({
  id,
  name,
  relation,
  incomeProfile: { grossSalary, tdsDeducted: 0, basicSalary: 0, hraReceived: 0, standardDeduction: 75000, otherIncome: 0, employerName: 'Synthetic Ltd', employeeName: name, pan: '', pfContribution: 0 },
  confirmedDeductions: { '80C': 0 },
  uploadedFiles: [],
});
const asha = person('self', 'Asha Test', 'Self', 1_500_000);
const ravi = person('spouse', 'Ravi Test', 'Spouse', 900_000);

async function signedInFamily(page: Page, overrides: Record<string, ApiOverride>): Promise<any[]> {
  const saves: any[] = [];
  page.setDefaultTimeout(5_000);
  await page.clock.install();
  await stubApi(page, {
    '/api/session': (route) =>
      route.fulfill(
        json({ authenticated: true, authMode: 'GOOGLE', csrfToken: 'csrf-e2e', user: { uid: 'u1', name: 'Asha Test', email: 'e2e@example.com', providerId: 'google.com' } })
      ),
    '/api/workspace': (route) => {
      if (route.request().method() === 'PUT') saves.push(route.request().postDataJSON().workspace);
      const workspace = {
        incomeProfile: asha.incomeProfile, confirmedDeductions: asha.confirmedDeductions, uploadedFiles: [], filingHistory: [],
        chatHistory: [], formType: 'ITR-1', multiHouse: false, foreignAssets: false, taxProfiles: [asha, ravi], activeProfileId: 'self',
      };
      return route.fulfill(json({ assessmentYear: '2026-27', workspace, updatedAt: null, version: saves.length + 1 }));
    },
    ...overrides,
  });
  return saves;
}

async function switchTo(page: Page, from: string, to: string) {
  await page.keyboard.press('Escape');
  const switcher = page.getByRole('button', { name: new RegExp(`${from}.*Self|${from}.*Spouse`) }).first();
  // Hovering opens the sidebar. On a busy machine one instant jump can be missed, so move away and back like a person would.
  await expect(async () => {
    await page.mouse.move(1000, 450);
    await page.getByRole('button', { name: 'Dashboard', exact: true }).first().hover();
    await expect(switcher).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await switcher.click();
  await page.getByRole('button', { name: new RegExp(`${to}$`) }).last().click();
  await page.mouse.move(1000, 450);
}

test('signed in: a late AI reply stays with the person who asked, and closing the tab saves at once', async ({ page }) => {
  const asked: any[] = [];
  let sendReply = () => {};
  const replyHeld = new Promise<void>((resolve) => (sendReply = resolve));
  const saves = await signedInFamily(page, {
    '/api/chat': async (route) => {
      asked.push(route.request().postDataJSON());
      if (asked.length === 1) await replyHeld;
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"text":"Reply for the asker"}\n\ndata: [DONE]\n\n' });
    },
  });
  const chat = page.getByRole('dialog', { name: /copilot/i });
  const box = page.getByPlaceholder('Ask anything about your taxes...');
  const openChat = () => page.getByTitle('Open TaxSense AI Copilot').click();

  await page.goto('/dashboard');
  await openChat();
  await box.fill('Asha private question');
  await box.press('Enter');
  await expect.poll(() => asked.length).toBe(1);

  await switchTo(page, 'Asha Test', 'Ravi Test');
  sendReply();
  await openChat();
  await expect(box).toBeEnabled();
  await expect(chat).not.toContainText('Reply for the asker');
  await expect(chat).not.toContainText('Asha private question');
  await box.fill('Ravi question');
  await box.press('Enter');
  await expect.poll(() => asked.length).toBe(2);
  expect(JSON.stringify(asked[1])).not.toContain('Asha');

  await switchTo(page, 'Ravi Test', 'Asha Test');
  await openChat();
  await expect(chat).toContainText('Reply for the asker');
  await expect(chat).not.toContainText('Ravi question');

  // Freeze the app's clock so the normal one-second autosave cannot be what sends this.
  await page.clock.runFor('00:05');
  await page.clock.pauseAt(Date.now() + 20 * 60_000);
  await page.waitForTimeout(300);
  const before = saves.length;
  await chat.getByRole('button', { name: /clear|new|reset/i }).first().click();
  await page.waitForTimeout(300);
  expect(saves.length).toBe(before);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => saves.length).toBe(before + 1);
  expect(saves.at(-1).chatHistory).toEqual([]);
});

test('a Form 16 still being read when the user switches person is dropped, not given to the other person', async ({ page }) => {
  let uploads = 0;
  let sendResult = () => {};
  const held = new Promise<void>((resolve) => (sendResult = resolve));
  const saves = await signedInFamily(page, {
    '/api/extract': async (route) => {
      uploads++;
      await held;
      await route.fulfill(json({ success: true, data: { grossSalary: 7_777_777, employerName: 'Wrong Person Ltd' } }));
    },
  });
  await page.goto('/vault');
  await page.getByRole('button', { name: /paste raw text/i }).click();
  await page.getByPlaceholder('Paste the raw text content of your Form 16 here...').first().fill('Gross Salary 77,77,777 from Wrong Person Ltd');
  await page.getByRole('button', { name: 'Submit Payload', exact: true }).click();
  await page.getByRole('button', { name: 'Send to Gemini', exact: true }).click();
  await expect.poll(() => uploads).toBe(1);
  await switchTo(page, 'Asha Test', 'Ravi Test');
  sendResult();
  await page.clock.runFor('00:20');
  await expect.poll(() => saves.at(-1)?.activeProfileId).toBe('spouse');
  expect(saves.at(-1).incomeProfile.grossSalary).toBe(900_000);
  expect(JSON.stringify(saves.at(-1))).not.toContain('7777777');
});

test('a new family member starts empty', async ({ page }) => {
  const saves = await signedInFamily(page, {});
  await page.goto('/dashboard');
  const add = async (name: string, salary?: string) => {
    await page.keyboard.press('Escape');
    const switcher = page.getByRole('button', { name: /(Self|Spouse)$/ }).first();
    await expect(async () => {
      await page.mouse.move(1000, 450);
      await page.getByRole('button', { name: 'Dashboard', exact: true }).first().hover();
      await expect(switcher).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
    await switcher.click();
    await page.getByRole('button', { name: /Add Family Profile/ }).click();
    const form = page.getByRole('dialog', { name: 'Add Family Member Profile' });
    await expect(form.getByLabel(/Gross Salary/)).toHaveValue('');
    await form.getByPlaceholder('e.g. Priya Sharma').fill(name);
    if (salary) await form.getByLabel(/Gross Salary/).fill(salary);
    await form.getByRole('button', { name: 'Create Profile' }).click();
    await page.mouse.move(1000, 450);
    await page.clock.runFor('00:05');
    await expect.poll(() => saves.at(-1)?.taxProfiles.at(-1).name).toBe(name);
  };
  await add('Meera Test', '640001');
  expect(saves.at(-1).incomeProfile).toMatchObject({ grossSalary: 640_001, basicSalary: 0, employerName: '', pan: '' });
  await add('Kiran Test');
  expect(saves.at(-1).incomeProfile).toMatchObject({ grossSalary: 0, basicSalary: 0, employerName: '', employeeName: 'Kiran Test', pan: '' });
  expect(saves.at(-1).taxProfiles.at(-1).pan).toBe('');
});

test('Delete my account asks first, reports a failure honestly, then deletes and signs out', async ({ page }) => {
  let deletes = 0;
  let logouts = 0;
  await signedInFamily(page, {
    '/api/account': (route) => {
      expect(route.request().method()).toBe('DELETE');
      deletes++;
      return deletes === 1
        ? route.fulfill({ ...json({ error: 'We could not confirm that your account was deleted. Please try again.' }), status: 503 })
        : route.fulfill(json({ deleted: true }));
    },
    '/api/auth/logout': (route) => {
      logouts++;
      return route.fulfill(json({ success: true }));
    },
  });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: /settings/i }).first().click();
  const askToDelete = page.getByRole('button', { name: 'Delete my account', exact: true });
  await askToDelete.click();
  await expect(page.getByText(/every family member/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  expect(deletes).toBe(0);

  await askToDelete.click();
  const confirm = page.getByRole('button', { name: 'Delete account', exact: true });
  await confirm.click();
  await expect(page.getByText(/could not confirm/)).toBeVisible();
  expect(logouts).toBe(0);

  await confirm.click();
  await expect.poll(() => logouts).toBe(1);
  await expect(page.getByText('Your account was deleted from our servers.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Document Vault', exact: true })).toHaveCount(0);
});

/** Counts session checks and sign-outs, and collects the messages shown. */
function watchSignedIn(page: Page) {
  const seen = { checks: 0, logouts: 0, alerts: [] as string[] };
  page.on('dialog', (dialog) => {
    seen.alerts.push(dialog.message());
    void dialog.accept();
  });
  const overrides: Record<string, ApiOverride> = {
    '/api/session': (route) => {
      seen.checks++;
      return route.fulfill(
        json({ authenticated: true, authMode: 'GOOGLE', csrfToken: 'csrf-e2e', user: { uid: 'u1', name: 'Asha Test', email: 'e2e@example.com', providerId: 'google.com' } })
      );
    },
    '/api/auth/logout': (route) => {
      seen.logouts++;
      return route.fulfill(json({ success: true }));
    },
  };
  return { seen, overrides };
}

test('a signed-in user stays signed in while active in any tab, and is signed out after 30 idle minutes', async ({ page, context }) => {
  const first = watchSignedIn(page);
  const saves = await signedInFamily(page, first.overrides);
  await page.goto('/dashboard');
  // A clock jump would cut off a save that is still running, and unsaved work is never signed out.
  await page.clock.runFor('00:02');
  await expect.poll(() => saves.length).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await expect(page.getByRole('button', { name: 'Document Vault', exact: true }).first()).toBeVisible();
  const checksAtStart = first.seen.checks;
  await stayActive(page, 45);
  expect(first.seen.checks - checksAtStart).toBeGreaterThanOrEqual(3);

  // Work in a second tab; the first tab sits untouched for longer than the limit.
  const other = await context.newPage();
  const second = watchSignedIn(other);
  await stubApi(other, { ...second.overrides, '/api/workspace': (route) => route.fulfill(json({ assessmentYear: '2026-27', workspace: null, updatedAt: null, version: null })) });
  await other.goto('/dashboard');
  await expect(other.getByRole('button', { name: 'Document Vault', exact: true }).first()).toBeVisible();
  await stayActive(other, 45);
  expect(first.seen.logouts + second.seen.logouts).toBe(0);
  await other.close();

  await page.clock.runFor('29:00');
  expect(first.seen.logouts).toBe(0);
  for (let i = 0; i < 30 && first.seen.logouts === 0; i++) await page.clock.runFor('00:05');
  await expect.poll(() => first.seen.logouts).toBe(1);
  await expect.poll(() => first.seen.alerts.join()).toContain('30 minutes');
  await expect(page.getByRole('button', { name: 'Document Vault', exact: true })).toHaveCount(0);
});

test('an idle signed-in user whose last change could not be saved is not signed out', async ({ page }) => {
  const { seen, overrides } = watchSignedIn(page);
  let failedSaves = 0;
  await signedInFamily(page, {
    ...overrides,
    '/api/workspace': (route) => {
      if (route.request().method() === 'PUT') {
        failedSaves++;
        return route.fulfill({ ...json({ error: 'Workspace operation failed.' }), status: 500 });
      }
      return route.fulfill(json({ assessmentYear: '2026-27', updatedAt: null, version: 1, workspace: { incomeProfile: asha.incomeProfile, confirmedDeductions: asha.confirmedDeductions, taxProfiles: [asha, ravi], activeProfileId: 'self' } }));
    },
  });
  await page.goto('/dashboard');
  await switchTo(page, 'Asha Test', 'Ravi Test');
  await page.clock.runFor('00:05');
  await expect.poll(() => failedSaves).toBeGreaterThan(0);
  for (let i = 0; i < 8; i++) await page.clock.runFor('05:00');
  await page.waitForTimeout(300);
  expect(seen.logouts).toBe(0);
  await expect(page.getByRole('button', { name: 'Document Vault', exact: true }).first()).toBeVisible();
});
