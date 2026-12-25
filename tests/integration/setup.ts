import dotenv from 'dotenv';

// Test-only settings first, then the shared .env for Upstash credentials.
// dotenv never overrides, so .env.test wins for any key in both files.
dotenv.config({ path: '.env.test', quiet: true });
dotenv.config({ path: '.env', quiet: true });

// Integration tests must never fall back to the production database URL.
process.env.DATABASE_URL = '';
process.env.APP_DATABASE_URL = '';
