import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { perRouteJsonParser } from '../../services/security/bodyLimits';
import { apiJsonErrorHandler } from '../../services/security/http';

let base = '';
let close = () => {};

beforeAll(async () => {
  const app = express();
  app.use(perRouteJsonParser);
  app.post('/api/*', (req, res) => res.json({ size: JSON.stringify(req.body).length }));
  app.use('/api', apiJsonErrorHandler as any);
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const post = (path: string, bytes: number) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ x: 'a'.repeat(bytes) }),
  });

describe('K6: per-route JSON body limits', () => {
  it('routes without a large need reject a 20 KB body with 413', async () => {
    const res = await post('/api/auth/google', 20 * 1024);
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('chat accepts 400 KB but not 600 KB', async () => {
    expect((await post('/api/chat', 400 * 1024)).status).toBe(200);
    expect((await post('/api/chat', 600 * 1024)).status).toBe(413);
  });

  it('workspace accepts 900 KB but not 1.1 MB', async () => {
    expect((await post('/api/workspace', 900 * 1024)).status).toBe(200);
    expect((await post('/api/workspace', 1100 * 1024)).status).toBe(413);
  });

  it('extract-pdf accepts a full-size 4 MB file as base64, but not 7 MB', async () => {
    expect((await post('/api/extract-pdf', Math.ceil((4 * 1024 * 1024 * 4) / 3))).status).toBe(200);
    expect((await post('/api/extract-pdf', 7 * 1024 * 1024)).status).toBe(413);
  });
});
