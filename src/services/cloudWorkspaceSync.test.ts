import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  canScheduleCloudAutosave,
  createDebouncedCloudAutosaveController,
  syncAuthenticatedCloudWorkspace,
  type CloudSyncStatus,
} from './CloudWorkspaceSync';
import { useTaxStore, type UserProfile } from '../store/useTaxStore';

function setupStorageStubs() {
  const sStore: Record<string, string> = {};
  const lStore: Record<string, string> = {};
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => sStore[k] ?? null,
    setItem: (k: string, v: string) => {
      sStore[k] = v;
    },
    removeItem: (k: string) => {
      delete sStore[k];
    },
    clear: () => {},
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => lStore[k] ?? null,
    setItem: (k: string, v: string) => {
      lStore[k] = v;
    },
    removeItem: (k: string) => {
      delete lStore[k];
    },
    clear: () => {},
  });
}

describe('CloudWorkspaceSync Data-Loss Prevention & Recovery', () => {
  const verifiedUser: UserProfile = {
    uid: 'usr-cloud-1',
    name: 'Priya Taxpayer',
    email: 'priya@example.com',
    providerId: 'google.com',
    createdAt: '2026-07-01T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setupStorageStubs();
    useTaxStore.getState().purgeSession();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useTaxStore.getState().purgeSession();
  });

  it('prevents debounced autosave from overwriting existing Neon cloud data after failed initial fetch, and recovers safely on retry', async () => {
    // Ground truth already persisted in Neon DB for User
    let cloudDbWorkspace: Record<string, any> = {
      incomeProfile: {
        grossSalary: 2850000,
        basicSalary: 1140000,
        hraReceived: 420000,
        tdsDeducted: 310000,
        standardDeduction: 75000,
        otherIncome: 32000,
        employeeName: 'Priya Taxpayer',
        employerName: 'Vertex Analytics Pvt Ltd',
        pan: 'PRYAT1234K',
      },
      confirmedDeductions: {
        '80C': 150000,
        '80D': 50000,
        'HRA exemption': 240000,
        '80CCD(1B)': 50000,
      },
      filingHistory: [
        {
          id: 'TXS-441122',
          date: '02 Jul 2026',
          grossSalary: 2850000,
          totalDeductions: 490000,
          netTaxPaid: 295000,
          recommendedRegime: 'OLD',
          formType: 'ITR-1',
        },
      ],
      uploadedFiles: [],
      taxProfiles: [],
      chatHistory: [{ role: 'assistant', content: 'Previous saved AI note.' }],
      formType: 'ITR-1',
      multiHouse: false,
      foreignAssets: false,
      activeProfileId: 'self',
    };

    let getAttempts = 0;
    let putCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();

        if (url.includes('/api/workspace') && method === 'GET') {
          getAttempts++;
          if (getAttempts === 1) {
            // Transient database/network error on initial load
            return new Response(
              JSON.stringify({ error: 'Database connection timeout', status: 503 }),
              { status: 503, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              assessmentYear: '2026-27',
              workspace: cloudDbWorkspace,
              updatedAt: '2026-07-10T12:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (url.includes('/api/workspace') && method === 'PUT') {
          putCalls++;
          const body = JSON.parse(String(init?.body || '{}'));
          cloudDbWorkspace = body.workspace;
          return new Response(
            JSON.stringify({
              assessmentYear: '2026-27',
              workspace: cloudDbWorkspace,
              updatedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        throw new Error(`Unexpected fetch ${method} ${url}`);
      })
    );

    let cloudSyncStatus: CloudSyncStatus = 'idle';
    let cloudSyncError: string | null = null;

    const getPayloadSnapshot = () => {
      const s = useTaxStore.getState();
      return {
        incomeProfile: s.incomeProfile,
        confirmedDeductions: s.confirmedDeductions,
        chatHistory: s.chatHistory,
        formType: s.formType,
        multiHouse: s.multiHouse,
        foreignAssets: s.foreignAssets,
        filingHistory: s.filingHistory,
        uploadedFiles: s.uploadedFiles,
        taxProfiles: s.taxProfiles,
        activeProfileId: s.activeProfileId,
      };
    };

    const autosaveController = createDebouncedCloudAutosaveController({
      delayMs: 1000,
      assessmentYear: '2026-27',
      getAuthMode: () => useTaxStore.getState().authMode,
      getCloudSyncStatus: () => cloudSyncStatus,
      getPayload: getPayloadSnapshot,
    });

    // 1. Initial failed workspace load
    const initialOk = await syncAuthenticatedCloudWorkspace(verifiedUser, '2026-27', {
      getLocalState: useTaxStore.getState,
      onConflict: () => {},
      hydrateCloudWorkspace: (ws, u) => useTaxStore.getState().hydrateCloudWorkspace(ws, u),
      setUser: (u) => useTaxStore.getState().setUser(u),
      setAuthMode: (m) => useTaxStore.getState().setAuthMode(m),
      setCloudSyncStatus: (st) => {
        cloudSyncStatus = st;
      },
      setCloudSyncError: (err) => {
        cloudSyncError = err;
      },
    });

    expect(initialOk).toBe('error');
    expect(cloudSyncStatus).toBe('error');
    expect(cloudSyncError).toContain('Database connection timeout');
    expect(useTaxStore.getState().authMode).toBe('GOOGLE');
    // Local store still has empty defaults (0 salary) — NOT ready for autosave!
    expect(useTaxStore.getState().incomeProfile.grossSalary).toBe(0);
    expect(canScheduleCloudAutosave(useTaxStore.getState().authMode, cloudSyncStatus)).toBe(false);

    // 2. Autosave timer triggers after 1000ms must remain blocked so Neon data is NEVER overwritten
    autosaveController.schedule();
    await vi.advanceTimersByTimeAsync(2500);

    expect(putCalls).toBe(0);
    expect(cloudDbWorkspace.incomeProfile.grossSalary).toBe(2850000);
    expect(cloudDbWorkspace.incomeProfile.pan).toBe('PRYAT1234K');
    expect(cloudDbWorkspace.filingHistory).toHaveLength(1);

    // 3. User triggers recovery retry -> real cloud data hydrates BEFORE autosave becomes active
    const retryOk = await syncAuthenticatedCloudWorkspace(verifiedUser, '2026-27', {
      getLocalState: useTaxStore.getState,
      onConflict: () => {},
      hydrateCloudWorkspace: (ws, u) => useTaxStore.getState().hydrateCloudWorkspace(ws, u),
      setUser: (u) => useTaxStore.getState().setUser(u),
      setAuthMode: (m) => useTaxStore.getState().setAuthMode(m),
      setCloudSyncStatus: (st) => {
        cloudSyncStatus = st;
      },
      setCloudSyncError: (err) => {
        cloudSyncError = err;
      },
    });

    expect(retryOk).toBe('loaded');
    expect(cloudSyncStatus).toBe('ready');
    expect(cloudSyncError).toBeNull();
    expect(useTaxStore.getState().incomeProfile.grossSalary).toBe(2850000);
    expect(useTaxStore.getState().incomeProfile.pan).toBe('PRYAT1234K');
    expect(useTaxStore.getState().confirmedDeductions['80C']).toBe(150000);
    expect(useTaxStore.getState().filingHistory).toHaveLength(1);
    expect(canScheduleCloudAutosave(useTaxStore.getState().authMode, cloudSyncStatus)).toBe(true);

    // 4. Subsequent user edit triggers safe autosave with hydrated cloud data intact
    useTaxStore.getState().setIncomeProfile({ grossSalary: 3100000 });
    autosaveController.schedule();
    await vi.advanceTimersByTimeAsync(1100);

    expect(putCalls).toBe(1);
    expect(cloudDbWorkspace.incomeProfile.grossSalary).toBe(3100000);
    expect(cloudDbWorkspace.incomeProfile.pan).toBe('PRYAT1234K');
    expect(cloudDbWorkspace.filingHistory[0].id).toBe('TXS-441122');

    autosaveController.dispose();
  });

  it('cancels an already-queued timer if cloudSyncStatus leaves ready before timer fires', async () => {
    let putCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        putCalls++;
        return new Response(JSON.stringify({ workspace: {} }), { status: 200 });
      })
    );

    useTaxStore.getState().setAuthMode('GOOGLE');
    let status: CloudSyncStatus = 'ready';

    const controller = createDebouncedCloudAutosaveController({
      delayMs: 1000,
      assessmentYear: '2026-27',
      getAuthMode: () => useTaxStore.getState().authMode,
      getCloudSyncStatus: () => status,
      getPayload: () => ({
        incomeProfile: useTaxStore.getState().incomeProfile,
        confirmedDeductions: useTaxStore.getState().confirmedDeductions,
        chatHistory: useTaxStore.getState().chatHistory,
        formType: useTaxStore.getState().formType,
        multiHouse: useTaxStore.getState().multiHouse,
        foreignAssets: useTaxStore.getState().foreignAssets,
        filingHistory: useTaxStore.getState().filingHistory,
        uploadedFiles: useTaxStore.getState().uploadedFiles,
        taxProfiles: useTaxStore.getState().taxProfiles,
        activeProfileId: useTaxStore.getState().activeProfileId,
      }),
    });

    controller.schedule();
    await vi.advanceTimersByTimeAsync(500);
    // Simulate logout or sync error mid-debounce
    status = 'error';
    await vi.advanceTimersByTimeAsync(1000);

    expect(putCalls).toBe(0);
    controller.dispose();
  });
});
