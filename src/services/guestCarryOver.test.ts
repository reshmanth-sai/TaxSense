import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDebouncedCloudAutosaveController,
  decideSignInWorkspace,
  syncAuthenticatedCloudWorkspace,
  workspaceSnapshot,
  type CloudSyncStatus,
} from './CloudWorkspaceSync';
import { SESSION_EXPIRED_MESSAGE } from './SessionService';
import { useTaxStore, type UserProfile } from '../store/useTaxStore';

const GUEST_COPY = 'taxsense_session_cache';
const account = (uid: string): UserProfile => ({
  uid,
  name: 'Synthetic User',
  email: `${uid}@example.com`,
  providerId: 'google.com',
  createdAt: '2026-07-01T00:00:00.000Z',
});
const store = () => useTaxStore.getState();
const snapshot = () => workspaceSnapshot(store());
const json = (value: any) => JSON.parse(JSON.stringify(value));

// Postgres jsonb does not keep key order, so "equal" must not depend on it.
const reorder = (value: any): any =>
  Array.isArray(value)
    ? value.map(reorder)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reorder(v)]))
      : value;

const upload = {
  id: 'f1', name: 'form16.pdf', size: '10 KB', employer: 'Synthetic Ltd', financialYear: 'FY 2025-26',
  uploadTime: 'now', status: 'Verified' as const, confidence: 90,
};

let session: Record<string, string>;

