// Applies ONE forward draft migration (e.g. 004) to the Neon hardening-test
// branch ONLY, as one transaction. Forward-only: refuses drafts already recorded
// in db/proposed/TEST_BRANCH_HISTORY.md (002 and 003 rev 2 are never re-run or
// rewritten). Refuses to run unless the test-database guards pass (endpoint id
// and branch identity marker). Run from the repo root:
//   npx tsx db/proposed/apply-forward-to-test-branch.mts db/proposed/004_login_function.sql.draft
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { neon } from '@neondatabase/serverless';

const H = process.cwd();
const file = process.argv[2];
if (!file || !/^db\/proposed\/\d{3}_[a-z0-9_]+\.sql\.draft$/.test(file)) {
  throw new Error('Usage: apply-forward-to-test-branch.mts db/proposed/NNN_name.sql.draft');
}
const history = readFileSync(`${H}/db/proposed/TEST_BRANCH_HISTORY.md`, 'utf8');
if (history.includes(`| ${basename(file)} |`)) {
  throw new Error(`${basename(file)} is already recorded as applied. Forward-only: write a new draft instead.`);
}

dotenv.config({ path: `${H}/.env.test`, quiet: true });
const { assertTestDatabaseIdentity } = await import(`${H}/tests/integration/guards.ts`);
await assertTestDatabaseIdentity();

// Dollar-quote and comment aware splitter (same as apply-to-test-branch.mts).
function split(sql: string): string[] {
  const out: string[] = []; let cur = ''; let i = 0; let dollar: string | null = null; let sq = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (!dollar && !sq && ch === '-' && sql[i + 1] === '-') { const nl = sql.indexOf('\n', i); i = nl === -1 ? sql.length : nl; continue; }
    if (!sq) { const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i)); if (m) { if (dollar === null) dollar = m[0]; else if (dollar === m[0]) dollar = null; cur += m[0]; i += m[0].length; continue; } }
    if (!dollar && ch === "'") sq = !sq;
    if (!dollar && !sq && ch === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += ch; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const text = readFileSync(`${H}/${file}`, 'utf8');
const stmts = split(text);
const sql = neon(process.env.TEST_DATABASE_URL!);
await sql.transaction(stmts.map((s) => sql.query(s)));
const sha = crypto.createHash('sha256').update(text).digest('hex');
console.log(`applied ${basename(file)}: ${stmts.length} statements in one transaction; sha256 ${sha}`);
console.log('Record this line in db/proposed/TEST_BRANCH_HISTORY.md.');
