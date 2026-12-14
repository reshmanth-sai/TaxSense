// Gives taxsense_app a LOGIN password on the Neon hardening-test branch ONLY and
// writes TEST_APP_DATABASE_URL to .env.test. The password is generated here and
// never printed. Neon's control plane rejects pre-hashed SCRAM verifiers ("Neon
// only supports being given plaintext passwords"), so it is sent in plaintext
// over the TLS connection. Run from the repo root:
//   npx tsx db/proposed/set-test-app-login.mts
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

dotenv.config({ path: '.env.test', quiet: true });
const { assertTestDatabaseIdentity } = await import(`${process.cwd()}/tests/integration/guards.ts`);
await assertTestDatabaseIdentity();

const password = crypto.randomBytes(36).toString('base64url');
const sql = neon(process.env.TEST_DATABASE_URL!);
await sql.query(`ALTER ROLE taxsense_app LOGIN PASSWORD '${password}'`);

const appUrl = new URL(process.env.TEST_DATABASE_URL!);
appUrl.username = 'taxsense_app';
appUrl.password = password;
const lines = readFileSync('.env.test', 'utf8').split('\n').filter((l) => !l.startsWith('TEST_APP_DATABASE_URL='));
while (lines.length && lines[lines.length - 1] === '') lines.pop();
lines.push(`TEST_APP_DATABASE_URL=${appUrl.toString()}`, '');
writeFileSync('.env.test', lines.join('\n'), { mode: 0o600 });

const probe = neon(appUrl.toString());
const [who] = (await probe`SELECT current_user AS u, (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass`) as Array<{ u: string; bypass: boolean }>;
console.log(`taxsense_app login OK: current_user=${who.u} bypassrls=${who.bypass}`);
