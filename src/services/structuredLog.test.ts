import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DistributedRateLimitBackend,
  resetRateLimitCacheForTests,
  setRateLimitBackendForTests,
} from '../../services/rateLimit';
import { logEvent, redactLogText } from '../../services/log';
import { logStructured } from '../../services/ai/googleClient';
import { getRequestIds, runApiSecurityGate, sendJson } from '../../services/security/http';
import * as sessionSecurity from '../../services/security/session';
import { AuthRepository } from '../../services/db/authRepository';
import { workspaceHandler } from '../../api/workspace';
import { googleAuthHandler } from '../../api/auth/google';
import { logoutHandler } from '../../api/auth/logout';
import { oidcNonceHandler } from '../../api/auth/nonce';
import { sessionHandler } from '../../api/session';
import { guestSessionHandler } from '../../api/session/guest';

vi.mock('../../services/security/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/security/session')>();
  return {
    ...actual,
    resolveVerifiedSession: vi.fn(actual.resolveVerifiedSession),
  };
});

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

function createAllowAllRateLimitBackend(): DistributedRateLimitBackend {
  return {
    async limit(policy) {
      return {
        allowed: true,
        limit: policy.limit,
        remaining: policy.limit - 1,
        resetMs: Date.now() + 30_000,
      };
    },
    async setKey() {},
    async getKey() {
      return null;
    },
  };
}

