import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from 'jose';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthRepository } from '../../services/db/authRepository';
import {
  DatabaseUnavailableError,
  resetDbClientForTests,
  setDbExecutorForTests,
  SqlExecutor,
} from '../../services/db/neonClient';
import {
  resetRateLimitCacheForTests,
  setRateLimitBackendForTests,
  DistributedRateLimitBackend,
} from '../../services/rateLimit';
import {
  setGoogleKeyResolverForTests,
  verifyGoogleIdToken,
} from '../../services/security/googleOidc';
import {
  clearSessionCookies,
  parseCookies,
  setAuthenticatedSessionCookies,
  setGuestSessionCookies,
} from '../../services/security/session';
import { googleAuthHandler } from '../../api/auth/google';
import { oidcNonceHandler } from '../../api/auth/nonce';
import { logoutHandler } from '../../api/auth/logout';
import { sessionHandler } from '../../api/session';
import { guestSessionHandler } from '../../api/session/guest';
import { SUPPORTED_ASSESSMENT_YEARS, workspaceHandler } from '../../api/workspace';
import { TAX_CONFIG } from '../config';
import { sanitizeWorkspacePayload, WorkspaceConflictError, WorkspaceValidationError } from '../../services/db/authRepository';
import { RateLimitUnavailableError } from '../../services/rateLimit';
import chatHandler from '../../api/chat';
import extractHandler from '../../api/extract';
import extractPdfHandler from '../../api/extract-pdf';
import { runMigrations, splitSqlStatements } from '../../db/migrate';

function createStatefulDbMock(): {
  executor: SqlExecutor;
  users: Map<string, any>;
  sessions: Map<string, any>;
  workspaces: Map<string, any>;
  transactions: { sql: string; params?: unknown[] }[][];
} {
  const users = new Map<string, any>();
  const sessions = new Map<string, any>();
  const workspaces = new Map<string, any>();
  const transactions: { sql: string; params?: unknown[] }[][] = [];

  // One statement on a user's rows, run as user `ctx` (app.user_id). Emulates RLS: other users' rows are invisible.
  function userStatement<T>(ctx: string, sql: string, params: unknown[]): T[] {
    if (sql.startsWith('UPDATE public.user_sessions') && sql.includes('SET revoked_at = NOW()')) {
      const [sessionId, userId] = params as string[];
      const session = sessions.get(sessionId);
      if (!session || session.user_id !== userId || session.user_id !== ctx || session.revoked_at !== null) {
        return [] as T[];
      }
      session.revoked_at = new Date().toISOString();
      return [{ id: session.id }] as T[];
    }

    const [userId, assessmentYear] = params as string[];
    const key = `${userId}:${assessmentYear}`;
    const existing = userId === ctx ? workspaces.get(key) : undefined;
    if (sql.startsWith('SELECT') && sql.includes('FROM public.tax_workspaces')) {
      return (existing ? [existing] : []) as T[];
    }
    if (sql.startsWith('DELETE FROM public.tax_workspaces')) {
      if (!existing) return [] as T[];
      workspaces.delete(key);
      return [{ id: existing.id }] as T[];
    }
    if (sql.startsWith('INSERT INTO public.tax_workspaces') || sql.startsWith('UPDATE public.tax_workspaces')) {
      if (userId !== ctx) {
        throw Object.assign(new Error('new row violates row-level security policy'), { code: '42501' });
      }
      if (sql.startsWith('UPDATE') ? !existing || existing.version !== params[3] : existing && sql.includes('DO NOTHING')) {
        return [] as T[];
      }
      const row = {
        id: existing?.id || crypto.randomUUID(),
        user_id: userId,
        assessment_year: assessmentYear,
        workspace_data: JSON.parse(String(params[2])),
        updated_at: new Date().toISOString(),
        version: existing ? existing.version + 1 : 1,
      };
      workspaces.set(key, row);
      return [row] as T[];
    }
    throw new Error(`Unexpected statement in a user context: ${sql}`);
  }

  const executor: SqlExecutor = {
    async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
      if (sql.includes('public.taxsense_login(')) {
        const [googleSub, email, displayName, avatarUrl, tokenHash, userAgentHash] = params as string[];
        let user = [...users.values()].find((u) => u.google_sub === googleSub);
        if (!user) {
          user = { id: crypto.randomUUID(), google_sub: googleSub };
          users.set(user.id, user);
        }
        Object.assign(user, { email, display_name: displayName, avatar_url: avatarUrl });
        const session = {
          id: crypto.randomUUID(),
          user_id: user.id,
          token_hash: tokenHash,
          expires_at: new Date(Date.now() + 168 * 3600_000).toISOString(),
          revoked_at: null as string | null,
          user_agent_hash: userAgentHash,
        };
        sessions.set(session.id, session);
        return [
          {
            user_id: user.id,
            google_sub: user.google_sub,
            email: user.email,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
            session_id: session.id,
            expires_at: session.expires_at,
          },
        ] as T[];
      }

      if (sql.includes('public.taxsense_find_and_touch_session(')) {
        const [tokenHash] = params as string[];
        const session = [...sessions.values()].find(
          (s) => s.token_hash === tokenHash && s.revoked_at === null && new Date(s.expires_at).getTime() > Date.now()
        );
        const user = session && users.get(session.user_id);
        if (!user) return [] as T[];
        return [
          {
            session_id: session.id,
            user_id: user.id,
            expires_at: session.expires_at,
            google_sub: user.google_sub,
            email: user.email,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
          },
        ] as T[];
      }

      throw new Error(`Unexpected query outside a user context: ${sql}`);
    },
    async transaction(statements) {
      transactions.push(statements);
      const [context, statement, ...rest] = statements;
      if (!context?.sql.includes("set_config('app.user_id'") || !statement || rest.length > 0) {
        throw new Error('User statements must run right after set_config, in one transaction.');
      }
      return [[], userStatement(String(context.params?.[0]), statement.sql, statement.params ?? [])];
    },
  };

  return { executor, users, sessions, workspaces, transactions };
}

