import { maskPan } from '../../services/maskPan';
import { CloudWorkspaceConflictError, SessionService, type CloudWorkspaceResponse } from './SessionService';
import {
  defaultChatHistory,
  defaultConfirmedDeductions,
  defaultIncomeProfile,
  defaultUploadedFiles,
  demoTaxProfiles,
  emptyTaxProfiles,
  type ConfirmedDeductions,
  type IncomeProfile,
  type UserProfile,
} from '../store/useTaxStore';

export type CloudSyncStatus = 'idle' | 'loading' | 'ready' | 'conflict' | 'error';

export interface CloudWorkspaceSyncCallbacks {
  getLocalState: () => CloudWorkspaceSnapshot & {
    authMode: 'GUEST' | 'GOOGLE' | null;
    user: UserProfile | null;
  };
  onConflict: (cloud: CloudWorkspaceResponse) => void;
  hydrateCloudWorkspace: (workspace: Record<string, any> | null, user: UserProfile) => void;
  setUser: (user: UserProfile | null) => void;
  setAuthMode: (mode: 'GUEST' | 'GOOGLE' | null) => void;
  setCloudSyncStatus: (status: CloudSyncStatus) => void;
  setCloudSyncError: (error: string | null) => void;
  isActive?: () => boolean;
}

export interface CloudWorkspaceSnapshot {
  incomeProfile: IncomeProfile;
  confirmedDeductions: ConfirmedDeductions;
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
 * permit autosave while `'idle'`, `'loading'`, `'conflict'` or `'error'` — otherwise local
 * defaults would overwrite existing Neon cloud tax data.
 */
export function canScheduleCloudAutosave(
  authMode: 'GUEST' | 'GOOGLE' | null,
  cloudSyncStatus: CloudSyncStatus
): boolean {
  return authMode === 'GOOGLE' && cloudSyncStatus === 'ready';
}

// Must match MAX_CHAT_HISTORY_ITEMS in services/db/authRepository.ts.
const MAX_CHAT_HISTORY_ITEMS = 100;
// Must match validateChatMessage character limit in services/db/authRepository.ts.
const MAX_CHAT_MESSAGE_CHARS = 16_000;

// K11-FU1: lots are rebuilt from the trades on load (useTaxStore.hydrateCloudWorkspace), so they are
// not saved. That roughly doubles the broker statement size that fits in the 512 KB save limit.
function withoutLots<T>(profile: T): T {
  const summary = (profile as any)?.capitalGainsSummary;
  if (!summary?.lots) return profile;
  const { lots: _lots, ...rest } = summary;
  return { ...profile, capitalGainsSummary: rest };
}

// What the AI is sent (ConversationMemory.MAX_HISTORY). Keeps several people's chats inside the 512 KB save limit.
const MAX_INACTIVE_PROFILE_CHAT_ITEMS = 30;

const trimmedChat = (chat: unknown, limit: number) =>
  Array.isArray(chat)
    ? chat.slice(-limit).map((msg) => ({
        role: msg?.role,
        content: typeof msg?.content === 'string' ? msg.content.slice(0, MAX_CHAT_MESSAGE_CHARS) : msg?.content,
      }))
    : [];

function profileSnapshot(profile: any, activeProfileId: string) {
  if (!profile?.incomeProfile) return profile;
  const { chatHistory, ...rest } = profile;
  return {
    ...rest,
    incomeProfile: withoutLots(profile.incomeProfile),
    // The active person's chat is the top-level chatHistory.
    ...(chatHistory &&
      profile.id !== activeProfileId && { chatHistory: trimmedChat(chatHistory, MAX_INACTIVE_PROFILE_CHAT_ITEMS) }),
  };
}

export function workspaceSnapshot(state: CloudWorkspaceSnapshot): CloudWorkspaceSnapshot {
  const snapshot = {
    incomeProfile: withoutLots(state.incomeProfile),
    confirmedDeductions: state.confirmedDeductions,
    chatHistory: trimmedChat(state.chatHistory, MAX_CHAT_HISTORY_ITEMS),
    formType: state.formType,
    multiHouse: state.multiHouse,
    foreignAssets: state.foreignAssets,
    filingHistory: state.filingHistory,
    uploadedFiles: state.uploadedFiles,
    taxProfiles: Array.isArray(state.taxProfiles)
      ? state.taxProfiles.map((p) => profileSnapshot(p, state.activeProfileId))
      : state.taxProfiles,
    activeProfileId: state.activeProfileId,
  };
  // The server masks too; doing it here keeps the PAN off the network and lets the two copies compare as equal.
  return JSON.parse(JSON.stringify(snapshot, maskPan));
}

// Key order is not preserved by jsonb, and undefined values do not survive JSON.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
      : v
  );
}

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** True when the workspace holds anything beyond the app's own defaults or demo data. */
export function hasWork(workspace: Record<string, any> | null): boolean {
  if (!workspace) return false;
  const { incomeProfile, confirmedDeductions, chatHistory, filingHistory, uploadedFiles, taxProfiles } = workspace;
  const isDefaultProfile = (profile: unknown) =>
    [...emptyTaxProfiles, ...demoTaxProfiles].some((known) => same(profile, known));
  return (
    workspace.formType === 'ITR-2' ||
    Boolean(workspace.multiHouse || workspace.foreignAssets) ||
    !same({ ...defaultIncomeProfile, ...incomeProfile }, defaultIncomeProfile) ||
    !same({ ...defaultConfirmedDeductions, ...confirmedDeductions }, defaultConfirmedDeductions) ||
    Boolean(chatHistory?.length && !same(chatHistory, defaultChatHistory)) ||
    Boolean(filingHistory?.length) ||
    Boolean(uploadedFiles?.length && !same(uploadedFiles, defaultUploadedFiles)) ||
    Boolean(taxProfiles?.some((profile: unknown) => !isDefaultProfile(profile)))
  );
}

