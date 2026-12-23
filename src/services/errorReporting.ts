import type { ErrorEvent } from '@sentry/browser';

const DSN = import.meta.env.VITE_SENTRY_DSN;

// The browser writes these messages itself. Any other error text can quote what the user typed or uploaded.
const KEEP_MESSAGE = new Set(['TypeError', 'ReferenceError', 'RangeError']);

const maskValues = (text: string) => text.replace(/['"`].*['"`]/s, '…').replace(/\d[\d,.]*/g, '#');

/** Builds the report from a short list of safe fields, so anything not listed here never leaves the browser. */
export function toSafeReport(event: ErrorEvent): ErrorEvent {
  const { type, event_id, timestamp, platform, level, environment } = event;
  return {
    type, event_id, timestamp, platform, level, environment,
    exception: {
      values: event.exception?.values?.map((e) => ({
        type: e.type,
        value: KEEP_MESSAGE.has(e.type ?? '') ? maskValues(e.value ?? '') : '[hidden]',
        stacktrace: {
          frames: e.stacktrace?.frames?.map(({ filename, function: fn, lineno, colno }) => ({
            filename: filename?.split(/[?#]/)[0], function: fn, lineno, colno,
          })),
        },
      })),
    },
  };
}

let client: Promise<typeof import('./sentryClient')> | undefined;

/** Off without VITE_SENTRY_DSN. Loaded after the page, so it does not slow the first view. */
export function startErrorReporting(): void {
  if (!DSN) return;
  client = import('./sentryClient');
  client.then((c) => c.start(DSN), () => {});
}

export function reportError(error: unknown): void {
  client?.then((c) => c.captureException(error), () => {});
}
