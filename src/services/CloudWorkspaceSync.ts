import { SessionService, type CloudWorkspaceResponse } from './SessionService';
import type { UserProfile } from '../store/useTaxStore';

export type CloudSyncStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CloudWorkspaceSyncCallbacks {
  hydrateCloudWorkspace: (workspace: Record<string, any> | null, user: UserProfile) => void;
  setUser: (user: UserProfile | null) => void;
  setAuthMode: (mode: 'GUEST' | 'GOOGLE' | null) => void;
  setCloudSyncStatus: (status: CloudSyncStatus) => void;
  setCloudSyncError: (error: string | null) => void;
  isActive?: () => boolean;
}

export interface CloudWorkspaceSnapshot {
  incomeProfile: Record<string, any>;
  confirmedDeductions: Record<string, any>;
  chatHistory: any[];
  formType: 'ITR-1' | 'ITR-2';
  multiHouse: boolean;
  foreignAssets: boolean;
  filingHistory: any[];
  uploadedFiles: any[];
  taxProfiles: any[];
  activeProfileId: string;
}

/**
 * Autosave may ONLY run after an authenticated Google session's cloud state
 * has been retrieved and hydrated (`cloudSyncStatus === 'ready'`). Never
 * permit autosave while `'idle'`, `'loading'`, or `'error'` — otherwise local
 * defaults would overwrite existing Neon cloud tax data.
 */
export function canScheduleCloudAutosave(
  authMode: 'GUEST' | 'GOOGLE' | null,
  cloudSyncStatus: CloudSyncStatus
): boolean {
  return authMode === 'GOOGLE' && cloudSyncStatus === 'ready';
}

/**
 * Retrieves and hydrates an authenticated user's cloud workspace safely.
 * On retrieval failure, preserves `'error'` sync state (`cloudSyncStatus === 'error'`)
 * with `cloudWorkspaceLoaded === false` equivalent so debounced autosave stays paused.
 */
export async function syncAuthenticatedCloudWorkspace(
  user: UserProfile,
  assessmentYear: string,
  callbacks: CloudWorkspaceSyncCallbacks
): Promise<boolean> {
  const stillActive = () => (callbacks.isActive ? callbacks.isActive() : true);
  if (!stillActive()) return false;

  callbacks.setUser(user);
  callbacks.setAuthMode('GOOGLE');
  callbacks.setCloudSyncStatus('loading');
  callbacks.setCloudSyncError(null);

  try {
    const workspaceRes: CloudWorkspaceResponse = await SessionService.fetchCloudWorkspace(
      assessmentYear
    );
    if (!stillActive()) return false;

    // Hydrate retrieved cloud workspace BEFORE transitioning to 'ready'
    callbacks.hydrateCloudWorkspace(workspaceRes.workspace, user);
    callbacks.setCloudSyncStatus('ready');
    callbacks.setCloudSyncError(null);
    return true;
  } catch (err: any) {
    if (!stillActive()) return false;
    const message =
      err?.message ||
      'Unable to load your saved cloud workspace. Auto-save is paused to protect your records.';
    callbacks.setUser(user);
    callbacks.setAuthMode('GOOGLE');
    callbacks.setCloudSyncStatus('error');
    callbacks.setCloudSyncError(message);
    return false;
  }
}

/**
 * Coordinated debounced autosave controller. Re-validates live sync & auth
 * status when the timer fires so late/stale timers can never flush over cloud state.
 */
export function createDebouncedCloudAutosaveController(options: {
  delayMs?: number;
  assessmentYear: string;
  getAuthMode: () => 'GUEST' | 'GOOGLE' | null;
  getCloudSyncStatus: () => CloudSyncStatus;
  getPayload: () => CloudWorkspaceSnapshot;
  onSaveError?: (message: string) => void;
}) {
  const delayMs = options.delayMs ?? 1000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    cancel();
    if (disposed) return;
    if (!canScheduleCloudAutosave(options.getAuthMode(), options.getCloudSyncStatus())) {
      return;
    }

    timer = setTimeout(async () => {
      timer = null;
      if (disposed) return;
      if (!canScheduleCloudAutosave(options.getAuthMode(), options.getCloudSyncStatus())) {
        return;
      }

      try {
        await SessionService.saveCloudWorkspace(options.getPayload(), options.assessmentYear);
      } catch (err: any) {
        options.onSaveError?.(err?.message || 'Cloud workspace auto-save deferred.');
      }
    }, delayMs);
  };

  const dispose = () => {
    disposed = true;
    cancel();
  };

  return { schedule, cancel, dispose };
}
