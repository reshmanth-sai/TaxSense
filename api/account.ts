import { AuthRepository } from '../services/db/authRepository.js';
import { enforceDistributedRateLimit, WORKSPACE_USER_RATE_LIMIT } from '../services/rateLimit.js';
import { logEvent } from '../services/log.js';
import { runApiSecurityGate, sendJson } from '../services/security/http.js';
import { clearSessionCookies } from '../services/security/session.js';

/** DELETE /api/account: removes the signed-in user, all their sessions and their saved tax data. */
export async function accountHandler(req: any, res: any, injectedRepo?: AuthRepository) {
  const gate = await runApiSecurityGate(req, res, {
    allowedMethods: ['DELETE'],
    requireSession: 'user',
    authRepo: injectedRepo,
  });
  if (!gate.ok || gate.session?.kind !== 'user') return;

  const { sid, userId } = gate.session;
  if (await enforceDistributedRateLimit(req, res, WORKSPACE_USER_RATE_LIMIT, `user:${userId}`)) return;

  try {
    if (await (injectedRepo ?? new AuthRepository()).deleteAccount(sid, userId)) {
      clearSessionCookies(req, res);
      sendJson(res, 200, { deleted: true });
      return;
    }
  } catch (err: any) {
    logEvent('error', 'account deletion failed', {
      requestId: gate.requestId,
      endpoint: '/api/account',
      errorName: err?.name,
      errorMessage: err?.message,
    });
  }
  // Cookies stay, so the user can retry.
  sendJson(res, 503, {
    error: 'We could not confirm that your account was deleted. Please try again.',
    code: 'DELETE_NOT_CONFIRMED',
    status: 503,
  });
}

export default async function handler(req: any, res: any) {
  return accountHandler(req, res);
}
