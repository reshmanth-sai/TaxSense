// Unit tests must never reach live infrastructure or read real secrets.
// Server modules call dotenv.config() at import time; dotenv never overrides a
// variable that is already defined, so defining these as empty strings here
// (before any test module is imported) keeps the real .env values out.
// Empty string is treated as "not configured" by every consumer.
const LIVE_SECRETS = [
  'DATABASE_URL',
  'APP_DATABASE_URL',
  'TEST_DATABASE_URL',
  'TEST_APP_DATABASE_URL',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'SESSION_SECRET',
  'GEMINI_API_KEY',
  'GOOGLE_CLIENT_ID',
  'VITE_GOOGLE_CLIENT_ID',
];

for (const name of LIVE_SECRETS) {
  process.env[name] = '';
}
