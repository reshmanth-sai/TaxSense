import crypto from 'node:crypto';
import { waitUntil } from '@vercel/functions';

// Raw error text (errorMessage, stackTrace) can quote user data, so it stays in the Vercel logs.
const SAFE_FIELDS = ['requestId', 'endpoint', 'errorName', 'errorCategory', 'model'];

/** Sends a server error to Sentry. Off without VITE_SENTRY_DSN; never throws. */
export function sendErrorAlert(message: string, fields: Record<string, unknown>): void {
  const dsn = process.env.VITE_SENTRY_DSN;
  if (!dsn) return;
  try {
    const { protocol, host, pathname, username } = new URL(dsn);
    const event_id = crypto.randomUUID().replaceAll('-', '');
    const event = {
      event_id,
      timestamp: Date.now() / 1000,
      platform: 'node',
      level: 'error',
      environment: process.env.VERCEL_ENV,
      message,
      tags: Object.fromEntries(SAFE_FIELDS.filter((k) => fields[k]).map((k) => [k, fields[k]])),
    };
    // https://develop.sentry.dev/sdk/data-model/envelopes/
    const body = [{ event_id }, { type: 'event' }, event].map((part) => JSON.stringify(part)).join('\n');
    const sending = fetch(`${protocol}//${host}/api${pathname}/envelope/`, {
      method: 'POST',
      headers: { 'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${username}` },
      body,
      signal: AbortSignal.timeout(3_000),
    });
    // The function may stop once it has answered; this keeps it alive until the report is out.
    waitUntil(sending.catch(() => {}));
  } catch {
    // A wrong key must not break the request being served.
  }
}
