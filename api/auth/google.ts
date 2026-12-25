import crypto from 'node:crypto';
import { AuthRepository } from '../../services/db/authRepository.js';
import { InvalidLoginInputError } from '../../services/db/neonClient.js';
import {
  AUTH_IP_RATE_LIMIT,
  consumeOneTimeKey,
  enforceDistributedRateLimit,
  resolveClientIp,
} from '../../services/rateLimit.js';
import {
  getGoogleClientId,
  GoogleOidcConfigError,
  InvalidGoogleTokenError,
  verifyGoogleIdToken,
} from '../../services/security/googleOidc.js';
import { logEvent } from '../../services/log.js';
import { applyNoStoreHeaders, applyRequestId, sendJson } from '../../services/security/http.js';
import { enforceSameOrigin } from '../../services/security/origin.js';
import {
  clearOidcNonceCookie,
  handleSecurityErrorResponse,
  hashOpaqueToken,
  setAuthenticatedSessionCookies,
  verifyOidcNonceCookie,
} from '../../services/security/session.js';

export interface GoogleAuthDeps {
  authRepo?: AuthRepository;
  verifyIdToken?: typeof verifyGoogleIdToken;
}

export async function googleAuthHandler(req: any, res: any, deps?: GoogleAuthDeps) {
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
  if (await enforceDistributedRateLimit(req, res, AUTH_IP_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const credential = typeof body.credential === 'string' ? body.credential.trim() : '';
  if (!credential) {
    sendJson(res, 400, { error: 'Google identity credential is required.', status: 400 });
    return;
  }

  try {
    getGoogleClientId();

    const nonceCookie = verifyOidcNonceCookie(req);
    if (!nonceCookie) {
      clearOidcNonceCookie(req, res);
      sendJson(res, 401, {
        error: 'Google sign-in challenge is missing or expired. Please try signing in again.',
        code: 'OIDC_NONCE_MISSING',
        status: 401,
      });
      return;
    }

    const verifier = deps?.verifyIdToken ?? verifyGoogleIdToken;
    const identity = await verifier(credential, {
      expectedNonceHash: nonceCookie.nonceHash,
      requireNonce: true,
    });

    if (
      deps?.verifyIdToken &&
      (!identity.nonce || hashOpaqueToken(identity.nonce) !== nonceCookie.nonceHash)
    ) {
      clearOidcNonceCookie(req, res);
      throw new InvalidGoogleTokenError('Google identity token nonce does not match active sign-in challenge.');
    }

    // Consume the single-use nonce atomically only after cryptographic token verification
    // succeeds so an attacker cannot burn nonces with unauthenticated payloads.
    const consumed = await consumeOneTimeKey(`taxsense:oidc:nonce:${nonceCookie.nonceHash}`);
    clearOidcNonceCookie(req, res);
    if (!consumed) {
      sendJson(res, 401, {
        error: 'Google sign-in credential has already been used or expired. Please try again.',
        code: 'OIDC_NONCE_REPLAY',
        status: 401,
      });
      return;
    }

    const authRepo = deps?.authRepo ?? new AuthRepository();
    const rawTokenSecret = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashOpaqueToken(rawTokenSecret);
    const uaRaw = req.headers['user-agent'];
    const ua = Array.isArray(uaRaw) ? uaRaw[0] : uaRaw;
    const userAgentHash = ua ? hashOpaqueToken(String(ua)).slice(0, 32) : null;

    // One call upserts the user and creates the session; the database sets the 168-hour expiry.
    const { user, sessionId } = await authRepo.login({
      googleSub: identity.sub,
      email: identity.email,
      displayName: identity.name,
      avatarUrl: identity.picture,
      tokenHash,
      userAgentHash,
    });

    // Runs on sign-in, so clean-up needs no scheduler. After login(), so a returning user is never cleaned up.
    // shortcut: no sign-ins means no clean-up; move to a daily job when warning emails are added.
    try {
      await authRepo.cleanup();
    } catch (err: any) {
      logEvent('error', 'clean-up failed', { requestId, errorName: err?.name, errorMessage: err?.message });
    }

    const { csrfToken, exp } = setAuthenticatedSessionCookies(req, res, {
      sessionId,
      userId: user.id,
      rawTokenSecret,
    });

    sendJson(res, 200, {
      authenticated: true,
      authMode: 'GOOGLE',
      user: {
        uid: user.id,
        name: user.display_name || user.email.split('@')[0] || 'TaxSense User',
        email: user.email,
        photoURL: user.avatar_url,
        providerId: 'google.com',
      },
      csrfToken,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  } catch (err: any) {
    if (err instanceof InvalidGoogleTokenError) {
      clearOidcNonceCookie(req, res);
      sendJson(res, 401, { error: err.message, code: 'INVALID_OIDC_CREDENTIAL', status: 401 });
      return;
    }
    if (err instanceof InvalidLoginInputError) {
      sendJson(res, 400, { error: 'Your Google account details could not be used to sign in.', code: 'INVALID_LOGIN_INPUT', status: 400 });
      return;
    }
    if (err instanceof GoogleOidcConfigError) {
      sendJson(res, 503, { error: err.message, code: 'OIDC_NOT_CONFIGURED', status: 503 });
      return;
    }
    if (handleSecurityErrorResponse(res, err)) {
      return;
    }
    logEvent('error', 'google auth failed', {
      requestId,
      endpoint: '/api/auth/google',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 500, { error: 'Authentication failed unexpectedly.', status: 500 });
  }
}

export default async function handler(req: any, res: any) {
  return googleAuthHandler(req, res);
}
