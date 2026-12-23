import { redactLogText } from './log.js';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import crypto from 'node:crypto';
import net from 'node:net';
import {
  enforceSameOrigin,
  MinimalHeaderRequest,
  MinimalHeaderResponse,
} from './security/origin.js';

export { enforceSameOrigin };

export interface RateLimitPolicy {
  name: string;
  prefix: string;
  limit: number;
  windowSeconds: number;
  windowSpec: `${number} s` | `${number} m` | `${number} h` | `${number} d`;
  message: string;
  failMode: 'closed' | 'open';
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

export interface DistributedRateLimitBackend {
  limit(policy: RateLimitPolicy, identifier: string): Promise<RateLimitDecision>;
  setKey(key: string, value: string, ttlSeconds: number): Promise<void>;
  getKey(key: string): Promise<string | null>;
  consumeKey?(key: string): Promise<string | null>;
}

export const SESSION_READ_RATE_LIMIT: RateLimitPolicy = {
  name: 'session_read',
  prefix: 'taxsense:rl:session_read',
  limit: 60,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many session verification requests. Please slow down.',
  failMode: 'closed',
};

export const LOGOUT_RATE_LIMIT: RateLimitPolicy = {
  name: 'logout',
  prefix: 'taxsense:rl:logout',
  limit: 30,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many logout requests. Please wait a minute.',
  // Open: a Redis outage must not stop a Google session being revoked in the database.
  failMode: 'open',
};

export const OIDC_NONCE_RATE_LIMIT: RateLimitPolicy = {
  name: 'oidc_nonce',
  prefix: 'taxsense:rl:oidc_nonce',
  limit: 30,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many sign-in initialization requests. Please wait a minute.',
  failMode: 'closed',
};

export const HEALTH_RATE_LIMIT: RateLimitPolicy = {
  name: 'health',
  prefix: 'taxsense:rl:health',
  limit: 60,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many health check requests. Please slow down.',
  failMode: 'open',
};

export const AUTH_IP_RATE_LIMIT: RateLimitPolicy = {
  name: 'auth_ip',
  prefix: 'taxsense:rl:auth',
  // 30, not 10: many Indian mobile users share one carrier IP (CGNAT), so 10 locked out real people.
  limit: 30,
  windowSeconds: 900,
  windowSpec: '900 s',
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
  failMode: 'closed',
};

export const GUEST_BOOTSTRAP_RATE_LIMIT: RateLimitPolicy = {
  name: 'guest_bootstrap',
  prefix: 'taxsense:rl:guest_boot',
  // 60: people on one mobile network share an IP (see AUTH_IP_RATE_LIMIT), and each new visitor needs one.
  limit: 60,
  windowSeconds: 900,
  windowSpec: '900 s',
  message: 'Too many guest session requests from this IP. Please try again shortly.',
  failMode: 'closed',
};

export const WORKSPACE_USER_RATE_LIMIT: RateLimitPolicy = {
  name: 'workspace_user',
  prefix: 'taxsense:rl:workspace_user',
  limit: 60,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many workspace updates. Please wait a minute.',
  failMode: 'closed',
};

export const AI_SESSION_MINUTE_LIMIT: RateLimitPolicy = {
  name: 'ai_session_minute',
  prefix: 'taxsense:rl:ai_min',
  limit: 15,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many AI requests. Please wait a minute before sending more requests.',
  failMode: 'closed',
};

export const AI_GUEST_DAILY_LIMIT: RateLimitPolicy = {
  name: 'ai_guest_daily',
  prefix: 'taxsense:rl:ai_guest_day',
  limit: 25,
  windowSeconds: 86_400,
  windowSpec: '86400 s',
  message: 'Guest daily AI quota reached. Sign in with Google or try again tomorrow.',
  failMode: 'closed',
};

export const AI_USER_DAILY_LIMIT: RateLimitPolicy = {
  name: 'ai_user_daily',
  prefix: 'taxsense:rl:ai_user_day',
  limit: 120,
  windowSeconds: 86_400,
  windowSpec: '86400 s',
  message: 'Daily AI usage quota reached for today. Please try again tomorrow.',
  failMode: 'closed',
};

export const AI_IP_BURST_LIMIT: RateLimitPolicy = {
  name: 'ai_ip_burst',
  prefix: 'taxsense:rl:ai_ip',
  limit: 40,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many AI requests from this network. Please wait a minute.',
  failMode: 'closed',
};

// Finding 18: checked per IP before the session database read, so a flood never reaches Neon.
export const API_IP_PRE_SESSION_LIMIT: RateLimitPolicy = {
  name: 'api_ip_pre_session',
  prefix: 'taxsense:rl:api_ip',
  limit: 300,
  windowSeconds: 60,
  windowSpec: '60 s',
  message: 'Too many requests from this network. Please wait a minute.',
  failMode: 'closed',
};

// S-01: one shared ceiling on AI requests per day, whatever identities a caller rotates through.
export const AI_GLOBAL_DAILY_LIMIT: RateLimitPolicy = {
  name: 'ai_global_daily',
  prefix: 'taxsense:rl:ai_global_day',
  limit: Number(process.env.AI_GLOBAL_DAILY_REQUESTS) > 0 ? Number(process.env.AI_GLOBAL_DAILY_REQUESTS) : 5000,
  windowSeconds: 86_400,
  windowSpec: '86400 s',
  message: 'TaxSense has reached its AI usage limit for today. Calculations still work; please try the AI features tomorrow.',
  failMode: 'closed',
};

export class RateLimitUnavailableError extends Error {
  readonly status = 503;

