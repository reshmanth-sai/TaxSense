import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DistributedRateLimitBackend,
  pingRedis,
  RateLimitUnavailableError,
  resetRateLimitCacheForTests,
  setRateLimitBackendForTests,
} from '../../services/rateLimit';
import {
  pingDatabase,
  resetDbClientForTests,
  setDbExecutorForTests,
  SqlExecutor,
} from '../../services/db/neonClient';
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

function createMockDbExecutor(
  onQuery?: (sql: string, params?: unknown[]) => Promise<Record<string, any>[]>
): SqlExecutor {
  return {
    async query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]> {
      if (onQuery) {
        return (await (params === undefined ? onQuery(sql) : onQuery(sql, params))) as T[];
      }
      return [{ ok: 1 }] as T[];
    },
    async transaction() {
      return [];
    },
  };
}

function createMockRedisBackend(
  onGetKey?: (key: string) => Promise<string | null>
): DistributedRateLimitBackend {
  return {
    async limit(policy) {
      return {
        allowed: true,
        limit: policy.limit,
        remaining: policy.limit - 1,
        resetMs: Date.now() + 60_000,
      };
    },
    async setKey() {},
    async getKey(key: string) {
      if (onGetKey) {
        return await onGetKey(key);
      }
      return null;
    },
  };
}

function configureReadyEnv(): void {
  process.env.GEMINI_API_KEY = 'sentinel-gemini-key-never-leak-9a4f8c2e1b';
  process.env.SESSION_SECRET = 'unleaked-sentinel-session-9a4f8c2e1b7d6035a9e4c1f8b2d70463';
  process.env.GOOGLE_CLIENT_ID = '104928374651-k9m2p7q4r8v1w3z6.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = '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ret-9a4f8c2e';
  process.env.GOOGLE_REDIRECT_URI = 'https://taxsense.example.in/api/auth/google/callback';
  process.env.APP_URL = 'https://taxsense.example.in';
  delete process.env.VERCEL;
}

