import { apiFetch, setClientCsrfToken } from './apiClient';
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
}

export const SESSION_EXPIRED_MESSAGE = 'Your sign-in has expired. Sign in again to save your work.';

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
    throw new Error(errBody.error || `${fallback} (${res.status})`);
  }
  return res.json();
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

  static async logoutSession(): Promise<void> {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setClientCsrfToken(null);
    }
  }

  static async fetchCloudWorkspace(assessmentYear = '2026-27'): Promise<CloudWorkspaceResponse> {
    return workspaceFetch(assessmentYear, { method: 'GET' }, 'Failed to load cloud workspace');
  }

  static async saveCloudWorkspace(
    workspace: Record<string, any>,
    assessmentYear = '2026-27'
  ): Promise<CloudWorkspaceResponse> {
    return workspaceFetch(
      assessmentYear,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assessmentYear, workspace }),
      },
      'Failed to save cloud workspace'
    );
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