  constructor(message = 'Distributed rate limit backend is unavailable.') {
    super(message);
    this.name = 'RateLimitUnavailableError';
  }
}

/**
 * Upper bound on any single Redis call. A stalled Redis must never decide a
 * request: the Upstash SDK's own timeout resolves limit() as
 * { success: true, reason: 'timeout' } ("allowed"), so it is switched off
 * (timeout: 0) and every call is bounded here instead, failing with
 * RateLimitUnavailableError. Fail-closed policies then answer 503.
 * Override with RATE_LIMIT_TIMEOUT_MS: whole milliseconds, clamped to
 * 100-10000. Anything malformed falls back to the default rather than being
 * half-parsed ('1.5e3' must not become a 1 ms timeout).
 */
const DEFAULT_REDIS_TIMEOUT_MS = 1500;

export function resolveRedisTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.RATE_LIMIT_TIMEOUT_MS ?? '').trim();
  if (!/^\d+$/.test(raw)) return DEFAULT_REDIS_TIMEOUT_MS;
  return Math.min(10_000, Math.max(100, Number(raw)));
}

async function withRedisTimeout<T>(operation: string, work: Promise<T>, env: NodeJS.ProcessEnv): Promise<T> {
  const ms = resolveRedisTimeoutMs(env);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new RateLimitUnavailableError(`Redis did not answer ${operation} within ${ms} ms.`)),
      ms
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

let cachedRedis: Redis | null = null;
let cachedRedisSignature = '';
const cachedLimiters = new Map<string, Ratelimit>();
let testBackendOverride: DistributedRateLimitBackend | null = null;

export function isRedisConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  if (testBackendOverride) return true;
  return Boolean(
    env.UPSTASH_REDIS_REST_URL?.trim() && env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
}

