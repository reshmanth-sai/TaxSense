// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logEvent } from '../../services/log';

const DSN = 'https://publickey@o1.ingest.us.sentry.io/42';

describe('server errors sent to Sentry', () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response());

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends only the fixed text and technical fields, never the raw error', () => {
    vi.stubEnv('VITE_SENTRY_DSN', DSN);
    vi.stubEnv('VERCEL_ENV', 'production');
    logEvent('error', 'workspace failed', {
      requestId: 'req-1', endpoint: '/api/workspace', errorName: 'TypeError',
      errorMessage: 'Asha Rao ABCDE1234F salary 1234567', stackTrace: 'Asha Rao',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://o1.ingest.us.sentry.io/api/42/envelope/');
    expect((init.headers as Record<string, string>)['X-Sentry-Auth']).toContain('sentry_key=publickey');
    const [header, item, event] = String(init.body).split('\n').map((l) => JSON.parse(l));
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({
      event_id: header.event_id, level: 'error', environment: 'production', message: 'workspace failed',
      tags: { requestId: 'req-1', endpoint: '/api/workspace', errorName: 'TypeError' },
    });
    expect(String(init.body)).not.toMatch(/Asha|ABCDE|1234567/);
  });

  it('sends nothing without a key, or for warnings', () => {
    logEvent('error', 'workspace failed');
    vi.stubEnv('VITE_SENTRY_DSN', DSN);
    logEvent('warn', 'slow');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never breaks the request when the key is wrong or Sentry is down', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'not a url');
    expect(() => logEvent('error', 'x')).not.toThrow();
    vi.stubEnv('VITE_SENTRY_DSN', DSN);
    fetchMock.mockRejectedValue(new Error('down'));
    expect(() => logEvent('error', 'x')).not.toThrow();
    await new Promise((r) => setTimeout(r));
  });
});
