import crypto from 'node:crypto';
import { AuthRepository } from '../db/authRepository.js';
import { DatabaseNotConfiguredError, DatabaseUnavailableError } from '../db/neonClient.js';
import { isGuestSessionRevokedInStore, RateLimitUnavailableError, revokeGuestSessionInStore } from '../rateLimit.js';
import { MinimalHeaderRequest, MinimalHeaderResponse } from './origin.js';

export const SESSION_COOKIE_NAME = 'taxsense_session';
export const CSRF_COOKIE_NAME = 'taxsense_csrf';
export const OIDC_NONCE_COOKIE_NAME = 'taxsense_oidc_nonce';

// Longer than the browser's 30-minute idle limit plus its 10-minute renewal gap (useGuestIdleTimeout.ts).
export const GUEST_SESSION_TTL_SECONDS = 45 * 60;
export const USER_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const OIDC_NONCE_TTL_SECONDS = 10 * 60; // 10 minutes

interface GuestCookiePayload {
  v: 1;
  k: 'guest';
  sid: string;
  iat: number;
  exp: number;
}

interface UserCookiePayload {
  v: 1;
  k: 'user';
  sid: string;
  uid: string;
  tok: string;
  iat: number;
  exp: number;
}

type SessionCookiePayload = GuestCookiePayload | UserCookiePayload;

export interface AuthenticatedUserSession {
  kind: 'user';
  sid: string;
  userId: string;
  user: {
    uid: string;
    name: string;
    email: string;
    photoURL: string | null;
    providerId: 'google.com';
  };
  exp: number;
}

export interface GuestSession {
  kind: 'guest';
  sid: string;
  exp: number;
}

export type VerifiedSession = AuthenticatedUserSession | GuestSession;

export class SessionConfigError extends Error {
  readonly status = 503;

  constructor(message = 'Session signing key is not configured.') {
    super(message);
    this.name = 'SessionConfigError';
  }
}

export function isSessionSecretConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const secret = env.SESSION_SECRET?.trim() || '';
  return secret.length >= 32;
}

export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.SESSION_SECRET?.trim() || '';
  if (secret.length < 32) {
    throw new SessionConfigError('SESSION_SECRET must be configured and at least 32 characters long.');
  }
  return secret;
}

export function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'string') return out;

  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function hmacSha256Base64Url(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signPayload(payload: SessionCookiePayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacSha256Base64Url(secret, `sess:${encoded}`);
  return `v1.${encoded}.${sig}`;
}

export function verifySignedCookiePayload(
  token: string | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): SessionCookiePayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = hmacSha256Base64Url(secret, `sess:${encoded}`);
  if (!timingSafeEqualStrings(sig, expectedSig)) return null;

  let parsed: any;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!parsed || parsed.v !== 1 || typeof parsed.sid !== 'string' || !parsed.sid) {
    return null;
  }
  if (typeof parsed.exp !== 'number' || typeof parsed.iat !== 'number') {
    return null;
  }
  if (parsed.exp <= nowSec) {
    return null;
  }

  if (parsed.k === 'guest') {
    return parsed as GuestCookiePayload;
  }
  if (parsed.k === 'user' && typeof parsed.uid === 'string' && parsed.uid && typeof parsed.tok === 'string' && parsed.tok) {
    return parsed as UserCookiePayload;
  }
  return null;
}

export function createCsrfToken(sid: string, env: NodeJS.ProcessEnv = process.env): string {
  const secret = getSessionSecret(env);
  const nonce = crypto.randomBytes(16).toString('base64url');
  const sig = hmacSha256Base64Url(secret, `csrf:${sid}:${nonce}`);
  return `${nonce}.${sig}`;
}

export function verifyCsrfTokenValue(
  headerToken: string | undefined,
  cookieToken: string | undefined,
  sid: string,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!headerToken || !cookieToken) return false;
  if (!timingSafeEqualStrings(headerToken, cookieToken)) return false;

  const parts = headerToken.split('.');
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig) return false;

  const secret = getSessionSecret(env);
  const expectedSig = hmacSha256Base64Url(secret, `csrf:${sid}:${nonce}`);
  return timingSafeEqualStrings(sig, expectedSig);
}

