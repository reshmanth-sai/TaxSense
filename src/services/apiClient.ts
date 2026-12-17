import { isLogoutUnresolved } from './logoutState';

const CSRF_COOKIE_NAME = 'taxsense_csrf';
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let inMemoryCsrfToken: string | null = null;

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}

export function setClientCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function getClientCsrfToken(): string | null {
  return inMemoryCsrfToken || readCookieValue(CSRF_COOKIE_NAME);
}

/**
 * Security-hardened fetch wrapper enforcing same-origin cookies and
 * attaching the session-bound X-CSRF-Token header on state-changing requests.
 * While a sign-out is unresolved, only the sign-out request itself may go out.
 */
export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  if (isLogoutUnresolved() && !(method === 'POST' && input === '/api/auth/logout')) {
    throw new Error('Sign-out has not finished. Finish signing out first.');
  }
  const headers = new Headers(init.headers);

  if (STATE_CHANGING_METHODS.has(method)) {
    const csrfToken = getClientCsrfToken();
    if (csrfToken && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrfToken);
    }
  }

  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
}