export type SignInDecision = 'load' | 'carry-over' | 'ask' | 'already-saved';

export function decideSignInWorkspace(
  local: CloudWorkspaceSnapshot,
  cloud: Record<string, any> | null
): SignInDecision {
  if (!hasWork(local)) return 'load';
  if (!hasWork(cloud)) return 'carry-over';
  return same(local, cloud) ? 'already-saved' : 'ask';
}

export type CloudSyncOutcome = 'loaded' | 'saved' | 'conflict' | 'error' | 'superseded';

/**
 * Joins the on-screen workspace with the signed-in user's cloud workspace.
 * The guest copy is deleted (by setAuthMode('GOOGLE') / hydrateCloudWorkspace) only
 * after the server has confirmed a save, or after the user chose 'account'.
 * `choice` is the user's answer to an earlier 'conflict' outcome.
 */
export async function syncAuthenticatedCloudWorkspace(
  user: UserProfile,
  assessmentYear: string,
  callbacks: CloudWorkspaceSyncCallbacks,
  choice?: 'local' | 'account'
): Promise<CloudSyncOutcome> {
  const stillActive = () => (callbacks.isActive ? callbacks.isActive() : true);
  const localWork = () => workspaceSnapshot(callbacks.getLocalState());
  if (!stillActive()) return 'superseded';

  callbacks.setCloudSyncStatus('loading');
  callbacks.setCloudSyncError(null);

  const before = callbacks.getLocalState();
  if (before.authMode === 'GOOGLE' && before.user && before.user.uid !== user.uid) {
    // Another account's data is on screen: never carry it into this one.
    callbacks.hydrateCloudWorkspace(null, user);
  } else {
    callbacks.setUser(user);
    // Staying in GUEST mode is what keeps the guest copy in session storage.
    if (before.authMode !== 'GOOGLE') callbacks.setAuthMode(hasWork(localWork()) ? 'GUEST' : 'GOOGLE');
  }

  const finish = (outcome: 'loaded' | 'saved') => {
    callbacks.setCloudSyncStatus('ready');
    return outcome;
  };

  try {
    if (choice !== 'local') {
      const cloud = await SessionService.fetchCloudWorkspace(assessmentYear);
      if (!stillActive()) return 'superseded';

      const decision = choice === 'account' ? 'load' : decideSignInWorkspace(localWork(), cloud.workspace);
      if (decision === 'load') {
        callbacks.hydrateCloudWorkspace(cloud.workspace, user);
        return finish('loaded');
      }
      if (decision === 'ask') {
        callbacks.onConflict(cloud);
        callbacks.setCloudSyncStatus('conflict');
        return 'conflict';
      }
      if (decision === 'already-saved') {
        callbacks.setAuthMode('GOOGLE');
        return finish('saved');
      }
    }

    let sent: CloudWorkspaceSnapshot;
    do {
      sent = localWork();
      await SessionService.saveCloudWorkspace(sent, assessmentYear);
      if (!stillActive()) return 'superseded';
    } while (!same(sent, localWork())); // edited during the save: confirm that too before deleting the copy
    callbacks.setAuthMode('GOOGLE');
    return finish('saved');
  } catch (err: any) {
    if (!stillActive()) return 'superseded';
    const reason =
      err?.message ||
      'Unable to load your saved cloud workspace. Auto-save is paused to protect your records.';
    callbacks.setCloudSyncStatus('error');
    callbacks.setCloudSyncError(
      hasWork(localWork()) ? `Your work from this session is not saved to your account yet. ${reason}` : reason
    );
    return 'error';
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
  onSaveSuccess?: () => void;
  /** Another tab or device saved first; the caller re-syncs instead of overwriting. */
  onConflict?: () => void;
}) {
  const delayMs = options.delayMs ?? 1000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let latestSave = 0;
  let inFlight: Promise<void> = Promise.resolve();

  const cancel = () => {
    latestSave++; // a save still in flight no longer describes what is on screen
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const save = () => {
    timer = null;
    const thisSave = latestSave;
    const previous = inFlight;
    inFlight = (async () => {
      await previous; // one save at a time, so an older one can never land last
      if (disposed || thisSave !== latestSave) return;
      if (!canScheduleCloudAutosave(options.getAuthMode(), options.getCloudSyncStatus())) return;
      try {
        await SessionService.saveCloudWorkspace(options.getPayload(), options.assessmentYear);
        if (thisSave === latestSave) options.onSaveSuccess?.();
      } catch (err: any) {
        if (thisSave !== latestSave) return;
        if (err instanceof CloudWorkspaceConflictError && options.onConflict) options.onConflict();
        else options.onSaveError?.(err?.message || 'Cloud workspace auto-save deferred.');
      }
    })().catch(() => {});
  };

  const schedule = () => {
    cancel();
    if (disposed) return;
    if (!canScheduleCloudAutosave(options.getAuthMode(), options.getCloudSyncStatus())) {
      return;
    }
    timer = setTimeout(save, delayMs);
  };

  /** Sends a waiting save now, because the page may be about to close. */
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    save();
  };

  const dispose = () => {
    disposed = true;
    cancel();
  };

  const idle = (): Promise<void> => inFlight;

  return { schedule, flush, cancel, dispose, idle };
}

/**
 * Deletes the signed-in user's saved cloud workspace without letting autosave
 * write on-screen state back over the deletion. Never resumes autosave after a
 * successful delete.
 */
export async function deleteSavedWorkspace(deps: {
  pauseAutosave: () => void;
  resumeAutosave: () => void;
  waitForAutosave: () => Promise<void>;
  deleteRemote: () => Promise<void>;
  signOut: () => Promise<boolean>;
}): Promise<'deleted' | 'deleted-signout-pending'> {
  deps.pauseAutosave();
  await deps.waitForAutosave();
  try {
    await deps.deleteRemote();
  } catch (err) {
    deps.resumeAutosave();
    throw err;
  }
  const ok = await deps.signOut();
  return ok ? 'deleted' : 'deleted-signout-pending';
}