beforeEach(() => {
  session = {};
  const storage = {
    getItem: (k: string) => session[k] ?? null,
    setItem: (k: string, v: string) => { session[k] = v; },
    removeItem: (k: string) => { delete session[k]; },
  };
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  store().purgeSession();
});
afterEach(() => {
  store().purgeSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('decideSignInWorkspace', () => {
  const cloud = { incomeProfile: { grossSalary: 900_000 } };

  it('U1/U2: no guest work loads the account', () => {
    expect(decideSignInWorkspace(snapshot(), null)).toBe('load');
    expect(decideSignInWorkspace(snapshot(), cloud)).toBe('load');
  });
  it('U3: a salary is carried into an empty account', () => {
    store().setIncomeProfile({ grossSalary: 1_200_000 });
    expect(decideSignInWorkspace(snapshot(), null)).toBe('carry-over');
  });
  it('U4: an uploaded file alone counts as work', () => {
    store().addUploadedFile(upload);
    expect(decideSignInWorkspace(snapshot(), null)).toBe('carry-over');
  });
  it('U5: chat beyond the greeting alone counts as work', () => {
    store().addChatMessage({ role: 'user', content: 'Which regime?' });
    expect(decideSignInWorkspace(snapshot(), null)).toBe('carry-over');
  });
  it('a deduction or an added family profile alone counts as work', () => {
    const base = snapshot();
    expect(decideSignInWorkspace({ ...base, confirmedDeductions: { ...base.confirmedDeductions, '80C': 1 } }, null)).toBe('carry-over');
    expect(decideSignInWorkspace({ ...base, taxProfiles: [...base.taxProfiles, { ...base.taxProfiles[0], id: 'p2', name: 'Parent' }] }, null)).toBe('carry-over');
  });
  it.each([{ multiHouse: true }, { foreignAssets: true }, { formType: 'ITR-2' as const }])('the filing choice %o alone counts as work', (choice) => {
    expect(decideSignInWorkspace({ ...snapshot(), ...choice }, null)).toBe('carry-over');
    store().setIncomeProfile({ grossSalary: 1_200_000 });
    expect(decideSignInWorkspace(snapshot(), choice)).toBe('ask');
  });
  it('U6: demo data is not guest work', async () => {
    vi.stubGlobal('window', { location: { search: '?demo=true' } });
    vi.resetModules();
    const demoStore = (await import('../store/useTaxStore')).useTaxStore;
    const demoSync = await import('./CloudWorkspaceSync');
    const demo = demoSync.workspaceSnapshot(demoStore.getState());
    expect(demo.incomeProfile.grossSalary).toBeGreaterThan(0);
    expect(demoSync.decideSignInWorkspace(demo, null)).toBe('load');
  });
  it('U7: different data on both sides asks the user', () => {
    store().setIncomeProfile({ grossSalary: 1_200_000 });
    expect(decideSignInWorkspace(snapshot(), cloud)).toBe('ask');
  });
  it('U8: an account equal to the snapshot is already saved, whatever the key order', () => {
    store().setIncomeProfile({ grossSalary: 1_200_000, capitalGainsSummary: undefined });
    expect(decideSignInWorkspace(snapshot(), reorder(json(snapshot())))).toBe('already-saved');
  });
  it('U9: an account holding only defaults counts as empty', () => {
    const emptyAccount = json(snapshot());
    store().setIncomeProfile({ grossSalary: 1_200_000 });
    expect(decideSignInWorkspace(snapshot(), emptyAccount)).toBe('carry-over');
    expect(decideSignInWorkspace(snapshot(), {})).toBe('carry-over');
  });
});

describe('sign-in sync keeps guest work', () => {
  let cloudWorkspace: any;
  let status: CloudSyncStatus;
  let error: string | null;
  let conflict: any;
  let puts: any[];
  let onGet: () => Response | Promise<Response>;
  let onPut: () => Response | Promise<Response>;
  const reply = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code });

  beforeEach(() => {
    cloudWorkspace = null;
    status = 'idle';
    error = null;
    conflict = null;
    puts = [];
    onGet = () => reply(200, { assessmentYear: '2026-27', workspace: cloudWorkspace, updatedAt: null });
    onPut = () => reply(200, { assessmentYear: '2026-27', workspace: {}, updatedAt: 'now' });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') return onGet();
      puts.push(JSON.parse(String(init.body)).workspace);
      return onPut();
    }));
    store().startGuestWorkspace();
  });

  const signIn = (opts: { uid?: string; choice?: 'local' | 'account'; isActive?: () => boolean } = {}) =>
    syncAuthenticatedCloudWorkspace(account(opts.uid ?? 'u1'), '2026-27', {
      getLocalState: store,
      hydrateCloudWorkspace: (w, u) => store().hydrateCloudWorkspace(w, u),
      setUser: (u) => store().setUser(u),
      setAuthMode: (m) => store().setAuthMode(m),
      setCloudSyncStatus: (s) => { status = s; },
      setCloudSyncError: (e) => { error = e; },
      onConflict: (c) => { conflict = c; },
      isActive: opts.isActive,
    }, opts.choice);
  const guestWork = () => store().setIncomeProfile({ grossSalary: 1_200_000 });
  const guestCopySalary = () => session[GUEST_COPY] && JSON.parse(session[GUEST_COPY]).state.incomeProfile.grossSalary;

  it('S1/S2: carries work over and deletes the guest copy only after the server confirms', async () => {
    guestWork();
    const before = json(snapshot());
    let confirm!: (r: Response) => void;
    onPut = () => new Promise((resolve) => { confirm = resolve; });
    const done = signIn();
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    expect(guestCopySalary()).toBe(1_200_000);
    expect(status).toBe('loading');

    confirm(reply(200, {}));
    expect(await done).toBe('saved');
    expect(puts[0]).toEqual(before);
    expect(json(snapshot())).toEqual(before);
    expect(store().authMode).toBe('GOOGLE');
    expect(status).toBe('ready');
    expect(session[GUEST_COPY]).toBeUndefined();
  });

  it('an edit made during the save is also saved before the guest copy is deleted', async () => {
    guestWork();
    onPut = () => {
      expect(session[GUEST_COPY]).toBeDefined();
      if (puts.length === 1) store().updateDeduction('80C', 150_000);
      return reply(200, {});
    };
    expect(await signIn()).toBe('saved');
    expect(puts.map((w) => w.confirmedDeductions['80C'])).toEqual([0, 150_000]);
  });

  it.each<[string, () => Response | Promise<Response>, string]>([
    ['S3: 400', () => reply(400, { error: 'Too large.' }), 'Too large.'],
    ['S4: network error', () => Promise.reject(new TypeError('Failed to fetch')), 'Could not reach the server'],
    ['S5: 401', () => reply(401, { error: 'Invalid authentication session.' }), SESSION_EXPIRED_MESSAGE],
  ])('%s on save keeps everything and Retry sends the same work', async (_name, failure, reason) => {
    guestWork();
    onPut = failure;
    expect(await signIn()).toBe('error');
    expect(status).toBe('error');
    expect(error).toContain('not saved to your account yet');
    expect(error).toContain(reason);
    expect(guestCopySalary()).toBe(1_200_000);
    expect(store().incomeProfile.grossSalary).toBe(1_200_000);

    onPut = () => reply(200, {});
    expect(await signIn()).toBe('saved');
    expect(puts[1]).toEqual(puts[0]);
    expect(session[GUEST_COPY]).toBeUndefined();
  });

  it('S6: a failed load keeps guest work on screen and in storage', async () => {
    guestWork();
    onGet = () => reply(503, { error: 'Database timeout' });
    expect(await signIn()).toBe('error');
    expect(store().incomeProfile.grossSalary).toBe(1_200_000);
    expect(guestCopySalary()).toBe(1_200_000);
    expect(puts).toHaveLength(0);
  });

  describe('when the account already has different data', () => {
    beforeEach(async () => {
      guestWork();
      cloudWorkspace = { incomeProfile: { grossSalary: 900_000 } };
      expect(await signIn()).toBe('conflict');
    });

    it('S7/S9: nothing is saved, loaded or deleted until the user chooses', () => {
      expect(status).toBe('conflict');
      expect(conflict.workspace.incomeProfile.grossSalary).toBe(900_000);
      expect(puts).toHaveLength(0);
      expect(store().incomeProfile.grossSalary).toBe(1_200_000);
      expect(guestCopySalary()).toBe(1_200_000);
    });
    it('S8: "use this session" saves it', async () => {
      expect(await signIn({ choice: 'local' })).toBe('saved');
      expect(puts[0].incomeProfile.grossSalary).toBe(1_200_000);
      expect(session[GUEST_COPY]).toBeUndefined();
    });
    it('S10: "keep account data" loads it without a save', async () => {
      expect(await signIn({ choice: 'account' })).toBe('loaded');
      expect(store().incomeProfile.grossSalary).toBe(900_000);
      expect(puts).toHaveLength(0);
      expect(session[GUEST_COPY]).toBeUndefined();
    });
    it('"keep account data" deletes nothing if the account cannot be loaded', async () => {
      onGet = () => reply(503, {});
      expect(await signIn({ choice: 'account' })).toBe('error');
      expect(guestCopySalary()).toBe(1_200_000);
    });
  });

  it('S11: a superseded sign-in deletes and loads nothing', async () => {
    guestWork();
    let active = true;
    onPut = () => { active = false; return reply(200, {}); };
    expect(await signIn({ isActive: () => active })).toBe('superseded');
    expect(store().authMode).toBe('GUEST');
    expect(guestCopySalary()).toBe(1_200_000);
  });

  it('S12: no autosave fires while sign-in is undecided', async () => {
    vi.useFakeTimers();
    guestWork();
    const autosave = createDebouncedCloudAutosaveController({
      assessmentYear: '2026-27',
      getAuthMode: () => store().authMode,
      getCloudSyncStatus: () => status,
      getPayload: snapshot,
    });
    autosave.schedule();
    cloudWorkspace = { incomeProfile: { grossSalary: 900_000 } };
    await signIn();
    autosave.schedule();
    await vi.advanceTimersByTimeAsync(3000);
    expect(puts).toHaveLength(0);
  });

  it('a reload after a failed save still finds the work, family profiles included', async () => {
    guestWork();
    store().addTaxProfile({ ...store().taxProfiles[0], id: 'parent', name: 'Parent', relation: 'Parent' });
    onPut = () => reply(500, {});
    await signIn();
    const saved = JSON.parse(session[GUEST_COPY]).state;
    expect(saved.taxProfiles.map((p: any) => p.id)).toEqual(['self', 'parent']);
    expect(saved.activeProfileId).toBe('parent');

    // Page load: the store is restored from the guest copy, with no auth mode yet.
    useTaxStore.setState({ authMode: null, user: null });
    expect(await signIn()).toBe('error');
    expect(store().authMode).toBe('GUEST');
    expect(session[GUEST_COPY]).toBeDefined();
  });

  it("never carries one account's data into another account", async () => {
    guestWork();
    await signIn({ uid: 'u1' });
    puts = [];
    onGet = () => reply(503, {});
    expect(await signIn({ uid: 'u2' })).toBe('error');
    expect(store().incomeProfile.grossSalary).toBe(0);
    onGet = () => reply(200, { workspace: null });
    expect(await signIn({ uid: 'u2' })).toBe('loaded');
    expect(puts).toHaveLength(0);
  });

  it('signing back in to the same account keeps edits that were never saved', async () => {
    guestWork();
    await signIn();
    cloudWorkspace = puts[0];
    store().setIncomeProfile({ grossSalary: 1_300_000 });
    expect(await signIn()).toBe('conflict');
    expect(store().incomeProfile.grossSalary).toBe(1_300_000);
  });
});