function createInMemoryRedisBackend(): DistributedRateLimitBackend {
  const counts = new Map<string, number>();
  const kv = new Map<string, string>();
  return {
    async limit(policy, identifier) {
      const k = `${policy.prefix}:${identifier}`;
      const next = (counts.get(k) || 0) + 1;
      counts.set(k, next);
      return {
        allowed: next <= policy.limit,
        limit: policy.limit,
        remaining: Math.max(0, policy.limit - next),
        resetMs: Date.now() + policy.windowSeconds * 1000,
      };
    },
    async setKey(key, value) {
      kv.set(key, value);
    },
    async getKey(key) {
      return kv.get(key) ?? null;
    },
    async consumeKey(key) {
      const existing = kv.get(key) ?? null;
      kv.delete(key);
      return existing;
    },
  };
}

function createMockRes() {
  const headers: Record<string, any> = {};
  const chunks: string[] = [];
  let flushCalled = false;
  const res: any = {
    statusCode: 200,
    headers,
    chunks,
    get flushCalled() {
      return flushCalled;
    },
    body: null,
    setHeader: vi.fn((k: string, v: any) => {
      headers[k] = v;
    }),
    getHeader: vi.fn((k: string) => headers[k]),
    flushHeaders: vi.fn(() => {
      flushCalled = true;
    }),
    write: vi.fn((chunk: string) => {
      chunks.push(chunk);
    }),
    end: vi.fn((chunk?: string) => {
      if (chunk) chunks.push(chunk);
    }),
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return {
        json: vi.fn((body: any) => {
          res.body = body;
        }),
      };
    }),
  };
  return res;
}

function extractCookiesFromSetCookie(res: any): { cookieHeader: string; csrfToken: string } {
  const setCookies = (res.headers['Set-Cookie'] || []) as string[];
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  const pairs: string[] = [];
  let csrfToken = '';

  for (const raw of list) {
    const firstPart = raw.split(';')[0];
    pairs.push(firstPart);
    if (firstPart.startsWith('taxsense_csrf=')) {
      csrfToken = decodeURIComponent(firstPart.slice('taxsense_csrf='.length));
    }
  }
  return { cookieHeader: pairs.join('; '), csrfToken };
}

