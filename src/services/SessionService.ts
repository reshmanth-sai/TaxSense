import { apiFetch, setClientCsrfToken } from './apiClient';
import { getLogoutStatus, setLogoutStatus } from './logoutState';
import type { UserProfile } from '../store/useTaxStore';

export interface ServerSessionState {
  authenticated: boolean;
  authMode: 'GUEST' | 'GOOGLE' | null;
  user: UserProfile | null;
  csrfToken: string | null;
  expiresAt?: string;
}

export interface CloudWorkspaceResponse {
  assessmentYear: string;
  workspace: Record<string, any> | null;
  updatedAt: string | null;
  version: number | null;
}

/** Another tab or device saved first (HTTP 409). */
export class CloudWorkspaceConflictError extends Error {
  constructor(message = 'Your tax data was changed in another tab or device.') {
    super(message);
    this.name = 'CloudWorkspaceConflictError';
  }
}

// Last version this tab loaded or saved, per assessment year; sent with every save.
const knownVersions = new Map<string, number | null>();

export const SESSION_EXPIRED_MESSAGE = 'Your sign-in has expired. Sign in again to save your work.';

export const LOGOUT_TIMEOUT_MS = 15_000;
let logoutInFlight: Promise<void> | null = null;

/** Resolves only when the server confirmed the sign-out (2xx). */
async function requestLogout(): Promise<void> {
  const signal = AbortSignal.timeout(LOGOUT_TIMEOUT_MS);
  const post = () => apiFetch('/api/auth/logout', { method: 'POST', signal });
  let res = await post();
  let body = await res.json().catch(() => ({}));
  if (res.status === 403 && body.code === 'CSRF_INVALID') {
    // Plain fetch: apiFetch is blocked while signing out. Only the token is read; no account is restored.
    const session = await fetch('/api/session', { credentials: 'same-origin', signal });
    if (!session.ok) throw new Error(`Session check failed (${session.status})`);
    setClientCsrfToken((await session.json()).csrfToken ?? null);
    res = await post();
    body = await res.json().catch(() => ({}));
  }
  if (!res.ok) throw new Error(body.error || `Sign-out failed (${res.status})`);
}

async function workspaceFetch(assessmentYear: string, init: RequestInit, fallback: string): Promise<CloudWorkspaceResponse> {
  const res = await apiFetch(`/api/workspace?ay=${encodeURIComponent(assessmentYear)}`, {
    ...init,
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new Error('Could not reach the server. Check your connection and try again.');
  });
  if (res.status === 401) throw new Error(SESSION_EXPIRED_MESSAGE);
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    if (res.status === 409) throw new CloudWorkspaceConflictError(errBody.error);
    throw new Error(errBody.error || `${fallback} (${res.status})`);
  }
  const data = (await res.json()) as CloudWorkspaceResponse;
  if (data.version !== undefined) knownVersions.set(assessmentYear, data.version ?? null);
  return data;
}

export class SessionService {
  static async fetchSession(): Promise<ServerSessionState> {
    const res = await apiFetch('/api/session', { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Session check failed (${res.status})`);
    }
    const data = (await res.json()) as ServerSessionState;
    setClientCsrfToken(data.csrfToken ?? null);
    return data;
  }

  static async startGuestSession(): Promise<ServerSessionState> {
    const res = await apiFetch('/api/session/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Unable to start guest session (${res.status})`);
    }
    const data = (await res.json()) as ServerSessionState;
    setClientCsrfToken(data.csrfToken ?? null);
    return data;
  }

  static async fetchOidcNonce(): Promise<{ nonce: string; expiresAt: string }> {
    const res = await apiFetch('/api/auth/nonce', { method: 'GET' });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Unable to initialize Google sign-in (${res.status})`);
    }
    return res.json();
  }

  static async authenticateWithGoogle(credential: string): Promise<ServerSessionState> {
    const res = await apiFetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Google authentication failed (${res.status})`);
    }
    const data = (await res.json()) as ServerSessionState;
    setClientCsrfToken(data.csrfToken ?? null);
    return data;
  }

  /**
   * Rejects unless the server confirmed the sign-out. Until then the sign-out
   * stays marked as unresolved, which blocks apiFetch and makes App ask for a retry.
   */
  static logoutSession(): Promise<void> {
    logoutInFlight ??= (async () => {
      // An earlier failure stays visible while it is retried.
      if (getLogoutStatus() === 'idle') setLogoutStatus('pending');
      try {
        await requestLogout();
        setClientCsrfToken(null);
        setLogoutStatus('idle');
      } catch (err) {
        setLogoutStatus('failed');
        throw err;
      } finally {
        logoutInFlight = null;
      }
    })();
    return logoutInFlight;
  }

  static async fetchCloudWorkspace(assessmentYear = '2026-27'): Promise<CloudWorkspaceResponse> {
    return workspaceFetch(assessmentYear, { method: 'GET' }, 'Failed to load cloud workspace');
  }

  static async saveCloudWorkspace(
    workspace: Record<string, any>,
    assessmentYear = '2026-27'
  ): Promise<CloudWorkspaceResponse> {
    const body = JSON.stringify({
      assessmentYear,
      workspace,
      ...(knownVersions.has(assessmentYear) && { expectedVersion: knownVersions.get(assessmentYear) }),
    });
    return workspaceFetch(
      assessmentYear,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        // Lets the save finish after the tab closes. Browsers reject keepalive bodies over 64 KB.
        keepalive: new Blob([body]).size < 60_000,
      },
      'Failed to save cloud workspace'
    );
  }

  /** Removes the account, its sign-ins on every device and all saved tax data. Resolves only when the server confirmed it. */
  static async deleteAccount(): Promise<void> {
    const res = await apiFetch('/api/account', { method: 'DELETE', signal: AbortSignal.timeout(30_000) }).catch(() => {
      throw new Error('We could not confirm that your account was deleted. Check your connection and try again.');
    });
    if (res.status === 401) throw new Error('You are no longer signed in. Sign in again if you still want to delete your account.');
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Failed to delete your account (${res.status})`);
    }
  }

  static async deleteCloudWorkspace(assessmentYear = '2026-27'): Promise<void> {
    const res = await apiFetch(`/api/workspace?ay=${encodeURIComponent(assessmentYear)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Failed to delete cloud workspace (${res.status})`);
    }
  }
}
