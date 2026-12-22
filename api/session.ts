import { AuthRepository } from '../services/db/authRepository.js';
import {
  enforceDistributedRateLimit,
  resolveClientIp,
  SESSION_READ_RATE_LIMIT,
} from '../services/rateLimit.js';
import {
  createCsrfToken,
  CSRF_COOKIE_NAME,
  handleSecurityErrorResponse,
  parseCookies,
  resolveVerifiedSession,
  setGuestSessionCookies,
  verifyCsrfTokenValue,
} from '../services/security/session.js';
import { logEvent } from '../services/log.js';
import { applyNoStoreHeaders, applyRequestId, sendJson } from '../services/security/http.js';
import { enforceSameOrigin } from '../services/security/origin.js';

export async function sessionHandler(req: any, res: any, authRepo?: AuthRepository) {
  applyNoStoreHeaders(res);
  const { requestId } = applyRequestId(req, res);

  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
    return;
  }

  if (enforceSameOrigin(req, res)) {
    return;
  }

  const clientIp = resolveClientIp(req);
  if (await enforceDistributedRateLimit(req, res, SESSION_READ_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  try {
    const session = await resolveVerifiedSession(req, { authRepo });
    if (!session) {
      sendJson(res, 200, {
        authenticated: false,
        authMode: null,
        user: null,
        csrfToken: null,
      });
      return;
    }

    const cookies = parseCookies(req.headers['cookie']);
    let csrfToken = cookies[CSRF_COOKIE_NAME];
    const hasValidCsrf = verifyCsrfTokenValue(csrfToken, csrfToken, session.sid);

    if (!hasValidCsrf) csrfToken = createCsrfToken(session.sid);
    if (!hasValidCsrf && session.kind === 'user') {
      const isSecure =
        process.env.NODE_ENV === 'production' ||
        Boolean(process.env.VERCEL) ||
        req.headers['x-forwarded-proto'] === 'https';
      const maxAge = Math.max(60, session.exp - Math.floor(Date.now() / 1000));
      res.setHeader(
        'Set-Cookie',
        `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`
      );
    }

    if (session.kind === 'guest') {
      // Same id and token, so other tabs and the daily AI limit carry on.
      const { exp } = setGuestSessionCookies(req, res, process.env, { sid: session.sid, csrfToken });
      sendJson(res, 200, {
        authenticated: false,
        authMode: 'GUEST',
        user: null,
        csrfToken,
        expiresAt: new Date(exp * 1000).toISOString(),
      });
      return;
    }

    sendJson(res, 200, {
      authenticated: true,
      authMode: 'GOOGLE',
      user: session.user,
      csrfToken,
      expiresAt: new Date(session.exp * 1000).toISOString(),
    });
  } catch (err: any) {
    if (handleSecurityErrorResponse(res, err)) return;
    logEvent('error', 'session failed', {
      requestId,
      endpoint: '/api/session',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 500, { error: 'Failed to validate active session.', status: 500 });
  }
}

export default async function handler(req: any, res: any) {
  return sessionHandler(req, res);
}
