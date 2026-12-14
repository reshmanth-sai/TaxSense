import { validateEnvironment } from '../services/ai/googleClient.js';
import { isDatabaseConfigured } from '../services/db/neonClient.js';
import {
  enforceDistributedRateLimit,
  HEALTH_RATE_LIMIT,
  isRedisConfigured,
  resolveClientIp,
} from '../services/rateLimit.js';
import { isGoogleAuthConfigured } from '../services/security/googleOidc.js';
import { isSessionSecretConfigured } from '../services/security/session.js';
import { sendJson } from '../services/security/http.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method Not Allowed', status: 405 });
    return;
  }

  const clientIp = resolveClientIp(req);
  if (await enforceDistributedRateLimit(req, res, HEALTH_RATE_LIMIT, `ip:${clientIp}`)) {
    return;
  }

  const dependencies = {
    ai: false,
    database: isDatabaseConfigured(),
    redis: isRedisConfigured(),
    sessionSigning: isSessionSecretConfigured(),
    googleOidc: isGoogleAuthConfigured(),
  };

  try {
    validateEnvironment();
    dependencies.ai = true;
  } catch (error: any) {
    const isProd = process.env.NODE_ENV === 'production';
    sendJson(res, 503, {
      status: 'degraded',
      message: isProd
        ? 'Required service configuration is incomplete.'
        : error?.message || 'Environment validation failed.',
      dependencies,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const allReady = Object.values(dependencies).every(Boolean);
  sendJson(res, 200, {
    status: allReady ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    environment: process.env.VERCEL ? 'Vercel Serverless' : 'Local Node',
    dependencies,
  });
}
