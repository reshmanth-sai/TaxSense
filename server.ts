import compression from 'compression';
import express from 'express';
import path from 'path';
import healthHandler from './api/health.js';
import sessionHandler from './api/session.js';
import guestSessionHandler from './api/session/guest.js';
import googleAuthHandler from './api/auth/google.js';
import oidcNonceHandler from './api/auth/nonce.js';
import logoutHandler from './api/auth/logout.js';
import workspaceHandler from './api/workspace.js';
import extractPdfHandler from './api/extract-pdf.js';
import extractHandler from './api/extract.js';
import chatHandler from './api/chat.js';
import accountHandler from './api/account.js';
import { apiJsonErrorHandler } from './services/security/http.js';
import { perRouteJsonParser } from './services/security/bodyLimits.js';

const app = express();

// gzip/brotli every text response. The built client is ~2.4 MB of JS/CSS across
// 62 hashed chunks; uncompressed that is what every visitor downloads, and the
// entry chunk alone drops 541 kB -> 163 kB once this is on. Registered before
// any route so it covers both the static bundle and the JSON/SSE API responses.
// The SSE chat stream sets `Cache-Control: no-transform` (see /api/chat), which
// compression honours by skipping it, so token-by-token streaming is unaffected.
// Disable Express header disclosure
app.disable('x-powered-by');

// Security headers: mirror vercel.json for direct Node.js/container hosting
app.use((_req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

  if (process.env.NODE_ENV === 'production') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' https://accounts.google.com https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io; frame-src https://accounts.google.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
    );
  }
  next();
});

app.use(compression());

app.use(perRouteJsonParser);

// Trust proxy if deployed behind a reverse proxy (e.g. Vercel, Cloudflare, Nginx)
app.set('trust proxy', 1);

// API: these mount the exact same handler functions Vercel's filesystem-first
// routing serves directly in production (see services/rateLimit.ts) -- kept
// here, rather than reimplemented, so local dev (`tsx server.ts`) and local
// Node hosting (`node dist/server.cjs`) get working, non-duplicated endpoints
// too. The `as any` casts are the same Vercel-handler/Express-handler param
// mismatch api/extract-pdf.ts already works around locally.
app.get('/api/health', healthHandler as any);
app.get('/api/session', sessionHandler as any);
app.post('/api/session/guest', guestSessionHandler as any);
app.get('/api/auth/nonce', oidcNonceHandler as any);
app.post('/api/auth/google', googleAuthHandler as any);
app.delete('/api/account', accountHandler as any);
app.post('/api/auth/logout', logoutHandler as any);
app.get('/api/workspace', workspaceHandler as any);
app.put('/api/workspace', workspaceHandler as any);
app.delete('/api/workspace', workspaceHandler as any);
app.post('/api/extract-pdf', extractPdfHandler as any);
app.post('/api/extract', extractHandler as any);
app.post('/api/chat', chatHandler as any);
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.', status: 404 });
});

// Centralized JSON error handler for malformed JSON bodies (400), oversized payloads (413),
// and unexpected Express middleware failures on /api routes without leaking HTML or stack traces.
app.use('/api', apiJsonErrorHandler as any);

async function startServer() {
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Vite static middleware serving or production fallback
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (process.env.NODE_ENV === 'production' && !process.env.VERCEL) {
    const distPath = path.join(process.cwd(), 'dist');

    // Vite fingerprints every emitted asset (index-5DhPlemr.js), so the content
    // at a given /assets/ URL can never change -- a year of immutable caching is
    // safe and skips the revalidation round-trip on repeat visits. index.html is
    // the one unhashed file and points at the current hashes, so it must always
    // be revalidated or a returning visitor boots the previous deploy's chunks.
    app.use('/assets', express.static(path.join(distPath, 'assets'), {
      immutable: true,
      maxAge: '1y',
    }));
    app.use(express.static(distPath, {
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`TaxSense server running on http://0.0.0.0:${PORT} in ${process.env.NODE_ENV || 'development'} mode`);
    });
  }
}

if (!process.env.VERCEL && !process.env.VITEST) {
  startServer();
}

export default app;
