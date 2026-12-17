import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  enforceSameOrigin,
  enforceDistributedRateLimit,
  enforceDistributedRateLimitsParallel,
  resolveClientIp,
  setRateLimitBackendForTests,
  resetRateLimitCacheForTests,
  AUTH_IP_RATE_LIMIT,
  AI_IP_BURST_LIMIT,
  AI_SESSION_MINUTE_LIMIT,
  HEALTH_RATE_LIMIT,
  DistributedRateLimitBackend,
} from '../../services/rateLimit';
import { apiJsonErrorHandler } from '../../services/security/http';
import healthHandler from '../../api/health';

function createMockResponse() {
  const headers: Record<string, any> = {};
  const res: any = {
    statusCode: 200,
    headers,
    body: null,
    setHeader: vi.fn((key: string, val: any) => {
      headers[key] = val;
    }),
    getHeader: vi.fn((key: string) => headers[key]),
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return {
        json: vi.fn((body: any) => {
          res.body = body;
        }),
      };
    }),
  };
  return res;
}

describe('Origin & CORS Security Enforcement', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects cross-site requests identified by Sec-Fetch-Site', () => {
    const req = {
      method: 'POST',
      headers: {
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil-tracker.example.com',
      },
    };
    const res = createMockResponse();

    const blocked = enforceSameOrigin(req, res);
    expect(blocked).toBe(true);
    expect(res.statusCode).toBe(403);
  });

  it('rejects arbitrary *.vercel.app origins instead of trusting wildcard subdomains', () => {
    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '1';
    process.env.APP_URL = 'https://taxsense-official.vercel.app';
    process.env.VERCEL_URL = 'taxsense-official.vercel.app';

    const req = {
      method: 'POST',
      headers: {
        origin: 'https://attacker-clone.vercel.app',
        host: 'taxsense-official.vercel.app',
      },
    };
    const res = createMockResponse();

    const blocked = enforceSameOrigin(req, res, process.env);
    expect(blocked).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(res.body?.error).toContain('Unauthorized origin');
  });

  it('rejects POST requests missing an Origin header', () => {
    const req = {
      method: 'POST',
      headers: {
        host: 'taxsense-official.vercel.app',
      },
    };
    const res = createMockResponse();

    const blocked = enforceSameOrigin(req, res);
    expect(blocked).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(res.body?.error).toContain('Origin header is required');
  });

  it('allows idempotent GET requests from same site when Origin header is omitted', () => {
    const req = {
      method: 'GET',
      headers: {
        host: 'taxsense-official.vercel.app',
        'sec-fetch-site': 'same-origin',
      },
    };
    const res = createMockResponse();

    expect(enforceSameOrigin(req, res)).toBe(false);
    expect(res.statusCode).toBe(200);
  });

  it('allows requests from explicitly configured APP_URL and sets strict Vary + CORS headers', () => {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://taxsense.example.in';

    const req = {
      method: 'POST',
      headers: {
        origin: 'https://taxsense.example.in',
        host: 'taxsense.example.in',
        'sec-fetch-site': 'same-origin',
      },
    };
    const res = createMockResponse();

    expect(enforceSameOrigin(req, res, process.env)).toBe(false);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://taxsense.example.in');
    expect(res.headers['Access-Control-Allow-Credentials']).toBe('true');
    expect(res.headers['Vary']).toBe('Origin');
  });

  it('allows localhost origins only in non-production environments', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.VERCEL;
    const req = {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        host: 'localhost:3000',
      },
    };
    const res = createMockResponse();
    expect(enforceSameOrigin(req, res, process.env)).toBe(false);

    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://prod.taxsense.in';
    const prodRes = createMockResponse();
    expect(enforceSameOrigin(req, prodRes, process.env)).toBe(true);
    expect(prodRes.statusCode).toBe(403);
  });

  it('rejects requests in production when origin allowlist is unconfigured even if Host header matches Origin', () => {
    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '1';
    delete process.env.APP_URL;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    delete process.env.VERCEL_BRANCH_URL;

    const req = {
      method: 'POST',
      headers: {
        origin: 'https://spoofed-host.example.com',
        host: 'spoofed-host.example.com',
      },
    };
    const res = createMockResponse();

    expect(enforceSameOrigin(req, res, process.env)).toBe(true);
    expect(res.statusCode).toBe(403);
  });

  it('enforces exact scheme and port matching and rejects spoofed Host in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '1';
    process.env.APP_URL = 'https://taxsense.in';
    process.env.ALLOWED_ORIGINS = 'https://preview.taxsense.in:8443';

    // Wrong scheme (http vs https)
    const wrongSchemeRes = createMockResponse();
    expect(
      enforceSameOrigin(
        { method: 'POST', headers: { origin: 'http://taxsense.in', host: 'taxsense.in' } },
        wrongSchemeRes,
        process.env
      )
    ).toBe(true);
    expect(wrongSchemeRes.statusCode).toBe(403);

    // Wrong port (:9443 vs :8443)
    const wrongPortRes = createMockResponse();
    expect(
      enforceSameOrigin(
        { method: 'POST', headers: { origin: 'https://preview.taxsense.in:9443', host: 'preview.taxsense.in:9443' } },
        wrongPortRes,
        process.env
      )
    ).toBe(true);
    expect(wrongPortRes.statusCode).toBe(403);

    // Exact origin + port succeeds
    const validRes = createMockResponse();
    expect(
      enforceSameOrigin(
        { method: 'POST', headers: { origin: 'https://preview.taxsense.in:8443', host: 'evil-spoof.example.com' } },
        validRes,
        process.env
      )
    ).toBe(false);
    expect(validRes.headers['Access-Control-Allow-Origin']).toBe('https://preview.taxsense.in:8443');
  });
});

