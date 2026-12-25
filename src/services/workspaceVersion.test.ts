import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Finding 12 (B-07): each save states the version it was based on; a stale save gets 409.
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

async function loadPage() {
  vi.resetModules();
  const [session, sync] = await Promise.all([import('./SessionService'), import('./CloudWorkspaceSync')]);
  return { ...session, ...sync };
}

function stubFetch(...answers: Response[]) {
  const mock = vi.fn<typeof fetch>(async () => {
    const next = answers.shift();
    if (!next) throw new Error('unexpected request');
    return next;
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

const sentBody = (mock: ReturnType<typeof stubFetch>, call: number) =>
  JSON.parse(String((mock.mock.calls[call][1] as RequestInit).body));

describe('workspace save versions', () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('each save sends the version from the last load or save', async () => {
    const page = await loadPage();
    const mock = stubFetch(
      json(200, { workspace: { formType: 'ITR-1' }, updatedAt: 'a', version: 3 }),
      json(200, { workspace: {}, updatedAt: 'b', version: 4 }),
      json(200, { workspace: {}, updatedAt: 'c', version: 5 })
    );
    await page.SessionService.fetchCloudWorkspace('2026-27');
    await page.SessionService.saveCloudWorkspace({ formType: 'ITR-1' }, '2026-27');
    await page.SessionService.saveCloudWorkspace({ formType: 'ITR-2' }, '2026-27');
    expect(sentBody(mock, 1).expectedVersion).toBe(3);
    expect(sentBody(mock, 2).expectedVersion).toBe(4);
  });

  it('a first save after loading an empty account sends null (create only)', async () => {
    const page = await loadPage();
    const mock = stubFetch(
      json(200, { workspace: null, updatedAt: null, version: null }),
      json(200, { workspace: {}, updatedAt: 'a', version: 1 })
    );
    await page.SessionService.fetchCloudWorkspace('2026-27');
    await page.SessionService.saveCloudWorkspace({}, '2026-27');
    expect(sentBody(mock, 1)).toHaveProperty('expectedVersion', null);
  });

  it('a 409 rejects with CloudWorkspaceConflictError', async () => {
    const page = await loadPage();
    stubFetch(json(409, { error: 'changed elsewhere', code: 'WORKSPACE_CONFLICT', status: 409 }));
    await expect(page.SessionService.saveCloudWorkspace({}, '2026-27')).rejects.toBeInstanceOf(
      page.CloudWorkspaceConflictError
    );
  });

  it('autosave reports a conflict to onConflict, not as a save error', async () => {
    vi.useFakeTimers();
    const page = await loadPage();
    stubFetch(json(409, { error: 'changed elsewhere', code: 'WORKSPACE_CONFLICT', status: 409 }));
    const onConflict = vi.fn();
    const onSaveError = vi.fn();
    const controller = page.createDebouncedCloudAutosaveController({
      delayMs: 10,
      assessmentYear: '2026-27',
      getAuthMode: () => 'GOOGLE',
      getCloudSyncStatus: () => 'ready',
      getPayload: () => ({}) as any,
      onConflict,
      onSaveError,
    });
    controller.schedule();
    await vi.advanceTimersByTimeAsync(50);
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(onSaveError).not.toHaveBeenCalled();
    controller.dispose();
  });
});
