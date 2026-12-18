import crypto from 'node:crypto';
import {
  enforceDistributedRateLimit,
  OIDC_NONCE_RATE_LIMIT,
  resolveClientIp,
  storeOneTimeKey,
} from '../../services/rateLimit.js';
import { logEvent } from '../../services/log.js';
import { applyNoStoreHeaders, applyRequestId, sendJson } from '../../services/security/http.js';
import { enforceSameOrigin } from '../../services/security/origin.js';
import { getGoogleClientId, GoogleOidcConfigError } from '../../services/security/googleOidc.js';
import {
  handleSecurityErrorResponse,
  hashOpaqueToken,
  OIDC_NONCE_TTL_SECONDS,
  setOidcNonceCookie,
} from '../../services/security/session.js';

/**
 * Issues a cryptographically random, request-bound, single-use OIDC nonce:
 * - Stored (hashed) in Upstash Redis with a short TTL for atomic consume-on-use replay prevention
 * - Bound to the initiating browser via an HttpOnly HMAC-signed cookie to prevent Login CSRF
 */
export async function oidcNonceHandler(req: any, res: any) {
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
  if (await enforceDistributedRateLimit(req, res, OIDC_NONCE_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  try {
    getGoogleClientId();

    const nonce = crypto.randomBytes(32).toString('base64url');
    const nonceHash = hashOpaqueToken(nonce);
    await storeOneTimeKey(`taxsense:oidc:nonce:${nonceHash}`, '1', OIDC_NONCE_TTL_SECONDS);

    const { exp } = setOidcNonceCookie(req, res, nonceHash);
    sendJson(res, 200, {
      nonce,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  } catch (err: any) {
    if (err instanceof GoogleOidcConfigError) {
      sendJson(res, 503, { error: err.message, code: 'OIDC_NOT_CONFIGURED', status: 503 });
      return;
    }
    if (handleSecurityErrorResponse(res, err)) {
      return;
    }
    logEvent('error', 'auth nonce failed', {
      requestId,
      endpoint: '/api/auth/nonce',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 500, { error: 'Unable to initialize Google sign-in challenge.', status: 500 });
  }
}

export default async function handler(req: any, res: any) {
  return oidcNonceHandler(req, res);
}