describe('Proxy IP Resolution & Spoof Protection', () => {
  it('prefers Vercel platform x-vercel-forwarded-for over spoofable cf-connecting-ip', () => {
    const req = {
      headers: {
        'cf-connecting-ip': '198.51.100.99',
        'x-vercel-forwarded-for': '203.0.113.42',
        'x-forwarded-for': '198.51.100.1, 203.0.113.42',
      },
    };
    const ip = resolveClientIp(req, { VERCEL: '1' });
    expect(ip).toBe('203.0.113.42');
  });

  it('uses the rightmost proxy-appended IP on x-forwarded-for rather than leftmost spoofed IP', () => {
    const req = {
      headers: {
        'x-forwarded-for': '198.51.100.99, 10.0.0.5, 203.0.113.77',
      },
    };
    expect(resolveClientIp(req, { VERCEL: '1' })).toBe('203.0.113.77');
    expect(resolveClientIp(req, {})).toBe('203.0.113.77');
  });

  it('collapses malformed non-IP header values to unknown-ip instead of polluting Redis keys', () => {
    const req = {
      headers: {
        'x-vercel-forwarded-for': 'invalid-host;drop-key',
      },
    };
    const ip = resolveClientIp(req, { VERCEL: '1' });
    expect(ip).toBe('unknown-ip');
  });
});