describe('Phase 1 Authentication, Google OIDC, CSRF, Guest Isolation & Workspace Security', () => {
  const originalEnv = { ...process.env };
  const TEST_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
  const TEST_SECRET = '0123456789abcdef0123456789abcdef-super-secret';
  const ORIGIN = 'https://taxsense.example.in';

  let mockDb: ReturnType<typeof createStatefulDbMock>;
  let authRepo: AuthRepository;
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  let jwkSet: ReturnType<typeof createLocalJWKSet>;

  beforeEach(async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      APP_URL: ORIGIN,
      GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
      SESSION_SECRET: TEST_SECRET,
      UPSTASH_REDIS_REST_URL: 'https://mock-upstash.example.com',
      UPSTASH_REDIS_REST_TOKEN: 'mock-token',
      DATABASE_URL: 'postgresql://mock:mock@mock/neondb?sslmode=require',
    };

    mockDb = createStatefulDbMock();
    setDbExecutorForTests(mockDb.executor);
    authRepo = new AuthRepository(mockDb.executor);
    setRateLimitBackendForTests(createInMemoryRedisBackend());

    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = 'test-key-1';
    publicJwk.alg = 'RS256';
    publicJwk.use = 'sig';
    jwkSet = createLocalJWKSet({ keys: [publicJwk] });
    setGoogleKeyResolverForTests(jwkSet);
  });

  afterEach(() => {
    setGoogleKeyResolverForTests(null);
    resetDbClientForTests();
    resetRateLimitCacheForTests();
    process.env = { ...originalEnv };
  });

  async function signGoogleToken(overrides: Record<string, any> = {}, keyOverride = privateKey) {
    const builder = new SignJWT({
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice Taxpayer',
      picture: 'https://lh3.googleusercontent.com/avatar.png',
      ...overrides,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
      .setIssuer(overrides.iss ?? 'https://accounts.google.com')
      .setAudience(overrides.aud ?? TEST_CLIENT_ID)
      .setSubject(overrides.sub ?? 'google-sub-alice-1')
      .setIssuedAt();

    if (overrides.exp !== undefined) {
      builder.setExpirationTime(overrides.exp);
    } else {
      builder.setExpirationTime('10m');
    }

    return builder.sign(keyOverride);
  }

  async function issueOidcChallenge(origin = ORIGIN): Promise<{ nonce: string; cookieHeader: string }> {
    const res = createMockRes();
    await oidcNonceHandler({ method: 'GET', headers: { origin } }, res);
    expect(res.statusCode).toBe(200);
    expect(typeof res.body?.nonce).toBe('string');
    const cookies = extractCookiesFromSetCookie(res);
    return { nonce: res.body.nonce, cookieHeader: cookies.cookieHeader };
  }

  it('rejects unauthenticated requests to protected AI and workspace routes with 401', async () => {
    const reqChat: any = {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: { messages: [{ role: 'user', content: 'hi' }], context: {} },
    };
    const resChat = createMockRes();
    await chatHandler(reqChat, resChat);
    expect(resChat.statusCode).toBe(401);
    expect(resChat.flushCalled).toBe(false); // Never leaks 200 SSE headers before auth!

    const resExtract = createMockRes();
    await extractHandler({ method: 'POST', headers: { origin: ORIGIN }, body: { text: 'Form 16' } }, resExtract);
    expect(resExtract.statusCode).toBe(401);

    const resPdf = createMockRes();
    await extractPdfHandler({ method: 'POST', headers: { origin: ORIGIN }, body: { fileBase64: 'JVBERi0=' } }, resPdf);
    expect(resPdf.statusCode).toBe(401);

    const resWs = createMockRes();
    await workspaceHandler({ method: 'GET', headers: {}, query: {} }, resWs, authRepo);
    expect(resWs.statusCode).toBe(401);
  });

  it('verifies Google OIDC token claims strictly and rejects forged, expired, wrong-aud, or unverified emails', async () => {
    const attackerKeys = await generateKeyPair('RS256');
    const forgedJwt = await signGoogleToken({}, attackerKeys.privateKey);
    await expect(verifyGoogleIdToken(forgedJwt)).rejects.toThrow();

    const wrongAudJwt = await signGoogleToken({ aud: 'wrong-client.apps.googleusercontent.com' });
    await expect(verifyGoogleIdToken(wrongAudJwt)).rejects.toThrow();

    const wrongIssJwt = await signGoogleToken({ iss: 'https://evil-idp.example.com' });
    await expect(verifyGoogleIdToken(wrongIssJwt)).rejects.toThrow();

    const expiredJwt = await signGoogleToken({ exp: Math.floor(Date.now() / 1000) - 600 });
    await expect(verifyGoogleIdToken(expiredJwt)).rejects.toThrow();

    const unverifiedEmailJwt = await signGoogleToken({ email_verified: false });
    await expect(verifyGoogleIdToken(unverifiedEmailJwt)).rejects.toThrow();

    const challenge = await issueOidcChallenge();
    const resForged = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: challenge.cookieHeader },
        body: { credential: forgedJwt },
      },
      resForged,
      { authRepo }
    );
    expect(resForged.statusCode).toBe(401);
    expect(mockDb.users.size).toBe(0);
  });

  it('authenticates valid Google OIDC credential, issues HttpOnly+CSRF cookies, and isolates User A vs User B data', async () => {
    // 1. Login User A with request-bound single-use OIDC nonce
    const challengeA = await issueOidcChallenge();
    const tokenA = await signGoogleToken({
      sub: 'sub-A',
      email: 'userA@example.com',
      name: 'User A',
      nonce: challengeA.nonce,
    });
    const loginResA = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, 'user-agent': 'vitest', cookie: challengeA.cookieHeader },
        body: { credential: tokenA },
      },
      loginResA,
      { authRepo }
    );
    expect(loginResA.statusCode).toBe(200);
    expect(loginResA.body.authMode).toBe('GOOGLE');
    expect(loginResA.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
    const setCookies = loginResA.headers['Set-Cookie'] as string[];
    expect(setCookies.some((c) => c.includes('taxsense_session=') && c.includes('HttpOnly') && c.includes('SameSite=Lax') && c.includes('Secure'))).toBe(true);

    const authA = extractCookiesFromSetCookie(loginResA);

    // 2. Save User A workspace (stripping rawForm16Text cleanly)
    const putResA = createMockRes();
    await workspaceHandler(
      {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie: authA.cookieHeader, 'x-csrf-token': authA.csrfToken },
        query: { ay: '2026-27' },
        body: {
          assessmentYear: '2026-27',
          workspace: {
            incomeProfile: { grossSalary: 1800000, pan: 'AAAAA1111A' },
            rawForm16Text: 'SECRET_RAW_OCR_SHOULD_NOT_BE_STORED',
          },
        },
      },
      putResA,
      authRepo
    );
    expect(putResA.statusCode).toBe(200);
    expect(putResA.body.workspace.rawForm16Text).toBeUndefined();

    // 3. Login User B with its own fresh nonce challenge
    const challengeB = await issueOidcChallenge();
    const tokenB = await signGoogleToken({
      sub: 'sub-B',
      email: 'userB@example.com',
      name: 'User B',
      nonce: challengeB.nonce,
    });
    const loginResB = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: challengeB.cookieHeader },
        body: { credential: tokenB },
      },
      loginResB,
      { authRepo }
    );
    expect(loginResB.statusCode).toBe(200);
    const authB = extractCookiesFromSetCookie(loginResB);

    // 4. User B reads own workspace -> null (never sees User A's workspace)
    const getResB = createMockRes();
    await workspaceHandler(
      { method: 'GET', headers: { cookie: authB.cookieHeader }, query: { ay: '2026-27' } },
      getResB,
      authRepo
    );
    expect(getResB.statusCode).toBe(200);
    expect(getResB.body.workspace).toBeNull();

    // 5. User B tries passing User A's userId in query/body -> 403 rejected!
    const idorRes = createMockRes();
    await workspaceHandler(
      {
        method: 'GET',
        headers: { cookie: authB.cookieHeader },
        query: { ay: '2026-27', userId: loginResA.body.user.uid },
      },
      idorRes,
      authRepo
    );
    expect(idorRes.statusCode).toBe(403);
  });

  it('workspace PUT passes expectedVersion to the repository, answers 409 on a stale save and 400 on a bad version', async () => {
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ sub: 'sub-V', email: 'userV@example.com', name: 'User V', nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, 'user-agent': 'vitest', cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    expect(loginRes.statusCode).toBe(200);
    const auth = extractCookiesFromSetCookie(loginRes);
    const put = (body: Record<string, unknown>, repo: AuthRepository) => {
      const res = createMockRes();
      return workspaceHandler(
        { method: 'PUT', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken }, query: { ay: '2026-27' }, body: { workspace: { formType: 'ITR-1' }, ...body } },
        res,
        repo
      ).then(() => res);
    };

    const seen: unknown[] = [];
    const recording = Object.create(authRepo) as AuthRepository;
    recording.upsertUserWorkspace = async (_u, ay, data, expectedVersion) => {
      seen.push(expectedVersion);
      return { assessmentYear: ay, workspaceData: data as Record<string, unknown>, updatedAt: 'now', version: 8 };
    };
    const ok = await put({ expectedVersion: 7 }, recording);
    expect(ok.statusCode).toBe(200);
    expect(ok.body.version).toBe(8);
    await put({ expectedVersion: null }, recording);
    await put({}, recording);
    expect(seen).toEqual([7, null, undefined]);

    for (const bad of [0, -1, 1.5, '3', {}]) {
      expect((await put({ expectedVersion: bad }, recording)).statusCode).toBe(400);
    }
    expect(seen).toHaveLength(3);

    const conflicting = Object.create(authRepo) as AuthRepository;
    conflicting.upsertUserWorkspace = async () => {
      throw new WorkspaceConflictError();
    };
    const stale = await put({ expectedVersion: 1 }, conflicting);
    expect(stale.statusCode).toBe(409);
    expect(stale.body.code).toBe('WORKSPACE_CONFLICT');
  });

  it('rejects tampered, expired, and CSRF-mismatched session cookies', async () => {
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);

    // Tampered session cookie value
    const tamperedCookie = auth.cookieHeader.replace(/taxsense_session=[^;]+/, 'taxsense_session=v1.ZmFrZQ.badSig');
    const tamperedRes = createMockRes();
    await workspaceHandler(
      { method: 'GET', headers: { cookie: tamperedCookie }, query: {} },
      tamperedRes,
      authRepo
    );
    expect(tamperedRes.statusCode).toBe(401);

    // Missing CSRF header on mutation
    const missingCsrfRes = createMockRes();
    await workspaceHandler(
      {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie: auth.cookieHeader },
        body: { workspace: { formType: 'ITR-1' } },
      },
      missingCsrfRes,
      authRepo
    );
    expect(missingCsrfRes.statusCode).toBe(403);
    expect(missingCsrfRes.body.code).toBe('CSRF_INVALID');

    // Forged / mismatched CSRF token bound to another session
    const guestRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, guestRes);
    const guestAuth = extractCookiesFromSetCookie(guestRes);

    const swappedCsrfRes = createMockRes();
    await workspaceHandler(
      {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': guestAuth.csrfToken },
        body: { workspace: { formType: 'ITR-1' } },
      },
      swappedCsrfRes,
      authRepo
    );
    expect(swappedCsrfRes.statusCode).toBe(403);

    // Expired DB session row
    for (const s of mockDb.sessions.values()) {
      s.expires_at = new Date(Date.now() - 10_000).toISOString();
    }
    const expiredRes = createMockRes();
    await workspaceHandler(
      { method: 'GET', headers: { cookie: auth.cookieHeader }, query: {} },
      expiredRes,
      authRepo
    );
    expect(expiredRes.statusCode).toBe(401);
  });

  it('saves only supported assessment years, so one account cannot create a row per made-up year', async () => {
    expect(SUPPORTED_ASSESSMENT_YEARS).toContain(TAX_CONFIG.assessmentYear);
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);
    const put = async (ay: string) => {
      const res = createMockRes();
      await workspaceHandler(
        { method: 'PUT', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken }, query: { ay }, body: { workspace: { formType: 'ITR-1' } } },
        res,
        authRepo
      );
      return res.statusCode;
    };
    expect(await put('1999-00')).toBe(400);
    expect(await put('2031-32')).toBe(400);
    expect(await put(TAX_CONFIG.assessmentYear)).toBe(200);
  });

  it('a session check renews an active guest under the same id, and logout also ends the renewed cookie', async () => {
    const start = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, start);
    const guest = extractCookiesFromSetCookie(start);

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 40 * 60_000);
    try {
      const check = createMockRes();
      await sessionHandler({ method: 'GET', headers: { cookie: guest.cookieHeader } }, check, authRepo);
      expect(check.body.authMode).toBe('GUEST');
      expect(check.body.csrfToken).toBe(guest.csrfToken);
      expect(new Date(check.body.expiresAt).getTime()).toBeGreaterThan(now + 80 * 60_000);
      const renewed = extractCookiesFromSetCookie(check);

      const logout = createMockRes();
      await logoutHandler(
        { method: 'POST', headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken } },
        logout,
        authRepo
      );
      expect(logout.statusCode).toBe(200);

      const replay = createMockRes();
      await sessionHandler({ method: 'GET', headers: { cookie: renewed.cookieHeader } }, replay, authRepo);
      expect(replay.body.authMode).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('enforces strict guest isolation (cannot access /api/workspace) and revokes sessions on logout', async () => {
    // 1. Start guest session
    const guestStartRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, guestStartRes);
    expect(guestStartRes.statusCode).toBe(201);
    expect(guestStartRes.body.authMode).toBe('GUEST');
    const guest = extractCookiesFromSetCookie(guestStartRes);

    // 2. Guest cannot read or mutate cloud workspaces
    const guestWsRes = createMockRes();
    await workspaceHandler(
      { method: 'GET', headers: { cookie: guest.cookieHeader }, query: {} },
      guestWsRes,
      authRepo
    );
    expect(guestWsRes.statusCode).toBe(403);
    expect(guestWsRes.body.code).toBe('GUEST_FORBIDDEN');

    // 3. Logout revokes guest sid in Redis and clears cookies
    const guestLogoutRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken } },
      guestLogoutRes,
      authRepo
    );
    expect(guestLogoutRes.statusCode).toBe(200);
    expect(
      (guestLogoutRes.headers['Set-Cookie'] as string[]).some((c) => c.includes('Max-Age=0'))
    ).toBe(true);

    // 4. Replaying old guest cookie fails after logout
    const replayGuestRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { cookie: guest.cookieHeader } }, replayGuestRes, authRepo);
    expect(replayGuestRes.statusCode).toBe(200);
    expect(replayGuestRes.body.authMode).toBeNull();

    // 5. User logout revokes Neon session and prevents cookie reuse
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const userAuth = extractCookiesFromSetCookie(loginRes);

    const userLogoutRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: userAuth.cookieHeader, 'x-csrf-token': userAuth.csrfToken } },
      userLogoutRes,
      authRepo
    );
    expect(userLogoutRes.statusCode).toBe(200);

    const replayUserRes = createMockRes();
    await workspaceHandler(
      { method: 'GET', headers: { cookie: userAuth.cookieHeader }, query: {} },
      replayUserRes,
      authRepo
    );
    expect(replayUserRes.statusCode).toBe(401);
  });

  it('fails closed (503) when SESSION_SECRET, DATABASE_URL, or GOOGLE_CLIENT_ID is missing', async () => {
    delete process.env.SESSION_SECRET;
    const noSecretRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, noSecretRes);
    expect(noSecretRes.statusCode).toBe(503);

    process.env.SESSION_SECRET = TEST_SECRET;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.VITE_GOOGLE_CLIENT_ID;
    const token = await signGoogleToken();
    const noClientRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN }, body: { credential: token } },
      noClientRes,
      { authRepo }
    );
    expect(noClientRes.statusCode).toBe(503);

    process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
    const dbChallenge = await issueOidcChallenge();
    const boundToken = await signGoogleToken({ nonce: dbChallenge.nonce });
    setDbExecutorForTests(null);
    delete process.env.DATABASE_URL;
    const noDbRes = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: dbChallenge.cookieHeader },
        body: { credential: boundToken },
      },
      noDbRes
    );
    expect(noDbRes.statusCode).toBe(503);
  });

  it('produces valid cookie expiration metadata via helpers', () => {
    const res = createMockRes();
    const g = setGuestSessionCookies({ headers: {} }, res);
    expect(g.sid.length).toBeGreaterThan(10);

    const res2 = createMockRes();
    const u = setAuthenticatedSessionCookies(
      { headers: {} },
      res2,
      { sessionId: 'sess-1', userId: 'usr-1', rawTokenSecret: 'tok-1' }
    );
    expect(u.csrfToken).toContain('.');

    const res3 = createMockRes();
    clearSessionCookies({ headers: {} }, res3);
    expect((res3.headers['Set-Cookie'] as string[]).length).toBe(2);
    expect(parseCookies('a=1; b=hello%20world')).toEqual({ a: '1', b: 'hello world' });
  });

  it('splits and applies SQL migrations cleanly and idempotently', async () => {
    const appliedVersions = new Set<string>();
    const executedSql: string[] = [];

    const migrationDb: SqlExecutor = {
      async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
        executedSql.push(sql);
        if (sql.startsWith('SELECT version FROM schema_migrations')) {
          return [...appliedVersions].map((v) => ({ version: v })) as T[];
        }
        return [] as T[];
      },
      async transaction(statements) {
        for (const stmt of statements) {
          executedSql.push(stmt.sql);
          if (stmt.sql.startsWith('INSERT INTO schema_migrations')) appliedVersions.add(String(stmt.params![0]));
        }
        return statements.map(() => []);
      },
    };

    expect(splitSqlStatements("-- comment\nSELECT 'a;b'; CREATE TABLE x (id INT);")).toEqual([
      "SELECT 'a;b'",
      'CREATE TABLE x (id INT)',
    ]);

    const firstRun = await runMigrations(undefined, migrationDb);
    expect(firstRun.applied).toContain('001_initial_auth_and_workspaces.sql');
    expect(executedSql.some((s) => s.includes('CREATE TABLE IF NOT EXISTS user_sessions'))).toBe(true);

    const secondRun = await runMigrations(undefined, migrationDb);
    expect(appliedVersions.size).toBe(firstRun.applied.length);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toContain('001_initial_auth_and_workspaces.sql');
  });

  it('allows valid guest session with matching CSRF token through AI gate (reaches input validation rather than 401/403) and fails closed if Redis drops', async () => {
    const guestStartRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, guestStartRes);
    const guest = extractCookiesFromSetCookie(guestStartRes);

    // Valid guest + valid CSRF passes auth & rate limit, reaching payload validation (400 empty text)
    const extractRes = createMockRes();
    await extractHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken },
        body: { text: '' },
      },
      extractRes
    );
    expect(extractRes.statusCode).toBe(400);

    // Same valid guest + CSRF passes auth & rate limit on /api/chat and reaches SSE validation
    const chatRes = createMockRes();
    await chatHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken },
        body: { messages: 'bad-type', context: {} },
      } as any,
      chatRes
    );
    expect(chatRes.flushCalled).toBe(true);
    expect(chatRes.chunks.join('')).toContain('Conversation messages array is required');

    // Dropping Redis triggers fail-closed 503 BEFORE flushHeaders or extraction!
    setRateLimitBackendForTests({
      async limit() {
        throw new Error('Redis connection reset');
      },
      async setKey() {},
      async getKey() {
        throw new Error('Redis connection reset');
      },
    });
    const redisDownRes = createMockRes();
    await chatHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken },
        body: { messages: [{ role: 'user', content: 'hi' }], context: {} },
      } as any,
      redisDownRes
    );
    expect(redisDownRes.statusCode).toBe(503);
    expect(redisDownRes.flushCalled).toBe(false);
    expect(redisDownRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
  });

  it('prevents Google OIDC credential replay and Login CSRF via single-use request-bound nonce validation', async () => {
    // 1. Missing nonce cookie -> 401
    const rawToken = await signGoogleToken({ nonce: 'arbitrary-unissued-nonce' });
    const missingCookieRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN }, body: { credential: rawToken } },
      missingCookieRes,
      { authRepo }
    );
    expect(missingCookieRes.statusCode).toBe(401);
    expect(missingCookieRes.body.code).toBe('OIDC_NONCE_MISSING');

    // 2. Cross-session mismatch (Login CSRF attempt: challenge A cookie with token carrying challenge B nonce)
    const challengeA = await issueOidcChallenge();
    const challengeB = await issueOidcChallenge();
    const mismatchedToken = await signGoogleToken({ nonce: challengeB.nonce });
    const csrfMismatchRes = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: challengeA.cookieHeader },
        body: { credential: mismatchedToken },
      },
      csrfMismatchRes,
      { authRepo }
    );
    expect(csrfMismatchRes.statusCode).toBe(401);
    expect(csrfMismatchRes.body.code).toBe('INVALID_OIDC_CREDENTIAL');

    // 3. Valid nonce succeeds once, then exact replay with same token + cookie is blocked (401 OIDC_NONCE_REPLAY)
    const validChallenge = await issueOidcChallenge();
    const validToken = await signGoogleToken({ nonce: validChallenge.nonce });
    const firstRes = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: validChallenge.cookieHeader },
        body: { credential: validToken },
      },
      firstRes,
      { authRepo }
    );
    expect(firstRes.statusCode).toBe(200);

    const replayRes = createMockRes();
    await googleAuthHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: validChallenge.cookieHeader },
        body: { credential: validToken },
      },
      replayRes,
      { authRepo }
    );
    expect(replayRes.statusCode).toBe(401);
    expect(replayRes.body.code).toBe('OIDC_NONCE_REPLAY');

    // 4. Redis down fails closed with 503 on nonce minting and token consumption
    setRateLimitBackendForTests({
      async limit() {
        return { allowed: true, limit: 30, remaining: 29, resetMs: Date.now() + 60_000 };
      },
      async setKey() {
        throw new Error('Redis write failure');
      },
      async getKey() {
        return null;
      },
      async consumeKey() {
        throw new Error('Redis read/del failure');
      },
    });
    const nonceFailRes = createMockRes();
    await oidcNonceHandler({ method: 'GET', headers: { origin: ORIGIN } }, nonceFailRes);
    expect(nonceFailRes.statusCode).toBe(503);
  });

  it('enforces distributed rate limits on GET /api/session and POST /api/auth/logout plus strict no-store headers', async () => {
    // Exhaust SESSION_READ_RATE_LIMIT (60 req/60s)
    for (let i = 0; i < 60; i++) {
      const okRes = createMockRes();
      await sessionHandler({ method: 'GET', headers: { origin: ORIGIN } }, okRes, authRepo);
      expect(okRes.statusCode).toBe(200);
      expect(okRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
      expect(okRes.headers['Pragma']).toBe('no-cache');
    }

    const limitedSessionRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN } }, limitedSessionRes, authRepo);
    expect(limitedSessionRes.statusCode).toBe(429);
    expect(Number(limitedSessionRes.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
    expect(limitedSessionRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');

    // Exhaust LOGOUT_RATE_LIMIT (30 req/60s) from another IP
    for (let i = 0; i < 30; i++) {
      const logoutOk = createMockRes();
      await logoutHandler(
        { method: 'POST', headers: { origin: ORIGIN, 'x-real-ip': '198.51.100.77' } },
        logoutOk,
        authRepo
      );
      expect(logoutOk.statusCode).toBe(200);
      expect(logoutOk.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
    }

    const limitedLogoutRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, 'x-real-ip': '198.51.100.77' } },
      limitedLogoutRes,
      authRepo
    );
    expect(limitedLogoutRes.statusCode).toBe(429);
    expect(limitedLogoutRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
  });

  it('signing out while Redis is unavailable still ends a Google session', async () => {
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);

    // What the real backend throws once Redis misses the time limit.
    const down = async (): Promise<never> => { throw new RateLimitUnavailableError(); };
    setRateLimitBackendForTests({ limit: down, setKey: down, getKey: down, consumeKey: down });
    const logoutRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken } },
      logoutRes,
      authRepo
    );
    expect(logoutRes.statusCode).toBe(200);
    expect((logoutRes.headers['Set-Cookie'] as string[]).some((c) => c.includes('Max-Age=0'))).toBe(true);

    setRateLimitBackendForTests(createInMemoryRedisBackend()); // Redis is back; same browser reloads
    const reloadRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: auth.cookieHeader } }, reloadRes, authRepo);
    expect(reloadRes.statusCode).toBe(200);
    expect(reloadRes.body.authenticated).toBe(false);
  });

  it('returns 503 without clearing cookies when the database is down, and revokes on retry with the same cookie', async () => {
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);

    // 1. Database unavailable during session verification -> 503, no Set-Cookie clearing
    setDbExecutorForTests({
      async query() {
        throw new DatabaseUnavailableError();
      },
      async transaction() {
        throw new DatabaseUnavailableError();
      },
    });
    const dbDownVerifyRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken } },
      dbDownVerifyRes
    );
    expect(dbDownVerifyRes.statusCode).toBe(503);
    expect(dbDownVerifyRes.headers['Set-Cookie']).toBeUndefined();

    // 2. Database fails specifically on UPDATE revocation after lookup succeeds -> 503, no Set-Cookie clearing
    setDbExecutorForTests({
      query: (sql, params) => mockDb.executor.query(sql, params),
      async transaction(statements) {
        if (statements.some((stmt) => stmt.sql.includes('SET revoked_at = NOW()'))) {
          throw new DatabaseUnavailableError();
        }
        return mockDb.executor.transaction(statements);
      },
    });
    const dbDownRevokeRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken } },
      dbDownRevokeRes
    );
    expect(dbDownRevokeRes.statusCode).toBe(503);
    expect(dbDownRevokeRes.headers['Set-Cookie']).toBeUndefined();

    // 3. Database recovers -> session is still active, and retry with the same cookie revokes it
    setDbExecutorForTests(mockDb.executor);
    const beforeRetryRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: auth.cookieHeader } }, beforeRetryRes, authRepo);
    expect(beforeRetryRes.statusCode).toBe(200);
    expect(beforeRetryRes.body.authenticated).toBe(true);

    const retryLogoutRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken } },
      retryLogoutRes,
      authRepo
    );
    expect(retryLogoutRes.statusCode).toBe(200);
    expect((retryLogoutRes.headers['Set-Cookie'] as string[]).some((c) => c.includes('Max-Age=0'))).toBe(true);

    const afterRetryRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: auth.cookieHeader } }, afterRetryRes, authRepo);
    expect(afterRetryRes.statusCode).toBe(200);
    expect(afterRetryRes.body.authenticated).toBe(false);
  });

  it('returns 503 and preserves cookies for guest logout when Redis is down, and revokes on retry', async () => {
    const guestStartRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, guestStartRes);
    expect(guestStartRes.statusCode).toBe(201);
    const guest = extractCookiesFromSetCookie(guestStartRes);

    const down = async (): Promise<never> => { throw new RateLimitUnavailableError(); };
    setRateLimitBackendForTests({ limit: down, setKey: down, getKey: down, consumeKey: down });

    const failRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken } },
      failRes,
      authRepo
    );
    expect(failRes.statusCode).toBe(503);
    expect(failRes.headers['Set-Cookie']).toBeUndefined();

    // Redis returns: guest session was not revoked yet, and retry with kept cookie succeeds
    setRateLimitBackendForTests(createInMemoryRedisBackend());
    const stillActiveRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: guest.cookieHeader } }, stillActiveRes, authRepo);
    expect(stillActiveRes.statusCode).toBe(200);
    expect(stillActiveRes.body.authMode).toBe('GUEST');

    const retryRes = createMockRes();
    await logoutHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken } },
      retryRes,
      authRepo
    );
    expect(retryRes.statusCode).toBe(200);
    expect((retryRes.headers['Set-Cookie'] as string[]).some((c) => c.includes('Max-Age=0'))).toBe(true);

    const revokedRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: guest.cookieHeader } }, revokedRes, authRepo);
    expect(revokedRes.statusCode).toBe(200);
    expect(revokedRes.body.authMode).toBeNull();
  });

  it('still enforces 429 rate limiting on POST /api/auth/logout when Redis is healthy without clearing cookies', async () => {
    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);

    const ip = '198.51.100.88';
    for (let i = 0; i < 30; i++) {
      const okRes = createMockRes();
      await logoutHandler({ method: 'POST', headers: { origin: ORIGIN, 'x-real-ip': ip } }, okRes, authRepo);
      expect(okRes.statusCode).toBe(200);
    }

    const limitedRes = createMockRes();
    await logoutHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, 'x-real-ip': ip, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken },
      },
      limitedRes,
      authRepo
    );
    expect(limitedRes.statusCode).toBe(429);
    expect(limitedRes.body.code).toBe('RATE_LIMITED');
    expect(limitedRes.headers['Set-Cookie']).toBeUndefined();

    const stillSignedInRes = createMockRes();
    await sessionHandler({ method: 'GET', headers: { origin: ORIGIN, cookie: auth.cookieHeader } }, stillSignedInRes, authRepo);
    expect(stillSignedInRes.statusCode).toBe(200);
    expect(stillSignedInRes.body.authenticated).toBe(true);
  });

  it('recursively removes rawForm16Text, rejects arbitrary/oversized structures, and preserves valid nested workspace fields', async () => {
    const validRichWorkspace = {
      incomeProfile: {
        grossSalary: 2400000,
        basicSalary: 960000,
        hraReceived: 360000,
        tdsDeducted: 210000,
        standardDeduction: 75000,
        otherIncome: 45000,
        employerName: 'Acme FinTech',
        employeeName: 'Alice Taxpayer',
        pan: 'ABCDE1234F',
        assessmentYear: 'AY 2026-27',
        rawForm16Text: 'NESTED_RAW_OCR_MUST_BE_REMOVED',
      },
      confirmedDeductions: {
        '80C': 150000,
        '80D': 25000,
        'HRA exemption': 180000,
        '80CCD(1B)': 50000,
        section24b: 0,
        hraExemption: 180000,
      },
      chatHistory: [
        { role: 'user', content: 'Which regime saves more?' },
        { role: 'assistant', content: 'Old regime saves ₹18,400 due to 80C + HRA.' },
      ],
      uploadedFiles: [
        {
          id: 'file-1',
          name: 'Form16.pdf',
          size: '210 KB',
          employer: 'Acme FinTech',
          financialYear: 'FY 2025-26',
          pages: 4,
          uploadTime: 'Jul 5, 10:15',
          status: 'Verified',
          confidence: 98,
        },
      ],
      filingHistory: [
        {
          id: 'TXS-123456',
          date: '15 Jul 2026',
          grossSalary: 2400000,
          totalDeductions: 405000,
          netTaxPaid: 195000,
          recommendedRegime: 'OLD',
          formType: 'ITR-1',
          taxData: {
            assessmentYear: '2026-27',
            grossSalary: 2400000,
            hraExemption: 180000,
            ltaExemption: 0,
            standardDeductionOld: 50000,
            standardDeductionNew: 75000,
            otherIncome: 45000,
            deduction80C: 150000,
            deduction80D: 25000,
            deduction80TTA: 10000,
            deduction80G: 0,
            section24b: 0,
            tdsDeducted: 210000,
            rawForm16Text: 'DEEPLY_NESTED_OCR_MUST_BE_REMOVED',
          },
        },
      ],
      taxProfiles: [
        {
          id: 'self',
          name: 'Alice',
          relation: 'Self',
          pan: 'ABCDE1234F',
          incomeProfile: { grossSalary: 2400000, basicSalary: 960000 },
          confirmedDeductions: { '80C': 150000, '80D': 25000, 'HRA exemption': 180000, '80CCD(1B)': 0 },
          uploadedFiles: [],
          rawForm16Text: 'PROFILE_OCR_MUST_BE_REMOVED',
        },
      ],
      activeProfileId: 'self',
      formType: 'ITR-1',
      multiHouse: false,
      foreignAssets: false,
      rawForm16Text: 'TOP_LEVEL_OCR_MUST_BE_REMOVED',
    };

    const sanitized = sanitizeWorkspacePayload(validRichWorkspace);
    expect(JSON.stringify(sanitized)).not.toContain('OCR_MUST_BE_REMOVED');
    expect((sanitized.incomeProfile as any).pan).toBe('AB*****34F');
    expect((sanitized.filingHistory as any)[0].taxData.deduction80TTA).toBe(10000);
    expect((sanitized.uploadedFiles as any)[0].pages).toBe(4);

    // Unsupported nested properties must be rejected cleanly (not silently ignored)
    expect(() =>
      sanitizeWorkspacePayload({
        incomeProfile: { grossSalary: 100000, arbitraryScript: '<script>alert(1)</script>' },
      })
    ).toThrow(WorkspaceValidationError);

    expect(() =>
      sanitizeWorkspacePayload({
        unsupportedTopKey: { anything: true },
      })
    ).toThrow(WorkspaceValidationError);

    // Oversized strings and >512 KB payloads are rejected
    expect(() =>
      sanitizeWorkspacePayload({
        incomeProfile: { grossSalary: 100000, employerName: 'A'.repeat(500) },
      })
    ).toThrow(WorkspaceValidationError);

    const challenge = await issueOidcChallenge();
    const token = await signGoogleToken({ nonce: challenge.nonce });
    const loginRes = createMockRes();
    await googleAuthHandler(
      { method: 'POST', headers: { origin: ORIGIN, cookie: challenge.cookieHeader }, body: { credential: token } },
      loginRes,
      { authRepo }
    );
    const auth = extractCookiesFromSetCookie(loginRes);

    const badPutRes = createMockRes();
    await workspaceHandler(
      {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken },
        query: { ay: '2026-27' },
        body: {
          assessmentYear: '2026-27',
          workspace: { incomeProfile: { grossSalary: 1000, unexpectedField: 'bad' } },
        },
      },
      badPutRes,
      authRepo
    );
    expect(badPutRes.statusCode).toBe(400);
    expect(badPutRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
  });

  it('runs every user statement after set_config in one transaction, looks up sessions in one definer call, and supports transactional SQL migrations', async () => {
    // R2-07: without app.user_id the RLS policies (003) hide every row, so the context must come first.
    const ctxDb = createStatefulDbMock();
    const repo = new AuthRepository(ctxDb.executor);
    const { user, sessionId } = await repo.login({
      googleSub: 'sub-ctx', email: 'ctx@example.com', displayName: null, avatarUrl: null, tokenHash: 'tok-ctx',
    });
    expect((await repo.findActiveUserSession('tok-ctx'))?.sessionId).toBe(sessionId);
    expect(ctxDb.transactions).toHaveLength(0);

    await repo.upsertUserWorkspace(user.id, '2026-27', { formType: 'ITR-1' });
    await repo.getUserWorkspace(user.id, '2026-27');
    await repo.deleteUserWorkspace(user.id, '2026-27');
    expect(await repo.revokeSessionById(sessionId, user.id)).toBe(true);
    expect(ctxDb.transactions).toHaveLength(4);
    for (const [first] of ctxDb.transactions) {
      expect(first).toEqual({ sql: "SELECT pg_catalog.set_config('app.user_id', $1, true)", params: [user.id] });
    }
    await expect(repo.getUserWorkspace('usr-not-a-uuid', '2026-27')).rejects.toThrow('Invalid user id');
    expect(ctxDb.transactions).toHaveLength(4);

    // Static: outside withUserContext the repository only calls the SECURITY DEFINER functions.
    const source = readFileSync(new URL('../../services/db/authRepository.ts', import.meta.url), 'utf8');
    const plainQueries = [...source.matchAll(/this\.db\.query(?:<[\s\S]*?>)?\(\s*'([^']*)'/g)].map((m) => m[1]);
    expect(plainQueries).toEqual([
      'SELECT * FROM public.taxsense_login($1, $2, $3, $4, $5, $6)',
      'SELECT * FROM public.taxsense_find_and_touch_session($1)',
      'SELECT public.taxsense_delete_account($1, $2) AS deleted',
      'SELECT * FROM public.taxsense_cleanup()',
    ]);
    expect(source.match(/this\.db\.(\w+)/g)?.sort()).toEqual([...Array(4).fill('this.db.query'), 'this.db.transaction']);

    // Transactional migration executor test
    let txCalls = 0;
    const txApplied = new Set<string>();
    const txDb: SqlExecutor = {
      async query<T = any>(sql: string): Promise<T[]> {
        if (sql.startsWith('SELECT version FROM schema_migrations')) {
          return [...txApplied].map((v) => ({ version: v })) as T[];
        }
        return [] as T[];
      },
      async transaction(statements) {
        txCalls++;
        const insertStmt = statements.find((s) => s.sql.includes('INSERT INTO schema_migrations'));
        expect(insertStmt).toBeDefined();
        expect(statements.length).toBeGreaterThan(1);
        txApplied.add(String(insertStmt!.params![0]));
        return statements.map(() => []);
      },
    };

    const resTx = await runMigrations(undefined, txDb);
    expect(txCalls).toBe(resTx.applied.length); // one transaction per migration file
    expect(resTx.applied).toContain('001_initial_auth_and_workspaces.sql');
  });

  it('guards SSE error handling in api/chat when headers have not yet been sent vs after flush', async () => {
    // Error before flushHeaders -> JSON response (never raw SSE "data:" text)
    setRateLimitBackendForTests({
      async limit() {
        return { allowed: true, limit: 15, remaining: 14, resetMs: Date.now() + 60_000 };
      },
      async setKey() {},
      async getKey() {
        return null;
      },
      async consumeKey() {
        return null;
      },
    });

    const throwingRes: any = createMockRes();
    throwingRes.headersSent = false;
    throwingRes.flushHeaders = vi.fn(() => {
      throw new Error('Simulated pre-flush failure');
    });

    const guestRes = createMockRes();
    await guestSessionHandler({ method: 'POST', headers: { origin: ORIGIN } }, guestRes);
    const guest = extractCookiesFromSetCookie(guestRes);

    await chatHandler(
      {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: guest.cookieHeader, 'x-csrf-token': guest.csrfToken },
        body: { messages: [{ role: 'user', content: 'Hi' }], context: {} },
      } as any,
      throwingRes
    );

    expect(throwingRes.statusCode).toBe(500);
    expect(throwingRes.chunks.length).toBe(0);
    expect(throwingRes.body?.error).toBeDefined();
  });
});