describe('Structured Logging & PII Redaction', () => {
  beforeEach(() => {
    resetRateLimitCacheForTests();
    setRateLimitBackendForTests(createAllowAllRateLimitBackend());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetRateLimitCacheForTests();
    setRateLimitBackendForTests(null);
  });

  it('routes logEvent levels to the matching console method and drops undefined fields', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logEvent('info', 'info message', { requestId: 'req-1', omitted: undefined });
    logEvent('warn', 'warn message', { requestId: 'req-2' });
    logEvent('error', 'error message', { requestId: 'req-3' });

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    const infoLine = logSpy.mock.calls[0][0] as string;
    const warnLine = warnSpy.mock.calls[0][0] as string;
    const errorLine = errorSpy.mock.calls[0][0] as string;

    expect(infoLine).not.toContain('\n');
    const parsedInfo = JSON.parse(infoLine);
    expect(parsedInfo.level).toBe('info');
    expect(parsedInfo.message).toBe('info message');
    expect(parsedInfo.requestId).toBe('req-1');
    expect('omitted' in parsedInfo).toBe(false);
    expect(typeof parsedInfo.timestamp).toBe('string');

    expect(JSON.parse(warnLine).level).toBe('warn');
    expect(JSON.parse(errorLine).level).toBe('error');
  });

  it('redacts PAN, email, and Aadhaar inside logged errorMessage and stackTrace while preserving valid JSON', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    logEvent('error', 'processing failed', {
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      errorMessage: 'Failed for PAN ABCDE1234F, email taxpayer@example.com, Aadhaar 1234 5678 9012',
      stackTrace:
        'Error: User ZYXWV9876K (ops.user+1@sub.example.co.in) with 9876-5432-1098 and 111122223333\n    at parseForm16 (/app/parser.ts:42:9)',
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = errorSpy.mock.calls[0][0] as string;
    expect(line).not.toContain('\n');

    expect(line).not.toContain('ABCDE1234F');
    expect(line).not.toContain('ZYXWV9876K');
    expect(line).not.toContain('taxpayer@example.com');
    expect(line).not.toContain('ops.user+1@sub.example.co.in');
    expect(line).not.toContain('1234 5678 9012');
    expect(line).not.toContain('9876-5432-1098');
    expect(line).not.toContain('111122223333');

    const parsed = JSON.parse(line);
    expect(parsed.requestId).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(parsed.errorMessage).toBe(
      'Failed for PAN [PAN REDACTED], email [EMAIL REDACTED], Aadhaar [AADHAAR REDACTED]'
    );
    expect(parsed.stackTrace).toBe(
      'Error: User [PAN REDACTED] ([EMAIL REDACTED]) with [AADHAAR REDACTED] and [AADHAAR REDACTED]\n    at parseForm16 (/app/parser.ts:42:9)'
    );
  });

  it('redacts PAN, email, and Aadhaar via redactLogText directly and routes logStructured through logEvent', () => {
    const plain = redactLogText('PAN ABCDE1234F email dev@example.org aadhaar 2345-6789-0123');
    expect(plain).toBe('PAN [PAN REDACTED] email [EMAIL REDACTED] aadhaar [AADHAAR REDACTED]');
    expect(redactLogText('connect postgresql://taxsense_app:s3cret-Pw@ep-x.neon.tech/db failed')).toBe(
      'connect postgresql://[CREDENTIALS REDACTED]@ep-x.neon.tech/db failed'
    );

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logStructured('error', 'Stream generation failed', {
      requestId: 'req-ai-1',
      correlationId: 'corr-ai-1',
      endpoint: 'generateContentStream',
      errorCategory: 'INTERNAL_ERROR',
      errorMessage: 'Upstream error for alice@example.com PAN ABCDE1234F',
      stackTrace: 'Error: 1234 5678 9012\n    at generate (/app/ai.ts:10:1)',
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(errorSpy.mock.calls[0][0] as string);
    expect(parsed.requestId).toBe('req-ai-1');
    expect(parsed.correlationId).toBe('corr-ai-1');
    expect(parsed.endpoint).toBe('generateContentStream');
    expect(parsed.errorCategory).toBe('INTERNAL_ERROR');
    expect(parsed.errorMessage).toBe('Upstream error for [EMAIL REDACTED] PAN [PAN REDACTED]');
    expect(parsed.stackTrace).toBe('Error: [AADHAAR REDACTED]\n    at generate (/app/ai.ts:10:1)');
  });

  it('getRequestIds keeps valid ids and replaces ids with newlines or 200 characters', () => {
    const valid = getRequestIds({
      headers: {
        'x-request-id': 'req.2026_abc:123-xyz',
        'x-correlation-id': 'corr_1',
      },
    });
    expect(valid).toEqual({
      requestId: 'req.2026_abc:123-xyz',
      correlationId: 'corr_1',
    });

    const newline = getRequestIds({
      headers: {
        'x-request-id': 'bad-id\ninjected',
        'x-correlation-id': 'bad-corr\nid',
      },
    });
    expect(newline.requestId).not.toContain('\n');
    expect(newline.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(newline.correlationId).toBe(newline.requestId);

    const tooLong = getRequestIds({
      headers: {
        'x-request-id': 'a'.repeat(200),
      },
    });
    expect(tooLong.requestId).toHaveLength(36);
    expect(tooLong.requestId).not.toBe('a'.repeat(200));
    expect(tooLong.correlationId).toBe(tooLong.requestId);
  });

  it('runApiSecurityGate sets X-Request-Id header and sendJson logs redacted errors on failure', async () => {
    const res = createMockResponse();
    const gate = await runApiSecurityGate(
      {
        method: 'GET',
        headers: {
          host: 'taxsense-official.vercel.app',
          'sec-fetch-site': 'same-origin',
          'x-request-id': 'req-gate-42',
        },
      },
      res,
      { allowedMethods: ['GET'], requireSession: 'none' }
    );
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.requestId).toBe('req-gate-42');
    }
    expect(res.headers['X-Request-Id']).toBe('req-gate-42');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    sendJson(
      {
        setHeader: () => {},
        end: () => {
          throw new Error('socket write failed for user@example.com');
        },
      },
      500,
      { ok: false }
    );
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(errorSpy.mock.calls[0][0] as string);
    expect(parsed.message).toBe('sendJson failed');
    expect(parsed.errorName).toBe('Error');
    expect(parsed.errorMessage).toBe('socket write failed for [EMAIL REDACTED]');
  });

  it('logs one redacted error line with requestId when workspaceHandler hits an unexpected repository 500 error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(sessionSecurity.resolveVerifiedSession).mockResolvedValueOnce({
      kind: 'user',
      sid: 'sid-1',
      userId: 'usr-1',
      exp: Math.floor(Date.now() / 1000) + 3600,
      user: {
        uid: 'usr-1',
        name: 'Test User',
        email: 'mock-user@example.test',
        photoURL: null,
        providerId: 'google.com',
      },
    } as any);

    const repoDouble = {
      getUserWorkspace: vi.fn().mockRejectedValue(new Error('boom user@example.com')),
    } as unknown as AuthRepository;

    const req = {
      method: 'GET',
      headers: {
        host: 'taxsense-official.vercel.app',
        'sec-fetch-site': 'same-origin',
        'x-request-id': 'req-workspace-500',
      },
      query: {},
    };
    const res = createMockResponse();

    await workspaceHandler(req, res, repoDouble);

    expect(res.statusCode).toBe(500);
    expect(res.headers['X-Request-Id']).toBe('req-workspace-500');
    expect(errorSpy).toHaveBeenCalledTimes(1);

    const line = errorSpy.mock.calls[0][0] as string;
    expect(line).not.toContain('user@example.com');
    const parsed = JSON.parse(line);
    expect(parsed.level).toBe('error');
    expect(parsed.message).toBe('workspace failed');
    expect(parsed.requestId).toBe('req-workspace-500');
    expect(parsed.endpoint).toBe('/api/workspace');
    expect(parsed.errorName).toBe('Error');
    expect(parsed.errorMessage).toBe('boom [EMAIL REDACTED]');
  });

  it('routes outside the security gate echo X-Request-Id too, so a user can quote the id their error was logged with', async () => {
    const handlers = [googleAuthHandler, logoutHandler, oidcNonceHandler, sessionHandler, guestSessionHandler];
    for (const handler of handlers) {
      const res = createMockResponse();
      // Wrong method: the handler answers 405 right away, after setting the id.
      await (handler as (req: any, res: any) => Promise<void>)({ method: 'PATCH', headers: { 'x-request-id': 'req-quote-1' } }, res);
      expect(res.headers['X-Request-Id']).toBe('req-quote-1');
    }
  });
});