describe('Distributed Rate Limiting & Fail-Closed/Fail-Open Policies', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetRateLimitCacheForTests();
  });

  afterEach(() => {
    resetRateLimitCacheForTests();
    process.env = { ...originalEnv };
  });

  it('enforces shared quota across simulated separate serverless instances and emits Retry-After on 429', async () => {
    const sharedCounters = new Map<string, number>();
    const createMockRedisBackend = (): DistributedRateLimitBackend => ({
      async limit(policy, identifier) {
        const key = `${policy.prefix}:${identifier}`;
        const next = (sharedCounters.get(key) || 0) + 1;
        sharedCounters.set(key, next);
        return {
          allowed: next <= policy.limit,
          limit: policy.limit,
          remaining: Math.max(0, policy.limit - next),
          resetMs: Date.now() + 30_000,
        };
      },
      async setKey() {},
      async getKey() {
        return null;
      },
    });

    // Simulate Instance A exhausting all but one auth attempt, and Instance B hitting the last & one over
    setRateLimitBackendForTests(createMockRedisBackend());
    const req = { method: 'POST', headers: {} };

    for (let i = 0; i < AUTH_IP_RATE_LIMIT.limit - 1; i++) {
      expect(
        await enforceDistributedRateLimit(req, createMockResponse(), AUTH_IP_RATE_LIMIT, 'ip:1.2.3.4')
      ).toBe(false);
    }

    // Simulated cold start on Instance B swaps backend wrapper while sharing external Redis state
    setRateLimitBackendForTests(createMockRedisBackend());
    const allowedRes = createMockResponse();
    expect(
      await enforceDistributedRateLimit(req, allowedRes, AUTH_IP_RATE_LIMIT, 'ip:1.2.3.4')
    ).toBe(false);
    expect(allowedRes.headers['RateLimit-Remaining']).toBe('0');

    const blockedRes = createMockResponse();
    expect(
      await enforceDistributedRateLimit(req, blockedRes, AUTH_IP_RATE_LIMIT, 'ip:1.2.3.4')
    ).toBe(true);
    expect(blockedRes.statusCode).toBe(429);
    expect(Number(blockedRes.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
    expect(blockedRes.body?.code).toBe('RATE_LIMITED');
  });

  it('fails closed (503) on AI and Auth endpoints when Upstash Redis is unconfigured or unavailable', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    setRateLimitBackendForTests(null);

    const resUnconfigured = createMockResponse();
    const blockedUnconfigured = await enforceDistributedRateLimit(
      { method: 'POST', headers: {} },
      resUnconfigured,
      AI_IP_BURST_LIMIT,
      'ip:1.2.3.4'
    );
    expect(blockedUnconfigured).toBe(true);
    expect(resUnconfigured.statusCode).toBe(503);
    expect(resUnconfigured.body?.code).toBe('RATE_LIMIT_UNAVAILABLE');

    setRateLimitBackendForTests({
      async limit() {
        throw new Error('ECONNREFUSED Upstash Redis timeout');
      },
      async setKey() {},
      async getKey() {
        return null;
      },
    });

    const resDown = createMockResponse();
    const blockedDown = await enforceDistributedRateLimit(
      { method: 'POST', headers: {} },
      resDown,
      AUTH_IP_RATE_LIMIT,
      'ip:1.2.3.4'
    );
    expect(blockedDown).toBe(true);
    expect(resDown.statusCode).toBe(503);
  });

  it('fails open on /api/health when Redis is unavailable without leaking secret values', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.GEMINI_API_KEY = 'fake-gemini-key-should-never-appear-in-response';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    setRateLimitBackendForTests(null);

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    // Direct policy test
    const blocked = await enforceDistributedRateLimit(req, res, HEALTH_RATE_LIMIT, 'ip:1.2.3.4');
    expect(blocked).toBe(false);

    // Route handler test
    await healthHandler(req, res);
    expect([200, 503]).toContain(res.statusCode);
    expect(res.headers['Cache-Control']).toBe('no-store, max-age=0');
    expect(JSON.stringify(res.body)).not.toContain('fake-gemini-key');
    expect(res.body.dependencies.redis).toBe(false);
    expect(res.body.dependencies.ai).toBe(true);
  });

  it('evaluates parallel AI rate-limit checks and blocks cleanly with 429 on quota breach', async () => {
    const seenChecks: string[] = [];
    setRateLimitBackendForTests({
      async limit(policy, identifier) {
        seenChecks.push(`${policy.name}:${identifier}`);
        const exceeded = policy.name === 'ai_session_minute';
        return {
          allowed: !exceeded,
          limit: policy.limit,
          remaining: exceeded ? 0 : policy.limit - 1,
          resetMs: Date.now() + 25_000,
        };
      },
      async setKey() {},
      async getKey() {
        return null;
      },
    });

    const res = createMockResponse();
    const blocked = await enforceDistributedRateLimitsParallel({ method: 'POST', headers: {} }, res, [
      { policy: AI_IP_BURST_LIMIT, identifier: 'ip:1.2.3.4' },
      { policy: AI_SESSION_MINUTE_LIMIT, identifier: 'user:usr-1' },
    ]);

    expect(blocked).toBe(true);
    expect(seenChecks).toEqual(['ai_ip_burst:ip:1.2.3.4', 'ai_session_minute:user:usr-1']);
    expect(res.statusCode).toBe(429);
    expect(res.body?.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
  });

  it('returns consistent JSON error responses for malformed JSON (400) and oversized payloads (413) via Express error middleware', () => {
    const malformedRes = createMockResponse();
    const syntaxErr = Object.assign(new SyntaxError('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    });
    apiJsonErrorHandler(syntaxErr, {}, malformedRes, () => {});
    expect(malformedRes.statusCode).toBe(400);
    expect(malformedRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
    expect(malformedRes.body?.code).toBe('INVALID_JSON');

    const tooLargeRes = createMockResponse();
    const payloadErr = Object.assign(new Error('request entity too large'), {
      status: 413,
      type: 'entity.too.large',
    });
    apiJsonErrorHandler(payloadErr, {}, tooLargeRes, () => {});
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
    expect(tooLargeRes.body?.code).toBe('PAYLOAD_TOO_LARGE');

    const unknownRes = createMockResponse();
    apiJsonErrorHandler(new Error('sensitive internal stack info'), {}, unknownRes, () => {});
    expect(unknownRes.statusCode).toBe(500);
    expect(unknownRes.body?.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(unknownRes.body)).not.toContain('sensitive internal stack info');
  });
});
