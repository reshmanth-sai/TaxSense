import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteSavedWorkspace } from './CloudWorkspaceSync';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

async function loadPage() {
  vi.resetModules();
  return import('./CloudWorkspaceSync');
}

describe('deleteSavedWorkspace', () => {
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

  it('calls pause, wait, delete, signOut in order and returns deleted without calling resume', async () => {
    const calls: string[] = [];
    const pauseAutosave = vi.fn(() => {
      calls.push('pause');
    });
    const resumeAutosave = vi.fn(() => {
      calls.push('resume');
    });
    const waitForAutosave = vi.fn(async () => {
      calls.push('wait');
    });
    const deleteRemote = vi.fn(async () => {
      calls.push('delete');
    });
    const signOut = vi.fn(async () => {
      calls.push('signOut');
      return true;
    });

    const result = await deleteSavedWorkspace({
      pauseAutosave,
      resumeAutosave,
      waitForAutosave,
      deleteRemote,
      signOut,
    });

    expect(result).toBe('deleted');
    expect(calls).toEqual(['pause', 'wait', 'delete', 'signOut']);
    expect(resumeAutosave).not.toHaveBeenCalled();
  });

  it('resumes autosave and rethrows without signing out when deleteRemote rejects', async () => {
    const failure = new Error('delete failed');
    const pauseAutosave = vi.fn();
    const resumeAutosave = vi.fn();
    const waitForAutosave = vi.fn(async () => {});
    const deleteRemote = vi.fn(async () => {
      throw failure;
    });
    const signOut = vi.fn(async () => true);

    await expect(
      deleteSavedWorkspace({
        pauseAutosave,
        resumeAutosave,
        waitForAutosave,
        deleteRemote,
        signOut,
      })
    ).rejects.toBe(failure);

    expect(pauseAutosave).toHaveBeenCalledTimes(1);
    expect(waitForAutosave).toHaveBeenCalledTimes(1);
    expect(resumeAutosave).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('returns deleted-signout-pending and does not call resume when signOut resolves false', async () => {
    const pauseAutosave = vi.fn();
    const resumeAutosave = vi.fn();
    const waitForAutosave = vi.fn(async () => {});
    const deleteRemote = vi.fn(async () => {});
    const signOut = vi.fn(async () => false);

    const result = await deleteSavedWorkspace({
      pauseAutosave,
      resumeAutosave,
      waitForAutosave,
      deleteRemote,
      signOut,
    });

    expect(result).toBe('deleted-signout-pending');
    expect(resumeAutosave).not.toHaveBeenCalled();
  });

  it('does not call deleteRemote until waitForAutosave resolves', async () => {
    let releaseWait!: () => void;
    const waitPromise = new Promise<void>((resolve) => {
      releaseWait = resolve;
    });

    const pauseAutosave = vi.fn();
    const resumeAutosave = vi.fn();
    const waitForAutosave = vi.fn(() => waitPromise);
    const deleteRemote = vi.fn(async () => {});
    const signOut = vi.fn(async () => true);

    const pending = deleteSavedWorkspace({
      pauseAutosave,
      resumeAutosave,
      waitForAutosave,
      deleteRemote,
      signOut,
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(pauseAutosave).toHaveBeenCalledTimes(1);
    expect(waitForAutosave).toHaveBeenCalledTimes(1);
    expect(deleteRemote).not.toHaveBeenCalled();

    releaseWait();
    const result = await pending;
    expect(result).toBe('deleted');
    expect(deleteRemote).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('controller.idle() resolves only after an in-flight save finishes', async () => {
    vi.useFakeTimers();
    const page = await loadPage();

    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const controller = page.createDebouncedCloudAutosaveController({
      delayMs: 10,
      assessmentYear: '2026-27',
      getAuthMode: () => 'GOOGLE',
      getCloudSyncStatus: () => 'ready',
      getPayload: () => ({}) as any,
    });

    controller.schedule();
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    let idleResolved = false;
    const idlePromise = controller.idle().then(() => {
      idleResolved = true;
    });

    await Promise.resolve();
    expect(idleResolved).toBe(false);

    resolveFetch(json(200, { workspace: {}, updatedAt: 'a', version: 1 }));
    await idlePromise;
    expect(idleResolved).toBe(true);

    controller.dispose();
  });

  it('controller.idle() waits after cancel() and never rejects when the in-flight save fails', async () => {
    vi.useFakeTimers();
    const page = await loadPage();

    let rejectFetch!: (reason?: unknown) => void;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectFetch = reject;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const controller = page.createDebouncedCloudAutosaveController({
      delayMs: 10,
      assessmentYear: '2026-27',
      getAuthMode: () => 'GOOGLE',
      getCloudSyncStatus: () => 'ready',
      getPayload: () => ({}) as any,
    });

    controller.schedule();
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    controller.cancel();

    let idleResolved = false;
    const idlePromise = controller.idle().then(() => {
      idleResolved = true;
    });

    await Promise.resolve();
    expect(idleResolved).toBe(false);

    rejectFetch(new Error('network error'));
    await expect(idlePromise).resolves.toBeUndefined();
    expect(idleResolved).toBe(true);

    controller.dispose();
  });
});