function getUpstashBackend(env: NodeJS.ProcessEnv = process.env): DistributedRateLimitBackend {
  if (testBackendOverride) {
    return testBackendOverride;
  }

  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    throw new RateLimitUnavailableError('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are missing.');
  }

  const sig = crypto.createHash('sha256').update(`${url}\0${token}`).digest('hex');
  if (!cachedRedis || cachedRedisSignature !== sig) {
    cachedRedis = new Redis({ url, token });
    cachedRedisSignature = sig;
    cachedLimiters.clear();
  }

  const redis = cachedRedis;

  return {
    async limit(policy: RateLimitPolicy, identifier: string): Promise<RateLimitDecision> {
      let limiter = cachedLimiters.get(policy.prefix);
      if (!limiter) {
        limiter = new Ratelimit({
          redis,
          limiter: Ratelimit.slidingWindow(policy.limit, policy.windowSpec),
          prefix: policy.prefix,
          // The SDK's timeout fails OPEN; bounded by withRedisTimeout instead.
          timeout: 0,
        });
        cachedLimiters.set(policy.prefix, limiter);
      }

      const result = await withRedisTimeout(`rate limit ${policy.name}`, limiter.limit(identifier), env);
      // Defence in depth: an SDK-level timeout is never an "allowed".
      if (result.reason === 'timeout') {
        throw new RateLimitUnavailableError(`Rate limit ${policy.name} timed out in the SDK.`);
      }
      return {
        allowed: result.success,
        limit: result.limit,
        remaining: result.remaining,
        resetMs: result.reset,
      };
    },
    async setKey(key: string, value: string, ttlSeconds: number): Promise<void> {
      await withRedisTimeout('SET', redis.set(key, value, { ex: Math.max(1, Math.ceil(ttlSeconds)) }), env);
    },
    async getKey(key: string): Promise<string | null> {
      const value = await withRedisTimeout('GET', redis.get<string>(key), env);
      return value ?? null;
    },
    async consumeKey(key: string): Promise<string | null> {
      const value = await withRedisTimeout('GETDEL', redis.getdel<string>(key), env);
      return value ?? null;
    },
  };
}

function normalizeIpCandidate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const bracketed = trimmed.replace(/^\[([^\]]+)\](:\d+)?$/, '$1');
  if (net.isIP(bracketed) !== 0) {
    return bracketed;
  }
  const ipv4PortMatch = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (ipv4PortMatch && net.isIP(ipv4PortMatch[1]) === 4) {
    return ipv4PortMatch[1];
  }
  return null;
}

/**
 * Rate-limit key for an IP: IPv4 as is (also when IPv4-mapped), IPv6 reduced to
 * its /64 prefix, since one subscriber usually holds a whole /64 and could rotate.
 */
export function ipRateLimitKey(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) return mapped[1];
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.includes('::') ? ip.split('::') : [ip, undefined];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const width = (parts: string[]) => parts.reduce((n, g) => n + (g.includes('.') ? 2 : 1), 0);
  const groups = tail === undefined ? h : [...h, ...Array(8 - width(h) - width(t)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

function extractValidIpCandidate(raw: string | string[] | undefined): string | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val !== 'string') return null;
  const first = val.split(',')[0];
  return normalizeIpCandidate(first);
}

/**
 * Resolves the rightmost valid IP from an `x-forwarded-for` chain.
 * Attackers can prepend fake leftmost entries; trusted edge proxies append
 * the connecting peer address at the right edge of the header.
 */
