import { redactPan } from './ai/promptBuilder.js';
import { sendErrorAlert } from './errorAlert.js';

export type LogLevel = 'info' | 'warn' | 'error';

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UUID_OR_AADHAAR_PATTERN =
  /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b|(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/g;
const TWELVE_DIGIT_NUMBER_PATTERN = /^\d{12}$/;

// Raw error messages are logged, and a driver error can quote a connection string.
const URL_CREDENTIALS_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;

// Upstash errors quote the failed command, whose key can hold an IP address or session id.
const REDIS_COMMAND_PATTERN = /,? command was: [\s\S]*$/;

function redactPlainText(text: string): string {
  const withoutCredentials = text.replace(REDIS_COMMAND_PATTERN, ' [COMMAND REDACTED]').replace(URL_CREDENTIALS_PATTERN, '$1[CREDENTIALS REDACTED]@');
  const withoutEmails = withoutCredentials.replace(EMAIL_PATTERN, '[EMAIL REDACTED]');
  const withoutPan = redactPan(withoutEmails);
  return withoutPan.replace(UUID_OR_AADHAAR_PATTERN, (match) =>
    match.length === 36 ? match : '[AADHAAR REDACTED]'
  );
}

function redactJsonValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactPlainText(value);
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 0 && TWELVE_DIGIT_NUMBER_PATTERN.test(String(value))) {
      return '[AADHAAR REDACTED]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(redactJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[redactPlainText(k)] = redactJsonValue(v);
    }
    return out;
  }
  return value;
}

/** Redacts PAN, email addresses and 12-digit Aadhaar numbers from a piece of log text. */
export function redactLogText(text: string): string {
  return redactPlainText(text);
}

/**
 * Writes a single-line redacted JSON log entry to the console method matching `level`.
 */
export function logEvent(
  level: LogLevel,
  message: string,
  fields: Record<string, unknown> = {}
): void {
  const { timestamp: _ts, level: _lvl, message: _msg, ...rest } = fields ?? {};
  // Redact the object, not the serialized line, so a replacement can never break the JSON.
  const line = JSON.stringify(redactJsonValue({ timestamp: new Date().toISOString(), level, message, ...rest }));

  if (level === 'error') {
    console.error(line);
    sendErrorAlert(redactPlainText(message), redactJsonValue(rest) as Record<string, unknown>);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
