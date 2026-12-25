import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDebouncedCloudAutosaveController } from './CloudWorkspaceSync';

let puts: RequestInit[];
let payload: any;
const controller = (status: 'ready' | 'loading' = 'ready') =>
  createDebouncedCloudAutosaveController({
    assessmentYear: '2026-27',
    getAuthMode: () => 'GOOGLE',
    getCloudSyncStatus: () => status,
    getPayload: () => payload,
  });

beforeEach(() => {
  vi.useFakeTimers();
  puts = [];
  payload = { formType: 'ITR-1' };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    puts.push(init);
    return new Response(JSON.stringify({ assessmentYear: '2026-27', workspace: {}, version: puts.length }));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('closing the tab sends the waiting save at once, and only once', async () => {
  const autosave = controller();
  autosave.schedule();
  autosave.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(puts).toHaveLength(1);
  expect(puts[0].keepalive).toBe(true);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(puts).toHaveLength(1);
});

it('closing the tab sends nothing when nothing is waiting', async () => {
  controller().flush();
  const paused = controller('loading');
  paused.schedule();
  paused.flush();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(puts).toHaveLength(0);
});

it('does not ask for keepalive above the 64 KB browser limit, which would reject the save', async () => {
  payload = { note: '₹'.repeat(25_000) }; // 25,000 characters, 75,000 bytes
  const autosave = controller();
  autosave.schedule();
  autosave.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(puts).toHaveLength(1);
  expect(puts[0].keepalive).toBe(false);
});
