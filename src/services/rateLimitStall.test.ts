import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * K1: a stalled Redis must never switch rate limits off.
 *
 * These tests run the real Upstash adapter in services/rateLimit.ts and the
 * real @upstash/ratelimit SDK. Only the network client (@upstash/redis) is
 * replaced, by one whose every command never answers: a Redis stall.
 *
 * The SDK on its own resolves a stalled limit() after 5 s as
 * { success: true, reason: 'timeout' }, i.e. "allowed".
 */
// 'stall': every command never answers. 'late-reject': every command fails,
// but only after the bound has already expired.
const redisMode = vi.hoisted(() => ({ value: 'stall' as 'stall' | 'late-reject', lateMs: 0, message: 'late redis failure' }));

vi.mock('@upstash/redis', () => {
  class StalledRedis {
    constructor(_config: unknown) {
      return new Proxy(this, {
        get(_target, prop) {
          // Not thenable, or awaiting the client itself would hang.
          if (prop === 'then') return undefined;
          // Synchronous in the real client (a header merge, never throws).
          if (prop === 'addTelemetry') return () => undefined;
          return () =>
            redisMode.value === 'stall'
              ? new Promise(() => {})
              : new Promise((_, reject) => setTimeout(() => reject(new Error(redisMode.message)), redisMode.lateMs));
        },
      });
    }
  }
  return { Redis: StalledRedis };
});

const BOUND_MS = 300; // RATE_LIMIT_TIMEOUT_MS used below
const SLACK_MS = 1000; // generous scheduling slack; far below the SDK's 5 s

type Captured = { status?: number; body?: any; headers: Record<string, string> };

function fakeRes() {
  const captured: Captured = { headers: {} };
  const res = {
    setHeader(name: string, value: string) {
      captured.headers[name] = value;
    },
    status(code: number) {
      captured.status = code;
      return res;
    },
    json(body: unknown) {
      captured.body = body;
      return res;
    },
  };
  return { res, captured };
}

const req = { headers: {}, method: 'POST' } as any;

async function load() {
  vi.resetModules();
  return import('../../services/rateLimit');
}