function extractRightmostIpCandidate(raw: string | string[] | undefined): string | null {
  const val = Array.isArray(raw) ? raw[raw.length - 1] : raw;
  if (typeof val !== 'string') return null;
  const parts = val.split(',');
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const candidate = normalizeIpCandidate(parts[i]);
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves client IP while defending against spoofed client-supplied headers:
 * - On Vercel, prefers Vercel's platform-injected `x-vercel-forwarded-for`,
 *   then `x-real-ip` / rightmost `x-forwarded-for` / socket IP, never client-spoofable `cf-connecting-ip`.
 * - Outside Vercel, prefers Express `req.ip` / `req.socket.remoteAddress`,
 *   falling back to `x-real-ip` and rightmost `x-forwarded-for`.
 */
export function resolveClientIp(
  req: MinimalHeaderRequest,
  env: NodeJS.ProcessEnv = process.env
): string {
  // Only ever used as a rate-limit key, so IPv6 comes back as its /64 prefix.
  return ipRateLimitKey(resolveRawClientIp(req, env));
}

function resolveRawClientIp(req: MinimalHeaderRequest, env: NodeJS.ProcessEnv): string {
  const onVercel = env.VERCEL === '1' || Boolean(env.VERCEL);

  if (onVercel) {
    return (
      extractValidIpCandidate(req.headers['x-vercel-forwarded-for']) ||
      extractValidIpCandidate(req.headers['x-real-ip']) ||
      extractRightmostIpCandidate(req.headers['x-forwarded-for']) ||
      extractValidIpCandidate(req.ip) ||
      extractValidIpCandidate(req.socket?.remoteAddress ?? undefined) ||
      'unknown-ip'
    );
  }

  return (
    extractValidIpCandidate(req.ip) ||
    extractValidIpCandidate(req.socket?.remoteAddress ?? undefined) ||
    extractValidIpCandidate(req.headers['x-real-ip']) ||
    extractRightmostIpCandidate(req.headers['x-forwarded-for']) ||
    'unknown-ip'
  );
}

/**
 * Checks distributed rate limits via Upstash Redis.
 * Returns `true` if a response (`429` or `503`) was written and handler must exit.
 */
// K1-FU2: record why and how long each fail-closed 503 took. Never log the identifier (IP or session id).
function logFailClosed(policies: RateLimitPolicy[], err: any, startedAt: number): void {
  console.error(
    JSON.stringify({
      level: 'error',
      message: 'Rate limiter unavailable (fail-closed 503)',
      policies: policies.map((p) => p.name),
      error: redactLogText(err?.message || 'Redis unavailable'),
      durationMs: Date.now() - startedAt,
    })
  );
}

export async function enforceDistributedRateLimit(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  policy: RateLimitPolicy,
  identifier: string
): Promise<boolean> {
  const startedAt = Date.now();
  try {
    const backend = getUpstashBackend();
    const decision = await backend.limit(policy, identifier);
    const nowMs = Date.now();
    const retryAfterSec = Math.max(1, Math.ceil((decision.resetMs - nowMs) / 1000));

    res.setHeader('RateLimit-Limit', String(decision.limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, decision.remaining)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(decision.resetMs / 1000)));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: policy.message,
        code: 'RATE_LIMITED',
        retryAfter: retryAfterSec,
        status: 429,
      });
      return true;
    }

    return false;
  } catch (err: any) {
    if (policy.failMode === 'open') {
      console.warn(
        JSON.stringify({
          level: 'warn',
          message: `Rate limiter degraded (fail-open) on ${policy.name}`,
          error: redactLogText(err?.message || 'Redis unavailable'),
        })
      );
      return false;
    }

    logFailClosed([policy], err, startedAt);
    res.status(503).json({
      error: 'Security rate-limiting service is currently unavailable. Please try again shortly.',
      code: 'RATE_LIMIT_UNAVAILABLE',
      status: 503,
    });
    return true;
  }
}

export interface ParallelRateLimitCheck {
  policy: RateLimitPolicy;
  identifier: string;
}

/**
 * Executes multiple independent distributed rate-limit checks concurrently via
 * `Promise.all` to avoid multiplying Redis RTTs while preserving strict 429 / 503 enforcement.
 */
