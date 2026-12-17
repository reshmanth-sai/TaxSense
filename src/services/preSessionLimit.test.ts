import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/security/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/security/session')>();
  return { ...actual, resolveVerifiedSession: vi.fn(async () => ({ kind: 'guest', sid: 'g1' })) };
});

import { resolveVerifiedSession } from '../../services/security/session';
import { runApiSecurityGate } from '../../services/security/http';
import {
  ipRateLimitKey,
  resolveClientIp,
  setRateLimitBackendForTests,
  type DistributedRateLimitBackend,
} from '../../services/rateLimit';

function fakeRes() {
  const res: any = { statusCode: 200, headers: {}, body: null };
  res.setHeader = (k: string, v: any) => void (res.headers[k] = v);
  res.status = (code: number) => {
    res.statusCode = code;
    return { json: (b: any) => void (res.body = b) };
  };
  return res;
}

function backend(blockedPolicy?: string, seen: string[] = []): DistributedRateLimitBackend {
  return {
    async limit(policy, identifier) {
      seen.push(`${policy.name}|${identifier}`);
      const allowed = policy.name !== blockedPolicy;
      return { allowed, limit: policy.limit, remaining: allowed ? 1 : 0, resetMs: Date.now() + 60_000 };
    },
    async setKey() {},
    async getKey() {
      return null;
    },
  };
}

const req = { method: 'GET', headers: {}, ip: '203.0.113.9' } as any;

describe('finding 18: per-IP limit before the session database read', () => {
  afterEach(() => {
    setRateLimitBackendForTests(null);
    vi.mocked(resolveVerifiedSession).mockClear();
  });

  it('a blocked IP gets 429 and the session is never read', async () => {
    setRateLimitBackendForTests(backend('api_ip_pre_session'));
    const res = fakeRes();
    const gate = await runApiSecurityGate(req, res, { allowedMethods: ['GET'], requireSession: 'any' });
    expect(gate.ok).toBe(false);
    expect(res.statusCode).toBe(429);
    expect(resolveVerifiedSession).not.toHaveBeenCalled();
  });

  it('an allowed IP goes on to the session read', async () => {
    setRateLimitBackendForTests(backend());
    const gate = await runApiSecurityGate(req, fakeRes(), { allowedMethods: ['GET'], requireSession: 'any' });
    expect(gate.ok).toBe(true);
    expect(resolveVerifiedSession).toHaveBeenCalledTimes(1);
  });

  it('S-01: AI requests also count against one global daily ceiling', async () => {
    const seen: string[] = [];
    setRateLimitBackendForTests(backend(undefined, seen));
    await runApiSecurityGate(req, fakeRes(), {
      allowedMethods: ['GET'],
      requireSession: 'any',
      rateLimitCategory: 'ai',
    });
    expect(seen).toContain('ai_global_daily|global');

    setRateLimitBackendForTests(backend('ai_global_daily'));
    const res = fakeRes();
    const gate = await runApiSecurityGate(req, res, {
      allowedMethods: ['GET'],
      requireSession: 'any',
      rateLimitCategory: 'ai',
    });
    expect(gate.ok).toBe(false);
    expect(res.statusCode).toBe(429);
  });
});

describe('S-01: IPv6 addresses are limited per /64', () => {
  it('keeps IPv4, unwraps IPv4-mapped IPv6, and reduces IPv6 to its /64', () => {
    expect(ipRateLimitKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipRateLimitKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(ipRateLimitKey('2001:db8:aa:bb:1:2:3:4')).toBe('2001:db8:aa:bb::/64');
    expect(ipRateLimitKey('2001:db8:aa:bb::9')).toBe('2001:db8:aa:bb::/64');
    expect(ipRateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipRateLimitKey('::1')).toBe('0:0:0:0::/64');
    expect(ipRateLimitKey('2001:DB8:AA:BB::1')).toBe('2001:db8:aa:bb::/64');
    expect(ipRateLimitKey('2001:db8:aa:bc::1')).not.toBe(ipRateLimitKey('2001:db8:aa:bb::1'));
  });

  it('resolveClientIp returns the /64 key for an IPv6 client', () => {
    expect(resolveClientIp({ headers: {}, ip: '2001:db8:aa:bb:ffff::1' } as any, {})).toBe('2001:db8:aa:bb::/64');
    expect(resolveClientIp({ headers: {}, ip: '::ffff:198.51.100.4' } as any, {})).toBe('198.51.100.4');
  });
});
