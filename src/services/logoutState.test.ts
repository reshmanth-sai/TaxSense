import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'taxsense_logout_pending';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fresh page load: new module state, same localStorage. */
async function loadPage() {
  vi.resetModules();
  const [state, api, session] = await Promise.all([
    import('./logoutState'),
    import('./apiClient'),
    import('./SessionService'),
  ]);
  return { ...state, ...api, ...session };
}

function stubFetch(...answers: Array<Response | Error>) {
  const mock = vi.fn<typeof fetch>(async () => {
    const next = answers.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('signing out in the browser', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves and unblocks the app once the server confirms', async () => {
    const page = await loadPage();
    const seen: string[] = [];
    page.subscribeLogoutStatus(() => seen.push(page.getLogoutStatus()));
    stubFetch(json(200, { success: true }), json(200, { ok: true }));
    await page.SessionService.logoutSession();
    expect(seen).toEqual(['pending', 'idle']);
    expect(storage.data.size).toBe(0);
    expect((await page.apiFetch('/api/session')).status).toBe(200);
  });

  it.each([
    ['503', json(503, { error: 'Redis or database down' })],
    ['429', json(429, { error: 'Too many logout requests' })],
    ['500', json(500, {})],
    ['a network error', new TypeError('Failed to fetch')],
  ])('%s is not a sign-out: it rejects and stays unresolved', async (_name, answer) => {
    const page = await loadPage();
    stubFetch(answer);
    await expect(page.SessionService.logoutSession()).rejects.toThrow();
    expect(page.getLogoutStatus()).toBe('failed');
  });

  it('no answer within the time limit is not a sign-out either', async () => {
    const page = await loadPage();
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))));
    const result = expect(page.SessionService.logoutSession()).rejects.toThrow('too slow');
    expect(timeout).toHaveBeenCalledWith(15_000);
    limit.abort(new Error('too slow'));
    await result;
    expect(page.getLogoutStatus()).toBe('failed');
  });

  it('after a failure nothing but the sign-out may reach the server, also after a reload, until a retry succeeds', async () => {
    const first = await loadPage();
    stubFetch(json(503, {}));
    await expect(first.SessionService.logoutSession()).rejects.toThrow();

    const reloaded = await loadPage();
    const fetchMock = stubFetch(json(200, { success: true }));
    expect(reloaded.getLogoutStatus()).toBe('failed');
    await expect(reloaded.SessionService.fetchSession()).rejects.toThrow(/Sign-out has not finished/);
    await expect(reloaded.SessionService.saveCloudWorkspace({})).rejects.toThrow();
    await expect(reloaded.SessionService.authenticateWithGoogle('x')).rejects.toThrow(/Sign-out has not finished/);
    await expect(reloaded.apiFetch('/api/auth/logout')).rejects.toThrow(/Sign-out has not finished/); // GET
    expect(fetchMock).not.toHaveBeenCalled();

    await reloaded.SessionService.logoutSession();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reloaded.getLogoutStatus()).toBe('idle');
  });

  it('a reload in the middle of the request still counts as unresolved', async () => {
    const page = await loadPage();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    void page.SessionService.logoutSession();
    expect(storage.data.get(KEY)).toBe('pending');
    expect((await loadPage()).isLogoutUnresolved()).toBe(true);
  });

  it('a failed sign-out stays visible while it is retried', async () => {
    const page = await loadPage();
    stubFetch(json(503, {}));
    await expect(page.SessionService.logoutSession()).rejects.toThrow();
    const seen: string[] = [];
    page.subscribeLogoutStatus(() => seen.push(page.getLogoutStatus()));
    stubFetch(json(200, {}));
    await page.SessionService.logoutSession();
    expect(seen).toEqual(['idle']);
  });

  it('other tabs are told, and are blocked too', async () => {
    const handlers: Array<(e: { key: string | null }) => void> = [];
    vi.stubGlobal('window', { addEventListener: (type: string, fn: any) => type === 'storage' && handlers.push(fn) });
    const otherTab = await loadPage();
    const listener = vi.fn();
    otherTab.subscribeLogoutStatus(listener);
    storage.setItem(KEY, 'failed'); // written by the first tab
    handlers.forEach((fn) => fn({ key: KEY }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(otherTab.getLogoutStatus()).toBe('failed');
    await expect(otherTab.apiFetch('/api/workspace')).rejects.toThrow(/Sign-out has not finished/);
    handlers.forEach((fn) => fn({ key: 'something_else' }));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('still blocks within the page when localStorage is unavailable', async () => {
    const broken = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: broken, setItem: broken, removeItem: broken });
    const page = await loadPage();
    stubFetch(json(503, {}), json(200, {}));
    await expect(page.SessionService.logoutSession()).rejects.toThrow();
    await expect(page.apiFetch('/api/workspace')).rejects.toThrow(/Sign-out has not finished/);
    await page.SessionService.logoutSession();
    expect(page.getLogoutStatus()).toBe('idle');
  });

  it('a stale CSRF token is refreshed once and the sign-out retried once', async () => {
    const page = await loadPage();
    page.setClientCsrfToken('stale');
    const ok = stubFetch(json(403, { code: 'CSRF_INVALID' }), json(200, { csrfToken: 'fresh' }), json(200, {}));
    await page.SessionService.logoutSession();
    expect(ok.mock.calls.map(([url]) => url)).toEqual(['/api/auth/logout', '/api/session', '/api/auth/logout']);
    expect(new Headers(ok.mock.calls[2][1]!.headers).get('X-CSRF-Token')).toBe('fresh');

    const never = stubFetch(json(403, { code: 'CSRF_INVALID' }), json(200, { csrfToken: 'x' }), json(403, { code: 'CSRF_INVALID' }));
    await expect(page.SessionService.logoutSession()).rejects.toThrow();
    expect(never).toHaveBeenCalledTimes(3);
    expect(page.getLogoutStatus()).toBe('failed');
  });

  it('overlapping calls share one request', async () => {
    const page = await loadPage();
    const fetchMock = stubFetch(json(200, {}));
    await Promise.all([page.SessionService.logoutSession(), page.SessionService.logoutSession()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
