import {
  enforceDistributedRateLimit,
  GUEST_BOOTSTRAP_RATE_LIMIT,
  resolveClientIp,
} from '../../services/rateLimit.js';
import { logEvent } from '../../services/log.js';
import { applyNoStoreHeaders, applyRequestId, sendJson } from '../../services/security/http.js';
import { enforceSameOrigin } from '../../services/security/origin.js';
import {
  handleSecurityErrorResponse,
  setGuestSessionCookies,
} from '../../services/security/session.js';

export async function guestSessionHandler(req: any, res: any) {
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
  if (await enforceDistributedRateLimit(req, res, GUEST_BOOTSTRAP_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  try {
    const { csrfToken, exp } = setGuestSessionCookies(req, res);
    sendJson(res, 201, {
      authenticated: false,
      authMode: 'GUEST',
      user: null,
      csrfToken,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  } catch (err: any) {
    if (handleSecurityErrorResponse(res, err)) return;
    logEvent('error', 'guest session failed', {
      requestId,
      endpoint: '/api/session/guest',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 500, { error: 'Unable to initialize guest session.', status: 500 });
  }
}

export default async function handler(req: any, res: any) {
  return guestSessionHandler(req, res);
}