export async function enforceDistributedRateLimitsParallel(
  _req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  checks: ParallelRateLimitCheck[]
): Promise<boolean> {
  if (checks.length === 0) return false;
  const startedAt = Date.now();
  try {
    const backend = getUpstashBackend();
    const evaluated = await Promise.all(
      checks.map(async ({ policy, identifier }) => ({
        policy,
        decision: await backend.limit(policy, identifier),
      }))
    );

    const nowMs = Date.now();
    const blocked = evaluated.filter((item) => !item.decision.allowed);
    if (blocked.length > 0) {
      const primary = blocked[0];
      const maxRetrySec = blocked.reduce((max, item) => {
        const sec = Math.max(1, Math.ceil((item.decision.resetMs - nowMs) / 1000));
        return Math.max(max, sec);
      }, 1);

      res.setHeader('RateLimit-Limit', String(primary.decision.limit));
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('RateLimit-Reset', String(Math.ceil(primary.decision.resetMs / 1000)));
      res.setHeader('Retry-After', String(maxRetrySec));
      res.status(429).json({
        error: primary.policy.message,
        code: 'RATE_LIMITED',
        retryAfter: maxRetrySec,
        status: 429,
      });
      return true;
    }

    const tightest = evaluated.reduce((min, item) =>
      item.decision.remaining < min.decision.remaining ? item : min
    );
    res.setHeader('RateLimit-Limit', String(tightest.decision.limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, tightest.decision.remaining)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(tightest.decision.resetMs / 1000)));
    return false;
  } catch (err: any) {
    const allOpen = checks.every((c) => c.policy.failMode === 'open');
    if (allOpen) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          message: 'Rate limiter degraded (fail-open) on parallel check',
          error: redactLogText(err?.message || 'Redis unavailable'),
        })
      );
      return false;
    }

    logFailClosed(checks.map((c) => c.policy), err, startedAt);
    res.status(503).json({
      error: 'Security rate-limiting service is currently unavailable. Please try again shortly.',
      code: 'RATE_LIMIT_UNAVAILABLE',
      status: 503,
    });
    return true;
  }
}

export async function storeOneTimeKey(key: string, value: string, ttlSeconds: number): Promise<void> {
  try {
    const backend = getUpstashBackend();
    await backend.setKey(key, value, ttlSeconds);
  } catch (err: any) {
    if (err instanceof RateLimitUnavailableError) throw err;
    throw new RateLimitUnavailableError(err?.message || 'Redis unavailable while storing single-use token.');
  }
}

export async function consumeOneTimeKey(key: string): Promise<string | null> {
  try {
    const backend = getUpstashBackend();
    if (typeof backend.consumeKey === 'function') {
      return await backend.consumeKey(key);
    }
    throw new RateLimitUnavailableError('Atomic single-use key consumption is not supported by rate-limit backend.');
  } catch (err: any) {
    if (err instanceof RateLimitUnavailableError) throw err;
    throw new RateLimitUnavailableError(err?.message || 'Redis unavailable while consuming single-use token.');
  }
}

export async function revokeGuestSessionInStore(sid: string, ttlSeconds: number): Promise<void> {
  try {
    const backend = getUpstashBackend();
    await backend.setKey(`taxsense:revoked:guest:${sid}`, '1', ttlSeconds);
  } catch (err: any) {
    if (err instanceof RateLimitUnavailableError) throw err;
    throw new RateLimitUnavailableError(err?.message || 'Redis unavailable during guest revocation.');
  }
}

export async function isGuestSessionRevokedInStore(sid: string): Promise<boolean> {
  try {
    const backend = getUpstashBackend();
    const value = await backend.getKey(`taxsense:revoked:guest:${sid}`);
    return value !== null;
  } catch (err: any) {
    if (err instanceof RateLimitUnavailableError) throw err;
    throw new RateLimitUnavailableError(err?.message || 'Redis unavailable during guest session check.');
  }
}

export async function pingRedis(): Promise<void> {
  try {
    const backend = getUpstashBackend();
    await backend.getKey('taxsense:health:ping');
  } catch (err: any) {
    if (err instanceof RateLimitUnavailableError) throw err;
    throw new RateLimitUnavailableError(err?.message || 'Redis unavailable during health check.');
  }
}

export function setRateLimitBackendForTests(backend: DistributedRateLimitBackend | null): void {
  testBackendOverride = backend;
}

export function resetRateLimitCacheForTests(): void {
  testBackendOverride = null;
  cachedRedis = null;
  cachedRedisSignature = '';
  cachedLimiters.clear();
}
