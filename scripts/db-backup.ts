// Encrypted backup of the live database, and its restore. See docs/engineering/OPERATIONS_RUNBOOK.md §9.
//   npm run db:backup
//   npm run db:restore -- <file>     (into RESTORE_DATABASE_URL)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';
import dotenv from 'dotenv';

const PRODUCTION_ENDPOINT = 'ep-quiet-bonus-bi1qh0zr';
const BACKUP_DIR = join(homedir(), 'TaxSense-backups');
const KEEP_DAYS = 30;

const endpointOf = (url: string) => new URL(url).hostname.split('.')[0].replace(/-pooler$/, '');

// Homebrew does not put libpq on the PATH. The password goes through the
// environment, because command-line arguments are visible to other programs.
function pgEnv(url: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  return {
    ...process.env,
    PATH: `/opt/homebrew/opt/libpq/bin:/usr/local/opt/libpq/bin:${process.env.PATH}`,
    PGHOST: u.hostname.replace('-pooler.', '.'),
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.slice(1),
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: 'system',
  };
}

// gpg asks for the passphrase on this terminal; its own input is the backup, so it cannot find the terminal itself.
const gpgEnv = () => ({
  ...process.env,
  GPG_TTY: spawnSync('tty', { stdio: ['inherit', 'pipe', 'ignore'], encoding: 'utf8' }).stdout.trim(),
});

const finished = (name: string, child: ChildProcess) =>
  new Promise<void>((resolve, reject) => {
    child.on('error', (e) => reject(new Error(`${name} could not start: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed (exit ${code}).`))));
  });

/** Returns the path of the new backup. Only encrypted bytes reach the disk. */
export async function backup(url: string, dir: string, gpgArgs: string[] = []): Promise<string> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `taxsense-${new Date().toISOString().replace(/[:.]/g, '-')}.dump.gpg`);
  const partial = `${file}.partial`;
  try {
    // Sign-in sessions are left out on purpose: everyone signs in again after a restore.
    const dump = spawn('pg_dump', [
      '--format=custom', '--data-only', '--role=taxsense_owner', '--table=public.users', '--table=public.tax_workspaces',
    ], { env: pgEnv(url), stdio: ['ignore', 'pipe', 'inherit'] });
    const gpg = spawn('gpg', ['--symmetric', '--cipher-algo', 'AES256', '--no-symkey-cache', ...gpgArgs], {
      env: gpgEnv(), stdio: ['pipe', 'pipe', 'inherit'],
    });
    const results = await Promise.allSettled([
      finished('gpg', gpg),
      finished('pg_dump', dump),
      pipeline(dump.stdout, gpg.stdin),
      pipeline(gpg.stdout, createWriteStream(partial, { mode: 0o600 })),
    ]);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw (failed as PromiseRejectedResult).reason;
    renameSync(partial, file);
  } finally {
    rmSync(partial, { force: true });
  }
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const isOld = Date.now() - statSync(path).mtimeMs > KEEP_DAYS * 86_400_000;
    if (/^taxsense-.*\.dump\.gpg$/.test(name) && isOld) rmSync(path);
  }
  return file;
}

/** Restores into an empty, already migrated database, all or nothing. */
export async function restore(url: string, file: string, gpgArgs: string[] = []): Promise<void> {
  const [{ used }] = await neon(url).query('SELECT EXISTS (SELECT 1 FROM public.users) AS used');
  if (used) throw new Error('This database already has users. Restore into an empty one.');

  const gpg = spawn('gpg', ['--decrypt', '--no-symkey-cache', ...gpgArgs, file], { env: gpgEnv(), stdio: ['ignore', 'pipe', 'inherit'] });
  const load = spawn('pg_restore', [
    '--data-only', '--role=taxsense_owner', '--single-transaction', '--exit-on-error', `--dbname=${new URL(url).pathname.slice(1)}`,
  ], { env: pgEnv(url), stdio: ['pipe', 'inherit', 'inherit'] });
  const results = await Promise.allSettled([
    finished('gpg', gpg),
    finished('pg_restore', load),
    pipeline(gpg.stdout, load.stdin),
  ]);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

async function main() {
  dotenv.config({ quiet: true });
  const [command, file] = process.argv.slice(2);
  if (command === 'restore') {
    const url = process.env.RESTORE_DATABASE_URL;
    if (!url || !file) throw new Error('Usage: RESTORE_DATABASE_URL=<owner URL of an empty database> npm run db:restore -- <file>');
    console.log(`Restoring into ${endpointOf(url)}.`);
    await restore(url, file);
    console.log('Restored. Now delete again any account that was deleted after this backup (runbook §9).');
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url || endpointOf(url) !== PRODUCTION_ENDPOINT) throw new Error(`DATABASE_URL must point at the live database (${PRODUCTION_ENDPOINT}).`);
  const saved = await backup(url, BACKUP_DIR);
  console.log(`Saved ${saved} (${(statSync(saved).size / 1024).toFixed(1)} KB).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