async function timed<T>(fn: () => Promise<T>) {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

const ENV_KEYS = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'RATE_LIMIT_TIMEOUT_MS'] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.UPSTASH_REDIS_REST_URL = 'https://stalled.example.invalid';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'stalled-test-token';
  process.env.RATE_LIMIT_TIMEOUT_MS = String(BOUND_MS);
  redisMode.value = 'stall';
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('K1 rate limits fail closed when Redis stalls', () => {
  it('a fail-closed policy answers 503 within the bound instead of allowing the request', async () => {
    const rl = await load();
    const { res, captured } = fakeRes();
    const { value: handled, ms } = await timed(() =>
      rl.enforceDistributedRateLimit(req, res, rl.AUTH_IP_RATE_LIMIT, '203.0.113.7')
    );
    expect(handled).toBe(true);
    expect(captured.status).toBe(503);
    expect(captured.body?.code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(ms).toBeLessThan(BOUND_MS + SLACK_MS);
  }, 10_000);

  it('a fail-open policy lets the request through within the bound', async () => {
    const rl = await load();
    const { res, captured } = fakeRes();
    const { value: handled, ms } = await timed(() =>
      rl.enforceDistributedRateLimit(req, res, rl.HEALTH_RATE_LIMIT, '203.0.113.7')
    );
    expect(handled).toBe(false);
    expect(captured.status).toBeUndefined();
    expect(ms).toBeLessThan(BOUND_MS + SLACK_MS);
  }, 10_000);

  it('parallel checks with any fail-closed policy answer 503 within the bound', async () => {
    const rl = await load();
    const { res, captured } = fakeRes();
    const { value: handled, ms } = await timed(() =>
      rl.enforceDistributedRateLimitsParallel(req, res, [
        { policy: rl.AI_SESSION_MINUTE_LIMIT, identifier: 'sess-1' },
        { policy: rl.AI_IP_BURST_LIMIT, identifier: '203.0.113.7' },
      ])
    );
    expect(handled).toBe(true);
    expect(captured.status).toBe(503);
    expect(captured.body?.code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(ms).toBeLessThan(BOUND_MS + SLACK_MS);
  }, 10_000);

  // K1-FU2: every fail-closed 503 leaves one log line with why and how long,
  // without the identifier (IP or session id) or any credential.
  function closedLogs(spy: ReturnType<typeof vi.spyOn>) {
    return spy.mock.calls
      .map((args) => JSON.parse(String(args[0])))
      .filter((line) => line.message === 'Rate limiter unavailable (fail-closed 503)');
  }

  it('a fail-closed 503 logs the policy, reason and duration, without the identifier', async () => {
    const rl = await load();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { res } = fakeRes();
      await rl.enforceDistributedRateLimit(req, res, rl.AUTH_IP_RATE_LIMIT, '203.0.113.7');
      const logs = closedLogs(spy);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ level: 'error', policies: [rl.AUTH_IP_RATE_LIMIT.name] });
      expect(logs[0].error).toMatch(/did not answer/);
      expect(logs[0].durationMs).toBeGreaterThanOrEqual(BOUND_MS - 50);
      const raw = spy.mock.calls.map((a) => String(a[0])).join('\n');
      expect(raw).not.toContain('203.0.113.7');
      expect(raw).not.toContain('stalled-test-token');
    } finally {
      spy.mockRestore();
    }
  }, 10_000);

  // Upstash appends the failed command, whose key holds the IP or session id, to its error text.
  it('a rejected Redis token is logged with its reason but without the quoted command', async () => {
    const { logEvent, redactLogText } = await import('../../services/log');
    const text =
      'WRONGPASS invalid or missing auth token., command was: [["evalsha","abc",1,"taxsense:rl:api_ip:ip:203.0.113.7:1",300]]';
    expect(redactLogText(text)).toBe('WRONGPASS invalid or missing auth token. [COMMAND REDACTED]');

    const rl = await load();
    Object.assign(redisMode, { value: 'late-reject', lateMs: 0, message: text });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { res } = fakeRes();
      await rl.enforceDistributedRateLimit(req, res, rl.AUTH_IP_RATE_LIMIT, '203.0.113.7');
      logEvent('error', 'x', { errorMessage: text });
      const raw = spy.mock.calls.map((args) => String(args[0])).join('\n');
      expect(raw).toContain('WRONGPASS');
      expect(raw).not.toContain('203.0.113.7');
    } finally {
      spy.mockRestore();
      Object.assign(redisMode, { value: 'stall', message: 'late redis failure' });
    }
  });

  it('a parallel fail-closed 503 logs every policy once, without identifiers', async () => {
    const rl = await load();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { res } = fakeRes();
      await rl.enforceDistributedRateLimitsParallel(req, res, [
        { policy: rl.AI_SESSION_MINUTE_LIMIT, identifier: 'sess-1' },
        { policy: rl.AI_IP_BURST_LIMIT, identifier: '203.0.113.7' },
      ]);
      const logs = closedLogs(spy);
      expect(logs).toHaveLength(1);
      expect(logs[0].policies).toEqual([rl.AI_SESSION_MINUTE_LIMIT.name, rl.AI_IP_BURST_LIMIT.name]);
      expect(logs[0].durationMs).toBeGreaterThanOrEqual(BOUND_MS - 50);
      const raw = spy.mock.calls.map((a) => String(a[0])).join('\n');
      expect(raw).not.toContain('sess-1');
      expect(raw).not.toContain('203.0.113.7');
    } finally {
      spy.mockRestore();
    }
  }, 10_000);

  it('a fail-open pass does not log a fail-closed error', async () => {
    const rl = await load();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { res } = fakeRes();
      await rl.enforceDistributedRateLimit(req, res, rl.HEALTH_RATE_LIMIT, '203.0.113.7');
      expect(closedLogs(spy)).toHaveLength(0);
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
  }, 10_000);

  // Single-use keys (OIDC nonce) and guest revocation have no fail-open mode:
  // a stall must surface as RateLimitUnavailableError (503) instead of hanging
  // the request until the platform kills it.
  const keyOps: Array<[string, (rl: Awaited<ReturnType<typeof load>>) => Promise<unknown>]> = [
    ['consumeOneTimeKey', (rl) => rl.consumeOneTimeKey('taxsense:oidc:nonce:test')],
    ['storeOneTimeKey', (rl) => rl.storeOneTimeKey('taxsense:oidc:nonce:test', '1', 60)],
    ['isGuestSessionRevokedInStore', (rl) => rl.isGuestSessionRevokedInStore('sid-test')],
    ['revokeGuestSessionInStore', (rl) => rl.revokeGuestSessionInStore('sid-test', 60)],
  ];
  for (const [name, call] of keyOps) {
    it(`${name} rejects with RateLimitUnavailableError within the bound`, async () => {
      const rl = await load();
      const start = Date.now();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        call(rl).then(
          () => 'resolved',
          (err) => err
        ),
        new Promise((resolve) => {
          watchdog = setTimeout(() => resolve('still hanging'), BOUND_MS + SLACK_MS);
        }),
      ]);
      clearTimeout(watchdog);
      expect(outcome).toBeInstanceOf(rl.RateLimitUnavailableError);
      expect(Date.now() - start).toBeLessThan(BOUND_MS + SLACK_MS);
    }, 10_000);
  }

  // Characterisation (review K1-F1): a Redis call that fails AFTER the bound
  // has expired must not become an unhandled rejection. Promise.race already
  // attaches a handler to the losing promise; vitest fails the run on any
  // unhandled rejection, so this test guards that property.
  it('a Redis failure after the bound causes no unhandled rejection', async () => {
    redisMode.value = 'late-reject';
    redisMode.lateMs = BOUND_MS + 100;
    const rl = await load();
    await expect(rl.consumeOneTimeKey('taxsense:oidc:nonce:late')).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
    const { res, captured } = fakeRes();
    expect(await rl.enforceDistributedRateLimit(req, res, rl.AUTH_IP_RATE_LIMIT, '203.0.113.7')).toBe(true);
    expect(captured.status).toBe(503);
    await new Promise((resolve) => setTimeout(resolve, 400)); // let the late failures land
  }, 10_000);
});
