import { AuthRepository } from '../../services/db/authRepository.js';
import {
  enforceDistributedRateLimit,
  LOGOUT_RATE_LIMIT,
  resolveClientIp,
} from '../../services/rateLimit.js';
import { logEvent } from '../../services/log.js';
import { applyNoStoreHeaders, applyRequestId, sendJson } from '../../services/security/http.js';
import { enforceSameOrigin } from '../../services/security/origin.js';
import {
  clearSessionCookies,
  handleSecurityErrorResponse,
  requireCsrfHeader,
  resolveVerifiedSession,
  revokeResolvedSession,
} from '../../services/security/session.js';

export async function logoutHandler(req: any, res: any, authRepo?: AuthRepository) {
  applyNoStoreHeaders(res);
  const { requestId } = applyRequestId(req, res);

  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
    return;
  }

  if (enforceSameOrigin(req, res)) {
    return;
  }

  const clientIp = resolveClientIp(req);
  if (await enforceDistributedRateLimit(req, res, LOGOUT_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  try {
    const session = await resolveVerifiedSession(req, { authRepo });
    if (session) {
      if (requireCsrfHeader(req, res, session)) {
        return;
      }
      // S-05: never report sign-out until the database confirms it. Cookies stay so a retry can
      // revoke for real; if the row was already revoked, the retry finds no session and succeeds.
      if (!(await revokeResolvedSession(session, { authRepo }))) {
        sendJson(res, 503, {
          error: 'Sign-out could not be confirmed. Please try again.',
          code: 'LOGOUT_NOT_CONFIRMED',
          status: 503,
        });
        return;
      }
    }

    clearSessionCookies(req, res);
    sendJson(res, 200, { success: true });
  } catch (err: any) {
    // Do not clear session cookies when verification/revocation fails:
    // the browser needs them to retry, and clearing them would cause a retry to falsely succeed.
    if (handleSecurityErrorResponse(res, err)) {
      return;
    }
    logEvent('error', 'logout failed', {
      requestId,
      endpoint: '/api/auth/logout',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 503, {
      error: 'Authentication or security infrastructure is unavailable.',
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
    });
  }
}

export default async function handler(req: any, res: any) {
  return logoutHandler(req, res);
}
