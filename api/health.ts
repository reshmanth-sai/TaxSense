import { validateEnvironment } from '../services/ai/googleClient.js';
import { isDatabaseConfigured, pingDatabase } from '../services/db/neonClient.js';
import {
  enforceDistributedRateLimit,
  HEALTH_RATE_LIMIT,
  isRedisConfigured,
  pingRedis,
  resolveClientIp,
} from '../services/rateLimit.js';
import { isGoogleAuthConfigured } from '../services/security/googleOidc.js';
import { isSessionSecretConfigured } from '../services/security/session.js';
import { logEvent } from '../services/log.js';
import { applyRequestId, sendJson } from '../services/security/http.js';

// The free Neon database sleeps when idle; waking it has taken over 2 s, which is not an outage.
const DEPENDENCY_PING_TIMEOUT_MS = 5000;

function isAiConfigured(): boolean {
  try {
    validateEnvironment();
    return true;
  } catch {
    return false;
  }
}

async function checkReachable(
  check: string,
  configured: boolean,
  ping: () => Promise<void>,
  requestId: string
): Promise<boolean> {
  if (!configured) {
    return false;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Dependency health check timed out.'));
      }, DEPENDENCY_PING_TIMEOUT_MS);
    });
    await Promise.race([ping(), timeout]);
    return true;
  } catch (err: any) {
    // The production body hides the reason, so the log is where an operator finds it.
    logEvent('warn', 'health check failed', { requestId, check, errorName: err?.name, errorMessage: err?.message });
    return false;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const { requestId } = applyRequestId(req, res);

  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
    return;
  }

  const clientIp = resolveClientIp(req);
  if (await enforceDistributedRateLimit(req, res, HEALTH_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  const [database, redis] = await Promise.all([
    checkReachable('database', isDatabaseConfigured(), pingDatabase, requestId),
    checkReachable('redis', isRedisConfigured(), pingRedis, requestId),
  ]);

  const dependencies = {
    ai: isAiConfigured(),
    database,
    redis,
    sessionSigning: isSessionSecretConfigured(),
    googleOidc: isGoogleAuthConfigured(),
  };

  const allReady = Object.values(dependencies).every(Boolean);
  const statusCode = allReady ? 200 : 503;
  const isProd = process.env.NODE_ENV === 'production';
  const failedChecks = allReady
    ? []
    : (Object.keys(dependencies) as Array<keyof typeof dependencies>).filter(
        (key) => !dependencies[key]
      );

  sendJson(res, statusCode, {
    status: allReady ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    environment: process.env.VERCEL ? 'Vercel Serverless' : 'Local Node',
    dependencies,
    ...(!isProd && failedChecks.length > 0 ? { failedChecks } : {}),
  });
}