function shouldSetSecureCookie(req: MinimalHeaderRequest, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production' || Boolean(env.VERCEL)) {
    return true;
  }
  const proto = req.headers['x-forwarded-proto'];
  const val = Array.isArray(proto) ? proto[0] : proto;
  return val === 'https';
}

const mockCookieBucketMap = new WeakMap<object, string[]>();

function appendSetCookie(res: MinimalHeaderResponse & { getHeader?: (name: string) => unknown }, cookieStr: string): void {
  if (typeof res.getHeader === 'function') {
    const existing = res.getHeader('Set-Cookie');
    if (Array.isArray(existing)) {
      res.setHeader('Set-Cookie', [...existing, cookieStr] as unknown as string);
      return;
    }
    if (typeof existing === 'string' && existing.length > 0) {
      res.setHeader('Set-Cookie', [existing, cookieStr] as unknown as string);
      return;
    }
  } else {
    const list = mockCookieBucketMap.get(res) || [];
    list.push(cookieStr);
    mockCookieBucketMap.set(res, list);
    res.setHeader('Set-Cookie', [...list] as unknown as string);
    return;
  }

  res.setHeader('Set-Cookie', [cookieStr] as unknown as string);
}

export function setGuestSessionCookies(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  env: NodeJS.ProcessEnv = process.env,
  renew?: { sid: string; csrfToken: string }
): { sid: string; csrfToken: string; exp: number } {
  const secret = getSessionSecret(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + GUEST_SESSION_TTL_SECONDS;
  const sid = renew?.sid ?? crypto.randomUUID();

  const signedSession = signPayload({ v: 1, k: 'guest', sid, iat: nowSec, exp }, secret);
  const csrfToken = renew?.csrfToken ?? createCsrfToken(sid, env);
  const secureAttr = shouldSetSecureCookie(req, env) ? '; Secure' : '';

  appendSetCookie(
    res,
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(signedSession)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${GUEST_SESSION_TTL_SECONDS}${secureAttr}`
  );
  appendSetCookie(
    res,
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=${GUEST_SESSION_TTL_SECONDS}${secureAttr}`
  );

  return { sid, csrfToken, exp };
}

export function setAuthenticatedSessionCookies(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  params: { sessionId: string; userId: string; rawTokenSecret: string },
  env: NodeJS.ProcessEnv = process.env
): { csrfToken: string; exp: number } {
  const secret = getSessionSecret(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + USER_SESSION_TTL_SECONDS;

  const signedSession = signPayload(
    {
      v: 1,
      k: 'user',
      sid: params.sessionId,
      uid: params.userId,
      tok: params.rawTokenSecret,
      iat: nowSec,
      exp,
    },
    secret
  );
  const csrfToken = createCsrfToken(params.sessionId, env);
  const secureAttr = shouldSetSecureCookie(req, env) ? '; Secure' : '';

  appendSetCookie(
    res,
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(signedSession)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${USER_SESSION_TTL_SECONDS}${secureAttr}`
  );
  appendSetCookie(
    res,
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=${USER_SESSION_TTL_SECONDS}${secureAttr}`
  );

  return { csrfToken, exp };
}

export function clearSessionCookies(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  env: NodeJS.ProcessEnv = process.env
): void {
  const secureAttr = shouldSetSecureCookie(req, env) ? '; Secure' : '';
  appendSetCookie(res, `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureAttr}`);
  appendSetCookie(res, `${CSRF_COOKIE_NAME}=; Path=/; SameSite=Lax; Max-Age=0${secureAttr}`);
}

export function setOidcNonceCookie(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  nonceHash: string,
  env: NodeJS.ProcessEnv = process.env
): { exp: number } {
  const secret = getSessionSecret(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + OIDC_NONCE_TTL_SECONDS;
  const payload = { v: 1, k: 'oidc_nonce', nh: nonceHash, exp };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacSha256Base64Url(secret, `nonce:${encoded}`);
  const signedToken = `v1.${encoded}.${sig}`;
  const secureAttr = shouldSetSecureCookie(req, env) ? '; Secure' : '';

  appendSetCookie(
    res,
    `${OIDC_NONCE_COOKIE_NAME}=${encodeURIComponent(signedToken)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${OIDC_NONCE_TTL_SECONDS}${secureAttr}`
  );
  return { exp };
}

export function verifyOidcNonceCookie(
  req: MinimalHeaderRequest,
  env: NodeJS.ProcessEnv = process.env,
  nowSec = Math.floor(Date.now() / 1000)
): { nonceHash: string; exp: number } | null {
  const secret = getSessionSecret(env);
  const cookies = parseCookies(req.headers['cookie']);
  const token = cookies[OIDC_NONCE_COOKIE_NAME];
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = hmacSha256Base64Url(secret, `nonce:${encoded}`);
  if (!timingSafeEqualStrings(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (
      !parsed ||
      parsed.v !== 1 ||
      parsed.k !== 'oidc_nonce' ||
      typeof parsed.nh !== 'string' ||
      !parsed.nh ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return { nonceHash: parsed.nh, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function clearOidcNonceCookie(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  env: NodeJS.ProcessEnv = process.env
): void {
  const secureAttr = shouldSetSecureCookie(req, env) ? '; Secure' : '';
  appendSetCookie(res, `${OIDC_NONCE_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureAttr}`);
}

export async function resolveVerifiedSession(
  req: MinimalHeaderRequest,
  options?: {
    authRepo?: AuthRepository;
    env?: NodeJS.ProcessEnv;
    now?: Date;
  }
): Promise<VerifiedSession | null> {
  const env = options?.env ?? process.env;
  const cookies = parseCookies(req.headers['cookie']);
  const rawSession = cookies[SESSION_COOKIE_NAME];
  if (!rawSession) return null;

  const secret = getSessionSecret(env);
  const nowDate = options?.now ?? new Date();
  const payload = verifySignedCookiePayload(rawSession, secret, Math.floor(nowDate.getTime() / 1000));
  if (!payload) return null;

  if (payload.k === 'guest') {
    const revoked = await isGuestSessionRevokedInStore(payload.sid);
    if (revoked) return null;
    return {
      kind: 'guest',
      sid: payload.sid,
      exp: payload.exp,
    };
  }

  const repo = options?.authRepo ?? new AuthRepository();
  const active = await repo.findActiveUserSession(hashOpaqueToken(payload.tok));
  if (!active || active.sessionId !== payload.sid || active.userId !== payload.uid) {
    return null;
  }

  return {
    kind: 'user',
    sid: active.sessionId,
    userId: active.userId,
    user: {
      uid: active.user.id,
      name: active.user.display_name || active.user.email.split('@')[0] || 'TaxSense User',
      email: active.user.email,
      photoURL: active.user.avatar_url,
      providerId: 'google.com',
    },
    exp: payload.exp,
  };
}

export function requireCsrfHeader(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  session: VerifiedSession,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const cookies = parseCookies(req.headers['cookie']);
  const cookieCsrf = cookies[CSRF_COOKIE_NAME];
  const headerRaw = req.headers['x-csrf-token'];
  const headerCsrf = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;

  if (!verifyCsrfTokenValue(headerCsrf, cookieCsrf, session.sid, env)) {
    res.status(403).json({
      error: 'Invalid or missing CSRF token.',
      code: 'CSRF_INVALID',
      status: 403,
    });
    return true;
  }
  return false;
}

/** Returns false when a user session row was not revoked (already gone, or hidden by a missing RLS context). */
export async function revokeResolvedSession(
  session: VerifiedSession,
  options?: { authRepo?: AuthRepository }
): Promise<boolean> {
  if (session.kind === 'guest') {
    // Full length: another tab may have just renewed this session past the expiry seen here.
    await revokeGuestSessionInStore(session.sid, GUEST_SESSION_TTL_SECONDS);
    return true;
  }
  const repo = options?.authRepo ?? new AuthRepository();
  return repo.revokeSessionById(session.sid, session.userId);
}

export function handleSecurityErrorResponse(res: MinimalHeaderResponse, err: unknown): boolean {
  if (
    err instanceof SessionConfigError ||
    err instanceof DatabaseNotConfiguredError ||
    err instanceof DatabaseUnavailableError ||
    err instanceof RateLimitUnavailableError
  ) {
    res.status(503).json({
      error: 'Authentication or security infrastructure is unavailable.',
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
    });
    return true;
  }
  return false;
}
