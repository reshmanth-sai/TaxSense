import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { runMigrations } from '../../db/migrate';
import { backup, restore } from '../../scripts/db-backup';
import { createDbExecutor } from '../../services/db/neonClient';
import { assertTestDatabaseIdentity, assertTestDatabaseUrl } from './guards';

/** Backs up made-up data and restores it into an empty database, both throwaway databases on the hardening-test branch. */

const run = crypto.randomUUID().slice(0, 8);
const ownerUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
const at = (db: string) => {
  const u = new URL(ownerUrl);
  u.pathname = `/${db}`;
  return u.toString();
};
const names = { source: `tstest_bk_src_${run}`, target: `tstest_bk_dst_${run}` };
const main = neon(ownerUrl);
const source = neon(at(names.source));
const target = neon(at(names.target));
const dir = mkdtempSync(join(tmpdir(), 'tstest-backup-'));
const gpg = (passphrase: string) => ['--batch', '--pinentry-mode', 'loopback', '--passphrase', passphrase];

const rows = async (sql: typeof main) => [
  await sql.query('SELECT to_jsonb(u) AS row FROM public.users u ORDER BY id'),
  await sql.query('SELECT to_jsonb(w) AS row FROM public.tax_workspaces w ORDER BY id'),
];

beforeAll(async () => {
  await assertTestDatabaseIdentity();
  for (const db of Object.values(names)) {
    await main.query(`CREATE DATABASE ${db}`);
    await runMigrations(undefined, createDbExecutor(at(db)));
  }
  for (const n of [1, 2]) {
    const [{ id }] = (await source.query(
      'INSERT INTO public.users (google_sub, email, display_name) VALUES ($1, $2, $3) RETURNING id',
      [`bk-${n}`, `bk-${n}@test.invalid`, n === 1 ? "आशा O'Neil\n\t\\N" : null],
    )) as Array<{ id: string }>;
    await source.query('INSERT INTO public.tax_workspaces (user_id, workspace_data, version) VALUES ($1, $2, 7)', [
      id, JSON.stringify({ secretMarker: 'PLAINTEXT-MARKER', salary: 1234567.89, note: 'ऄ \\ "quoted"' }),
    ]);
    await source.query(
      "INSERT INTO public.user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')",
      [id, crypto.randomBytes(32).toString('hex')],
    );
  }
}, 120_000);

afterAll(async () => {
  for (const db of Object.values(names)) await main.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  rmSync(dir, { recursive: true });
});

describe('encrypted backup', () => {
  let file: string;

  it('writes one private, encrypted file and removes only backups older than 30 days', async () => {
    const old = new Date(Date.now() - 31 * 86_400_000);
    for (const name of ['taxsense-old.dump.gpg', 'my-notes.txt', 'taxsense-recent.dump.gpg']) writeFileSync(join(dir, name), 'x');
    for (const name of ['taxsense-old.dump.gpg', 'my-notes.txt']) utimesSync(join(dir, name), old, old);

    file = await backup(at(names.source), dir, gpg('right'));

    const bytes = readFileSync(file);
    expect(bytes.includes('PLAINTEXT-MARKER')).toBe(false);
    expect(bytes.includes('PGDMP')).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).sort()).toEqual([file.split('/').pop(), 'my-notes.txt', 'taxsense-recent.dump.gpg'].sort());
  }, 60_000);

  it('leaves no file and deletes nothing when the backup fails', async () => {
    const before = readdirSync(dir).sort();
    await expect(backup(at(`tstest_missing_${run}`), dir, gpg('right'))).rejects.toThrow('pg_dump');
    expect(readdirSync(dir).sort()).toEqual(before);
  }, 60_000);

  it('restores nothing with the wrong passphrase', async () => {
    await expect(restore(at(names.target), file, gpg('wrong'))).rejects.toThrow('gpg');
    expect(await rows(target)).toEqual([[], []]);
  }, 60_000);

  it('restores every row exactly, without sign-in sessions', async () => {
    await restore(at(names.target), file, gpg('right'));
    const restored = await rows(target);
    expect(restored[0]).toHaveLength(2);
    expect(restored).toEqual(await rows(source));
    expect(await target.query('SELECT count(*)::int AS n FROM public.user_sessions')).toEqual([{ n: 0 }]);
  }, 60_000);

  it('refuses to restore into a database that already has users', async () => {
    await expect(restore(at(names.target), file, gpg('right'))).rejects.toThrow('already has');
  }, 60_000);
});