describe('GET /api/health deep dependency checks', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetDbClientForTests();
    resetRateLimitCacheForTests();
    configureReadyEnv();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetDbClientForTests();
    resetRateLimitCacheForTests();
    process.env = { ...originalEnv };
  });

  it('returns 200 ok when all dependencies are configured and reachable', async () => {
    const dbQuerySpy = vi.fn(async () => [{ '?column?': 1 }]);
    const redisGetSpy = vi.fn(async () => null);
    setDbExecutorForTests(createMockDbExecutor(dbQuerySpy));
    setRateLimitBackendForTests(createMockRedisBackend(redisGetSpy));

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    await healthHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('no-store, max-age=0');
    expect(res.body.status).toBe('ok');
    expect(res.body.environment).toBe('Local Node');
    expect(typeof res.body.timestamp).toBe('string');
    expect(res.body.dependencies).toEqual({
      ai: true,
      database: true,
      redis: true,
      sessionSigning: true,
      googleOidc: true,
    });
    expect(res.body.failedChecks).toBeUndefined();
    expect(dbQuerySpy).toHaveBeenCalledWith('SELECT 1');
    expect(redisGetSpy).toHaveBeenCalledWith('taxsense:health:ping');
  });

  it('returns 503 degraded with database false and redis true when database query throws', async () => {
    setDbExecutorForTests(
      createMockDbExecutor(async () => {
        throw new Error('ECONNREFUSED database unreachable');
      })
    );
    setRateLimitBackendForTests(createMockRedisBackend());

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    await healthHandler(req, res);

    expect(res.statusCode).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies).toEqual({
      ai: true,
      database: false,
      redis: true,
      sessionSigning: true,
      googleOidc: true,
    });
    expect(res.body.failedChecks).toEqual(['database']);
  });

  it('returns 503 degraded with redis false when Redis getKey throws', async () => {
    setDbExecutorForTests(createMockDbExecutor());
    setRateLimitBackendForTests(
      createMockRedisBackend(async () => {
        throw new Error('Redis socket closed');
      })
    );

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    await healthHandler(req, res);

    expect(res.statusCode).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies).toEqual({
      ai: true,
      database: true,
      redis: false,
      sessionSigning: true,
      googleOidc: true,
    });
    expect(res.body.failedChecks).toEqual(['redis']);
  });

  it('returns 503 within 2000 ms and clears timers when a database query never resolves', async () => {
    vi.useFakeTimers();

    setDbExecutorForTests(createMockDbExecutor(() => new Promise(() => {})));
    setRateLimitBackendForTests(createMockRedisBackend());

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    const pending = healthHandler(req, res);
    await vi.advanceTimersByTimeAsync(2050);
    await pending;

    expect(res.statusCode).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies).toEqual({
      ai: true,
      database: false,
      redis: true,
      sessionSigning: true,
      googleOidc: true,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs database and redis pings in parallel within a single 2000 ms window', async () => {
    vi.useFakeTimers();

    setDbExecutorForTests(
      createMockDbExecutor(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve([{ ok: 1 }]), 1500);
          })
      )
    );
    setRateLimitBackendForTests(
      createMockRedisBackend(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(null), 1500);
          })
      )
    );

    const req = { method: 'GET', headers: {} };
    const res = createMockResponse();

    const pending = healthHandler(req, res);
    await vi.advanceTimersByTimeAsync(1500);
    await pending;

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.dependencies.database).toBe(true);
    expect(res.body.dependencies.redis).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never leaks secret env values, URLs, or error messages in production or non-production', async () => {
    const fakeGeminiKey = 'fake-gemini-secret-never-leak-111';
    const fakeSessionSecret = 'fake-session-secret-never-leak-222-padded-for-minimum-length-check';
    const fakeGoogleSecret = 'fake-google-secret-never-leak-333';
    const fakeDbUrl = 'postgres://taxsense_app:fake-db-pass-never-leak-444@db.internal.example/taxsense';
    const fakeRedisUrl = 'https://fake-redis-host-never-leak-555.upstash.io';
    const fakeRedisToken = 'fake-redis-token-never-leak-666';

    process.env.NODE_ENV = 'production';
    process.env.GEMINI_API_KEY = fakeGeminiKey;
    process.env.SESSION_SECRET = fakeSessionSecret;
    process.env.GOOGLE_CLIENT_SECRET = fakeGoogleSecret;
    process.env.APP_DATABASE_URL = fakeDbUrl;
    process.env.UPSTASH_REDIS_REST_URL = fakeRedisUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = fakeRedisToken;

    setDbExecutorForTests(
      createMockDbExecutor(async () => {
        throw new Error(`Database error connecting to ${fakeDbUrl}`);
      })
    );
    setRateLimitBackendForTests(
      createMockRedisBackend(async () => {
        throw new Error(`Redis error at ${fakeRedisUrl} with token ${fakeRedisToken}`);
      })
    );

    const req = { method: 'GET', headers: {} };
    const prodRes = createMockResponse();
    await healthHandler(req, prodRes);

    expect(prodRes.statusCode).toBe(503);
    expect(prodRes.body.status).toBe('degraded');
    expect(prodRes.body.failedChecks).toBeUndefined();
    expect(prodRes.body.message).toBeUndefined();
    expect(prodRes.body.error).toBeUndefined();

    const prodSerialized = JSON.stringify(prodRes.body);
    for (const secret of [
      fakeGeminiKey,
      fakeSessionSecret,
      fakeGoogleSecret,
      fakeDbUrl,
      'fake-db-pass-never-leak-444',
      fakeRedisUrl,
      fakeRedisToken,
    ]) {
      expect(prodSerialized).not.toContain(secret);
    }

    process.env.NODE_ENV = 'development';
    const devRes = createMockResponse();
    await healthHandler(req, devRes);

    expect(devRes.statusCode).toBe(503);
    expect(devRes.body.failedChecks).toEqual(['database', 'redis']);
    const devSerialized = JSON.stringify(devRes.body);
    for (const secret of [
      fakeGeminiKey,
      fakeSessionSecret,
      fakeGoogleSecret,
      fakeDbUrl,
      'fake-db-pass-never-leak-444',
      fakeRedisUrl,
      fakeRedisToken,
    ]) {
      expect(devSerialized).not.toContain(secret);
    }
  });

  it('pingRedis maps backend errors to RateLimitUnavailableError and pingDatabase queries SELECT 1', async () => {
    const querySpy = vi.fn(async () => [{ '?column?': 1 }]);
    setDbExecutorForTests(createMockDbExecutor(querySpy));
    await expect(pingDatabase()).resolves.toBeUndefined();
    expect(querySpy).toHaveBeenCalledWith('SELECT 1');

    setRateLimitBackendForTests(
      createMockRedisBackend(async () => {
        throw new Error('raw connection reset');
      })
    );
    await expect(pingRedis()).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });
});
