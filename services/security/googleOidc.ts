import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, JWTVerifyGetKey } from 'jose';

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const ALLOWED_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const defaultJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: true;
  name: string | null;
  picture: string | null;
  nonce?: string;
}

export class GoogleOidcConfigError extends Error {
  readonly status = 503;

  constructor(message = 'Google OIDC authentication is not configured.') {
    super(message);
    this.name = 'GoogleOidcConfigError';
  }
}

export class InvalidGoogleTokenError extends Error {
  readonly status = 401;

  constructor(message = 'Invalid or expired Google identity credential.') {
    super(message);
    this.name = 'InvalidGoogleTokenError';
  }
}

let testKeyResolverOverride: JWTVerifyGetKey | null = null;

export function isGoogleAuthConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const clientId = env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID;
  return Boolean(clientId && clientId.trim().length > 0);
}

export function getGoogleClientId(env: NodeJS.ProcessEnv = process.env): string {
  const clientId = (env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    throw new GoogleOidcConfigError();
  }
  return clientId;
}

export async function verifyGoogleIdToken(
  idToken: string,
  options?: {
    env?: NodeJS.ProcessEnv;
    keyResolver?: JWTVerifyGetKey;
    now?: Date;
    expectedNonceHash?: string;
    requireNonce?: boolean;
  }
): Promise<VerifiedGoogleIdentity> {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 16_384) {
    throw new InvalidGoogleTokenError('Missing or malformed Google credential.');
  }

  const segments = idToken.split('.');
  if (segments.length !== 3) {
    throw new InvalidGoogleTokenError('Invalid Google identity token structure.');
  }

  const clientId = getGoogleClientId(options?.env ?? process.env);
  const keyResolver = options?.keyResolver ?? testKeyResolverOverride ?? defaultJwks;

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, keyResolver, {
      issuer: ALLOWED_ISSUERS,
      audience: clientId,
      currentDate: options?.now,
      clockTolerance: 30,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    throw new InvalidGoogleTokenError('Google identity token signature or claims verification failed.');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null;
  const picture = typeof payload.picture === 'string' && payload.picture.startsWith('https://')
    ? payload.picture
    : null;
  const nonce = typeof payload.nonce === 'string' ? payload.nonce.trim() : '';

  if (!sub || !email || !email.includes('@')) {
    throw new InvalidGoogleTokenError('Google identity token missing required subject or email claims.');
  }

  if (!emailVerified) {
    throw new InvalidGoogleTokenError('Google account email must be verified.');
  }

  if (options?.requireNonce && !nonce) {
    throw new InvalidGoogleTokenError('Google identity token missing required nonce claim.');
  }

  if (options?.expectedNonceHash) {
    if (!nonce) {
      throw new InvalidGoogleTokenError('Google identity token missing request-bound nonce.');
    }
    const actualHashBuf = Buffer.from(crypto.createHash('sha256').update(nonce).digest('hex'), 'utf8');
    const expectedHashBuf = Buffer.from(options.expectedNonceHash, 'utf8');
    if (
      actualHashBuf.length !== expectedHashBuf.length ||
      !crypto.timingSafeEqual(actualHashBuf, expectedHashBuf)
    ) {
      throw new InvalidGoogleTokenError('Google identity token nonce does not match active sign-in challenge.');
    }
  }

  return {
    sub,
    email,
    emailVerified: true,
    name,
    picture,
    nonce: nonce || undefined,
  };
}

export function setGoogleKeyResolverForTests(resolver: JWTVerifyGetKey | null): void {
  testKeyResolverOverride = resolver;
}
