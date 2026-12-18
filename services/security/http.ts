import crypto from 'node:crypto';
import { AuthRepository } from '../db/authRepository.js';
import { logEvent } from '../log.js';
import {
  AI_GLOBAL_DAILY_LIMIT,
  AI_GUEST_DAILY_LIMIT,
  AI_IP_BURST_LIMIT,
  API_IP_PRE_SESSION_LIMIT,
  AI_SESSION_MINUTE_LIMIT,
  AI_USER_DAILY_LIMIT,
  enforceDistributedRateLimit,
  enforceDistributedRateLimitsParallel,
  enforceSameOrigin,
  resolveClientIp,
} from '../rateLimit.js';
import {
  handleSecurityErrorResponse,
  requireCsrfHeader,
  resolveVerifiedSession,
  VerifiedSession,
} from './session.js';
import { MinimalHeaderRequest, MinimalHeaderResponse } from './origin.js';

/**
 * Applies strict non-cacheable headers on sensitive authenticated, session,
 * workspace, and AI API responses (both success and error paths).
 */
export function applyNoStoreHeaders(res: MinimalHeaderResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

/**
 * Shared Express error-handling middleware for `/api/*` routes so malformed JSON
 * bodies (`400`) and oversized payloads (`413`) always return structured JSON with
 * no-store headers instead of Express HTML error pages or stack traces.
 */
export function apiJsonErrorHandler(err: any, _req: any, res: any, _next: any): void {
  applyNoStoreHeaders(res);
  if (res.headersSent) {
    return;
  }
  if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
    sendJson(res, 413, {
      error: 'Request payload exceeds the maximum allowed limit.',
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });
    return;
  }
  if (
    err instanceof SyntaxError ||
    err?.type === 'entity.parse.failed' ||
    err?.status === 400 ||
    err?.statusCode === 400
  ) {
    sendJson(res, 400, {
      error: 'Malformed JSON request body.',
      code: 'INVALID_JSON',
      status: 400,
    });
    return;
  }
  sendJson(res, 500, {
    error: 'Unexpected server error.',
    code: 'INTERNAL_ERROR',
    status: 500,
  });
}

export function sendJson(res: any, statusCode: number, data: unknown): void {
  try {
    if (typeof res.status === 'function') {
      const target = res.status(statusCode);
      if (target && typeof target.json === 'function') {
        target.json(data);
        return;
      }
    }
    if (typeof res.json === 'function') {
      res.statusCode = statusCode;
      res.json(data);
      return;
    }
  } catch {}
  try {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  } catch (err: any) {
    logEvent('error', 'sendJson failed', {
      errorName: err?.name,
      errorMessage: err?.message,
    });
  }
}

const VALID_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function getRequestIds(req: MinimalHeaderRequest): { requestId: string; correlationId: string } {
  const reqIdRaw = req?.headers?.['x-request-id'];
  const corrIdRaw = req?.headers?.['x-correlation-id'];
  const reqIdCandidate = Array.isArray(reqIdRaw) ? reqIdRaw[0] : reqIdRaw;
  const corrIdCandidate = Array.isArray(corrIdRaw) ? corrIdRaw[0] : corrIdRaw;

  const requestId =
    typeof reqIdCandidate === 'string' && VALID_REQUEST_ID_PATTERN.test(reqIdCandidate)
      ? reqIdCandidate
      : crypto.randomUUID();
  const correlationId =
    typeof corrIdCandidate === 'string' && VALID_REQUEST_ID_PATTERN.test(corrIdCandidate)
      ? corrIdCandidate
      : requestId;

  return { requestId, correlationId };
}

/** Reads or creates the request id and echoes it as X-Request-Id, so a user can quote the id the logs carry. */
export function applyRequestId(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse
): { requestId: string; correlationId: string } {
  const ids = getRequestIds(req);
  res.setHeader('X-Request-Id', ids.requestId);
  return ids;
}

