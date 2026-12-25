// Applies db/proposed/002 + 003 drafts to the Neon hardening-test branch ONLY, as
// one transaction. Refuses to run unless the test-database guards pass
// (endpoint id + branch identity marker). Run from the repo root:
//   npx tsx db/proposed/apply-to-test-branch.mts
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';
const H = process.cwd();
// Forward-only since 2026-12-15: 002 and 003 are recorded as applied, and
// re-running 003 after 004 would recreate the upsert function 004 removed.
if (readFileSync(`${H}/db/proposed/TEST_BRANCH_HISTORY.md`, 'utf8').includes('| 003_rls.sql.draft |')) {
  throw new Error('002 and 003 are already applied to the test branch. Use apply-forward-to-test-branch.mts for new drafts.');
}
dotenv.config({ path: `${H}/.env.test`, quiet: true });
const { assertTestDatabaseIdentity } = await import(`${H}/tests/integration/guards.ts`);
await assertTestDatabaseIdentity();

// Dollar-quote and comment aware splitter.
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
const stmts = [...split(readFileSync(`${H}/db/proposed/002_least_privilege.sql.draft`, 'utf8')), ...split(readFileSync(`${H}/db/proposed/003_rls.sql.draft`, 'utf8'))];
const sql = neon(process.env.TEST_DATABASE_URL!);
await sql.transaction(stmts.map((s) => sql.query(s)));
console.log(`applied ${stmts.length} statements in one transaction`);
