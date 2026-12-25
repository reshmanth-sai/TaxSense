import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRedisTestNamespace } from './guards';

/**
 * K1 against the real Upstash database. Every key lives under this run's
 * tstest: namespace and is deleted in afterAll (0 keys must remain).
 * The outage case uses a deliberately wrong token: it never touches data.
 */
const ns = createRedisTestNamespace();
const ENV_KEYS = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'RATE_LIMIT_TIMEOUT_MS'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

// A local server that accepts connections and never answers: a real network
// stall for the real @upstash/redis client (nothing mocked).
let blackhole: net.Server;
let blackholeUrl = '';
const held: net.Socket[] = [];
beforeAll(async () => {
  blackhole = net.createServer((socket) => { held.push(socket); });
  await new Promise<void>((resolve) => blackhole.listen(0, '127.0.0.1', resolve));
  blackholeUrl = `http://127.0.0.1:${(blackhole.address() as net.AddressInfo).port}`;
});

const policy = (name: string, failMode: 'closed' | 'open' = 'closed') => ({
  name: `tstest_${name}`,
  prefix: `${ns.prefix}rl:${name}`,
  limit: 2,
  windowSeconds: 60,
  windowSpec: '60 s' as const,
  message: 'Test limit reached.',
  failMode,
});

function fakeRes() {
  const captured: { status?: number; body?: any; headers: Record<string, string> } = { headers: {} };
  const res = {
    setHeader(name: string, value: string) { captured.headers[name] = value; },
    status(code: number) { captured.status = code; return res; },
    json(body: unknown) { captured.body = body; return res; },
  };
  return { res, captured };
}
const req = { headers: {}, method: 'POST' } as any;

async function load() {
  vi.resetModules();
  return import('../../services/rateLimit');
}

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

afterAll(async () => {
  for (const socket of held) socket.destroy();
  await new Promise((resolve) => blackhole.close(resolve));
  const { remaining } = await ns.cleanup();
  expect(remaining).toBe(0);
});

describe('K1 on real Upstash', () => {
  it('normal path still decides: allows up to the limit, then 429', async () => {
    const rl = await load();
    const p = policy('normal');
    const outcomes: Array<number | 'allowed'> = [];
    for (let i = 0; i < 3; i++) {
      const { res, captured } = fakeRes();
      const handled = await rl.enforceDistributedRateLimit(req, res, p, 'client-1');
      outcomes.push(handled ? captured.status! : 'allowed');
    }
    expect(outcomes).toEqual(['allowed', 'allowed', 429]);
  });

  it('single-use keys still work: stored once, consumed once', async () => {
    const rl = await load();
    const key = ns.key('nonce');
    await rl.storeOneTimeKey(key, 'value-1', 60);
    expect(await rl.consumeOneTimeKey(key)).not.toBeNull();
    expect(await rl.consumeOneTimeKey(key)).toBeNull();
  });

  it('an outage (wrong token) fails closed with 503, and open policies pass', async () => {
    process.env.UPSTASH_REDIS_REST_TOKEN = 'tstest-deliberately-wrong-token';
    const rl = await load();
    const closed = fakeRes();
    expect(await rl.enforceDistributedRateLimit(req, closed.res, policy('outage'), 'client-1')).toBe(true);
    expect(closed.captured.status).toBe(503);
    expect(closed.captured.body?.code).toBe('RATE_LIMIT_UNAVAILABLE');
    const open = fakeRes();
    expect(await rl.enforceDistributedRateLimit(req, open.res, policy('outage_open', 'open'), 'client-1')).toBe(false);
    await expect(rl.consumeOneTimeKey(ns.key('nonce-outage'))).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
    await expect(rl.storeOneTimeKey(ns.key('nonce-outage'), '1', 60)).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
    await expect(rl.isGuestSessionRevokedInStore('tstest-sid')).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
    await expect(rl.revokeGuestSessionInStore('tstest-sid', 60)).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
  });

  it('a real network stall fails closed within the bound (the K1 bug)', async () => {
    process.env.UPSTASH_REDIS_REST_URL = blackholeUrl;
    process.env.RATE_LIMIT_TIMEOUT_MS = '300';
    const rl = await load();
    const start = Date.now();
    const closed = fakeRes();
    expect(await rl.enforceDistributedRateLimit(req, closed.res, policy('stall'), 'client-1')).toBe(true);
    expect(closed.captured.status).toBe(503);
    expect(Date.now() - start).toBeLessThan(1500);
    const keyStart = Date.now();
    await expect(rl.consumeOneTimeKey(ns.key('nonce-stall'))).rejects.toBeInstanceOf(rl.RateLimitUnavailableError);
    expect(Date.now() - keyStart).toBeLessThan(1500);
  }, 15_000);
});
