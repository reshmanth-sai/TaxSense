import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { accountHandler } from '../../api/account';
import { createCsrfToken, hashOpaqueToken, setAuthenticatedSessionCookies } from '../../services/security/session';

vi.mock('../../services/rateLimit.js', async (original) => ({
  ...(await original<typeof import('../../services/rateLimit.js')>()),
  enforceDistributedRateLimit: vi.fn(async () => false),
}));

const user = { id: 'u1', google_sub: 'g1', email: 'a@test.invalid', display_name: 'A', avatar_url: null };

function response() {
  const res: any = { headers: {} as Record<string, unknown>, statusCode: 0, body: null };
  res.setHeader = (k: string, v: unknown) => void (res.headers[k] = v);
  res.getHeader = (k: string) => res.headers[k];
  res.status = (code: number) => ((res.statusCode = code), res);
  res.json = (body: unknown) => ((res.body = body), res);
  return res;
}

function request(over: { method?: string; csrf?: string | null } = {}) {
  const signedIn = response();
  const { csrfToken } = setAuthenticatedSessionCookies({ headers: {} } as any, signedIn, {
    sessionId: 's1', userId: 'u1', rawTokenSecret: 'raw',
  });
  const cookie = (signedIn.headers['Set-Cookie'] as string[]).map((c) => c.split(';')[0]).join('; ');
  const csrf = over.csrf === undefined ? csrfToken : over.csrf;
  return {
    method: over.method ?? 'DELETE',
    headers: { cookie, host: 'taxsense.test', origin: 'https://taxsense.test', ...(csrf && { 'x-csrf-token': csrf }) },
    query: {}, body: {}, socket: { remoteAddress: '127.0.0.1' },
  };
}

const repo = (deleted: boolean | Error) => ({
  findActiveUserSession: vi.fn(async (hash: string) =>
    hash === hashOpaqueToken('raw') ? { sessionId: 's1', userId: 'u1', expiresAt: '', user } : null
  ),
  deleteAccount: vi.fn(async () => {
    if (deleted instanceof Error) throw deleted;
    return deleted;
  }),
});

beforeEach(() => {
  vi.stubEnv('SESSION_SECRET', 'x'.repeat(40));
  vi.stubEnv('APP_URL', 'https://taxsense.test');
  vi.stubEnv('ALLOWED_ORIGINS', 'https://taxsense.test');
});
afterEach(() => vi.unstubAllEnvs());

it('deletes the signed-in account and clears the cookies', async () => {
  const db = repo(true);
  const res = response();
  await accountHandler(request(), res, db as any);
  expect(res.statusCode).toBe(200);
  expect(db.deleteAccount).toHaveBeenCalledWith('s1', 'u1');
  expect(String(res.headers['Set-Cookie'])).toMatch(/taxsense_session=;.*Max-Age=0/);
});

it('never reports success, and keeps the cookies, when the database did not confirm', async () => {
  for (const outcome of [false, new Error('boom')]) {
    const res = response();
    await accountHandler(request(), res, repo(outcome) as any);
    expect(res.statusCode).toBe(503);
    expect(res.headers['Set-Cookie']).toBeUndefined();
  }
});

it('refuses a missing or forged CSRF token, another method, and a signed-out caller', async () => {
  const db = repo(true);
  const status = async (req: any) => {
    const res = response();
    await accountHandler(req, res, db as any);
    return res.statusCode;
  };
  expect(await status(request({ csrf: null }))).toBe(403);
  expect(await status(request({ csrf: createCsrfToken('other') }))).toBe(403);
  expect(await status(request({ method: 'GET' }))).toBe(405);
  const signedOut = request();
  signedOut.headers.cookie = '';
  expect(await status(signedOut)).toBe(401);
  expect(db.deleteAccount).not.toHaveBeenCalled();
});