describe('autosave reports what is not saved', () => {
  it('never runs two saves at once, so an older one cannot land last', async () => {
    vi.useFakeTimers();
    const replies: Array<(r: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => replies.push(resolve))));
    const autosave = createDebouncedCloudAutosaveController({
      assessmentYear: '2026-27', getAuthMode: () => 'GOOGLE', getCloudSyncStatus: () => 'ready', getPayload: snapshot,
    });
    autosave.schedule();
    await vi.advanceTimersByTimeAsync(1000);
    autosave.schedule();
    await vi.advanceTimersByTimeAsync(5000);
    expect(replies).toHaveLength(1);
    replies[0](new Response('{}', { status: 500 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(replies).toHaveLength(2);
  });

  it('reports a failure, clears it on success, and ignores a result made stale by a newer edit', async () => {
    vi.useFakeTimers();
    const replies: Array<(r: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => replies.push(resolve))));
    const onSaveError = vi.fn();
    const onSaveSuccess = vi.fn();
    const autosave = createDebouncedCloudAutosaveController({
      assessmentYear: '2026-27',
      getAuthMode: () => 'GOOGLE',
      getCloudSyncStatus: () => 'ready',
      getPayload: snapshot,
      onSaveError,
      onSaveSuccess,
    });
    const run = async () => { autosave.schedule(); await vi.advanceTimersByTimeAsync(1000); };

    await run();
    replies[0](new Response(JSON.stringify({ error: 'Too large.' }), { status: 400 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(onSaveError).toHaveBeenCalledWith('Too large.');

    await run();
    autosave.schedule(); // a newer edit while the save is in flight
    replies[1](new Response('{}', { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(onSaveSuccess).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    replies[2](new Response('{}', { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(onSaveSuccess).toHaveBeenCalledTimes(1);
  });
});
