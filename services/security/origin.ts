export interface MinimalHeaderRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string | null };
  ip?: string;
}

export interface MinimalHeaderResponse {
  setHeader(name: string, value: string): void;
  status(code: number): { json(body: unknown): void };
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
}

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) return null;
  try {
    const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Computes exact server-trusted origins from deployment/app configuration.
 * Never trusts wildcard `*.vercel.app` hostnames.
 */
export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const allowed = new Set<string>();

  const candidates: Array<string | undefined> = [
    env.APP_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_URL,
    env.VERCEL_BRANCH_URL,
  ];

  if (env.ALLOWED_ORIGINS) {
    for (const part of env.ALLOWED_ORIGINS.split(',')) {
      candidates.push(part.trim());
    }
  }

  for (const item of candidates) {
    const origin = normalizeOrigin(item);
    if (origin) allowed.add(origin);
  }

  return allowed;
}

function isLocalhostUrl(url: URL): boolean {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

export function isOriginAllowed(
  originValue: string,
  req: MinimalHeaderRequest,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originValue);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const isProd = env.NODE_ENV === 'production' || Boolean(env.VERCEL);
  if (!isProd && isLocalhostUrl(parsedOrigin)) {
    return true;
  }

  const configuredOrigins = getAllowedOrigins(env);
  if (configuredOrigins.has(parsedOrigin.origin)) {
    return true;
  }

  // Fallback to Host header matching ONLY for localhost in non-production when no
  // explicit allowlist is configured. Never trust client-controlled Host headers
  // as an origin allowlist in production.
  if (!isProd && configuredOrigins.size === 0 && isLocalhostUrl(parsedOrigin)) {
    const hostHeader = firstHeaderValue(req.headers['host']);
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
  }

  return false;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Applies strict same-origin CORS headers and validates Origin + Sec-Fetch-Site.
 * CORS/Origin validation is strictly a browser boundary check and NEVER replaces
 * server-side authentication or CSRF verification.
 *
 * Returns `true` if a 403 rejection was sent and caller must abort immediately.
 */
export function enforceSameOrigin(
  req: MinimalHeaderRequest,
  res: MinimalHeaderResponse,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const method = (req.method || 'GET').toUpperCase();
  const secFetchSite = firstHeaderValue(req.headers['sec-fetch-site']);
  const originValue = firstHeaderValue(req.headers['origin']);

  res.setHeader('Vary', 'Origin');

  if (secFetchSite === 'cross-site') {
    res.status(403).json({
      error: 'Cross-site requests to API endpoints are forbidden.',
      status: 403,
    });
    return true;
  }

  if (!originValue) {
    // State-changing browser XHR/fetch requests always include an Origin header.
    // Blocking missing Origin on mutations prevents cross-client/direct replay when
    // paired with session + CSRF verification.
    if (STATE_CHANGING_METHODS.has(method)) {
      res.status(403).json({
        error: 'Origin header is required for state-changing requests.',
        status: 403,
      });
      return true;
    }
    return false;
  }

  if (!isOriginAllowed(originValue, req, env)) {
    res.status(403).json({
      error: 'Unauthorized origin for API requests.',
      status: 403,
    });
    return true;
  }

  res.setHeader('Access-Control-Allow-Origin', originValue);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');

  return false;
}
