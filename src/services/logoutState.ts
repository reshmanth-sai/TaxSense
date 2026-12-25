/**
 * Remembers a sign-out the server has not confirmed yet. Kept in localStorage
 * so it survives a reload and reaches other tabs. Holds no personal data.
 * 'pending': request running. 'failed': not confirmed, the user must retry.
 */
export const LOGOUT_PENDING_STORAGE_KEY = 'taxsense_logout_pending';

export type LogoutStatus = 'idle' | 'pending' | 'failed';

const listeners = new Set<() => void>();
// Used only while localStorage is blocked or full.
let memoryStatus: LogoutStatus = 'idle';

const notify = () => listeners.forEach((listener) => listener());

export function getLogoutStatus(): LogoutStatus {
  try {
    const raw = localStorage.getItem(LOGOUT_PENDING_STORAGE_KEY);
    if (raw) return raw === 'pending' ? 'pending' : 'failed';
  } catch {
    // Fall through to memory.
  }
  return memoryStatus;
}

export const isLogoutUnresolved = (): boolean => getLogoutStatus() !== 'idle';

export function setLogoutStatus(status: LogoutStatus): void {
  memoryStatus = 'idle';
  try {
    if (status === 'idle') localStorage.removeItem(LOGOUT_PENDING_STORAGE_KEY);
    else localStorage.setItem(LOGOUT_PENDING_STORAGE_KEY, status);
  } catch {
    memoryStatus = status;
  }
  notify();
}

/** Also fires when another tab changes the status (storage events never fire in the tab that wrote). */
export function subscribeLogoutStatus(listener: () => void): () => void {
  // key is null when the whole storage was cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOGOUT_PENDING_STORAGE_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}