export interface ApiGateOptions {
  allowedMethods: string[];
  requireSession?: 'any' | 'user' | 'none';
  requireCsrf?: boolean;
  rateLimitCategory?: 'ai' | 'none';
  authRepo?: AuthRepository;
}

export interface ApiGateSuccess {
  ok: true;
  session: VerifiedSession | null;
  clientIp: string;
  requestId: string;
  correlationId: string;
}

export interface ApiGateBlocked {
  ok: false;
}

/**
 * Shared security gate executed before endpoint business logic (and BEFORE
 * `res.flushHeaders()` for SSE endpoints):
 * 1. Method validation
 * 2. Strict Origin & Sec-Fetch-Site validation (browser boundary defense)
 * 2b. Cheap per-IP rate limit, so a flood never reaches the session database read
 * 3. Server-verified session authentication (`HttpOnly` signed cookie + Neon check)
 * 4. Session-bound CSRF double-submit verification on mutations
 * 5. Distributed Upstash Redis rate limiting (per-session/user + daily AI + IP burst)
 */
export async function runApiSecurityGate(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  options: ApiGateOptions
): Promise<ApiGateSuccess | ApiGateBlocked> {
  applyNoStoreHeaders(res);
  const { requestId, correlationId } = applyRequestId(req, res);
  const method = (req.method || 'GET').toUpperCase();

  if (!options.allowedMethods.includes(method)) {
    sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
    return { ok: false };
  }

  if (enforceSameOrigin(req, res)) {
    return { ok: false };
  }

  const clientIp = resolveClientIp(req);
  if (await enforceDistributedRateLimit(req, res, API_IP_PRE_SESSION_LIMIT, `ip:${clientIp}`)) {
    return { ok: false };
  }
  const requireSession = options.requireSession ?? 'any';

  let session: VerifiedSession | null = null;
  if (requireSession !== 'none') {
    try {
      session = await resolveVerifiedSession(req, { authRepo: options.authRepo });
    } catch (err) {
      if (handleSecurityErrorResponse(res, err)) {
        return { ok: false };
      }
      sendJson(res, 401, { error: 'Invalid authentication session.', status: 401 });
      return { ok: false };
    }

    if (!session) {
      sendJson(res, 401, {
        error: 'Active session required. Start a guest session or sign in with Google.',
        code: 'AUTH_REQUIRED',
        status: 401,
      });
      return { ok: false };
    }

    if (requireSession === 'user' && session.kind !== 'user') {
      sendJson(res, 403, {
        error: 'Guest sessions cannot access cloud account resources. Sign in with Google.',
        code: 'GUEST_FORBIDDEN',
        status: 403,
      });
      return { ok: false };
    }

    const isMutation = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if ((options.requireCsrf ?? isMutation)) {
      try {
        if (requireCsrfHeader(req, res, session)) {
          return { ok: false };
        }
      } catch (err) {
        if (handleSecurityErrorResponse(res, err)) {
          return { ok: false };
        }
        sendJson(res, 403, { error: 'CSRF validation failed.', status: 403 });
        return { ok: false };
      }
    }
  }

  if (options.rateLimitCategory === 'ai') {
    const actorKey =
      session?.kind === 'user' ? `user:${session.userId}` : `guest:${session?.sid || 'anon'}`;
    const dailyPolicy = session?.kind === 'user' ? AI_USER_DAILY_LIMIT : AI_GUEST_DAILY_LIMIT;

    if (
      await enforceDistributedRateLimitsParallel(req, res, [
        { policy: AI_IP_BURST_LIMIT, identifier: `ip:${clientIp}` },
        { policy: AI_SESSION_MINUTE_LIMIT, identifier: actorKey },
        { policy: dailyPolicy, identifier: actorKey },
        { policy: AI_GLOBAL_DAILY_LIMIT, identifier: 'global' },
      ])
    ) {
      return { ok: false };
    }
  }

  return {
    ok: true,
    session,
    clientIp,
    requestId,
    correlationId,
  };
}
