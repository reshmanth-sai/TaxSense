# TaxSense operations runbook

For whoever deploys TaxSense or is on call for it. As of 2026-12-24. Backup and restore, and the rollback checks in §4, have been rehearsed; pressing Instant Rollback on the live site has not.

## 1. Environment variables

Set them in Vercel → Project → Settings → Environment Variables, per environment (Preview, Production). A change applies only to deployments built after it, so redeploy after changing one.

| Variable | Needed | What it is |
|---|---|---|
| `GEMINI_API_KEY` | yes | Server-side Gemini key. Never give it a `VITE_` name: anything prefixed `VITE_` can end up in the browser bundle. |
| `GEMINI_MODEL` | no | Overrides the model (default in `services/ai/googleClient.ts`). |
| `GOOGLE_CLIENT_ID` | yes | Google OAuth client ID the server checks ID tokens against. |
| `VITE_GOOGLE_CLIENT_ID` | yes | The same client ID, built into the browser for the sign-in button. Public by design. |
| `SESSION_SECRET` | yes | At least 32 random characters; signs session and CSRF cookies. Changing it signs everyone out. |
| `APP_DATABASE_URL` | yes | Neon pooled URL for the `taxsense_app` login. The app refuses to query if this login is a superuser or can bypass RLS. |
| `DATABASE_URL` | migrations only | Neon owner URL. Used by `npm run db:migrate`. Keep it out of the deployed environment (see §4 for the one exception). |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | yes | Rate limits, sign-in nonces, guest revocation. |
| `APP_URL`, `ALLOWED_ORIGINS` | yes | The public origin(s) allowed to call the API. |
| `AI_GLOBAL_DAILY_REQUESTS` | no | Global AI calls per day across all users (default 5000). The spend ceiling. |
| `RATE_LIMIT_TIMEOUT_MS` | no | Redis timeout before a fail-closed 503 (default 1500). Do not change without measurements. |

Local development reads `.env` (template: `.env.example`). Integration tests read `.env.test` and only ever touch the Neon `hardening-test` branch (guards in `tests/integration/guards.ts`).

## 2. Logs

- Server logs are one JSON object per line on stdout/stderr, visible in Vercel → Deployment → Logs (or the Runtime Logs view).
- Each line has `timestamp`, `level`, `message`, and where available `requestId`, `endpoint`, `errorName`, `errorMessage`.
- Every API response carries an `X-Request-Id` header. When a user reports an error, ask for it (or find it in the browser's network tab) and search the logs for it.
- PAN, Aadhaar numbers, email addresses and passwords inside URLs are replaced with `[… REDACTED]` before a line is written (`services/log.ts`). The code does not log IPs, cookies, tokens or session ids.
- A failed health check logs `health check failed` with the check name and the error, because the production response body leaves the reason out.
- Lines worth an alert:
  - `Rate limiter unavailable (fail-closed 503)`: Redis is down or slow; sign-in and AI calls are refused.
  - `Database permission denied (bug, not outage)` or `Refusing database role that bypasses RLS`: a deployment or migration mistake, not an outage. See §4.
  - Any `… failed` line from `/api/auth/*`, `/api/session`, `/api/workspace`: an unexpected 500 (a failed sign-out logs `logout failed` and answers 503).

## 3. Health check

`GET /api/health` (rate-limited per IP):
- **200**, `status: "ok"`: the database answered `SELECT 1` as the app login (which also passes the RLS role check), Redis answered, and Gemini, Google sign-in and session signing are configured.
- **503**, `status: "degraded"`: at least one `dependencies` key is `false`. Each live check times out after 5 s (an idle Neon database can need more than 2 s to wake).
- It does not call Gemini (a model call costs money and the endpoint is public). A Gemini outage shows up as AI errors in the logs, not here.

Point an uptime monitor at it and alert on two consecutive non-200 answers.

## 4. Release check and rollback

After each release: `npm run smoke -- https://taxsenseindia.vercel.app`. It opens the public pages, the app code, the health check and the sign-in addresses. It makes no AI call and saves nothing. If it fails, roll back.

### App
1. Vercel → Project → Deployments → pick the last good production deployment → **Instant Rollback** (or **Promote to Production**). This changes no environment variables and no data.
2. Check `GET /api/health` returns 200, then sign in once and load a workspace.

- **Back to the site from before this release (`9e4f440`):** it has no sign-in and never touches the database, so it needs no database step and no extra settings. Saved work stays in the database and is there again after the next release. Someone with the app open keeps their figures but starts again from the first screen.
- Rehearsed 2026-12-24, read-only: an earlier preview build (`1e3eeb3`) and that old live build both answered correctly at their own addresses, and guest figures survived a swap from old to new and from new to old without a crash.

### Database
- Migrations only go forward; there are no down scripts. Every migration runs in one transaction, so a failed migration leaves nothing half-applied.
- Before applying a migration to production, create a Neon branch (or note the time) so production can be restored to that point with Neon's branch restore.
- **`npm run db:migrate` runs against whatever `DATABASE_URL` is, including the one in a local `.env`, and asks nothing.** Check the endpoint first. To rehearse, run `npx vitest run --config vitest.integration.config.ts tests/integration/migrations.test.ts`.
- `003_least_privilege.sql` creates `taxsense_app` without a login. After the first production run, give it a password as the owner (`ALTER ROLE taxsense_app LOGIN PASSWORD …`; create it with SQL only, never in the Neon console, which would let it bypass RLS) and put its URL in `APP_DATABASE_URL`.
- **The 002–008 release (workspace version, least-privilege role, RLS, login function, version grant, account deletion, idle sign-out)** ships together with the wave 10 app code:
  - Rolling the app back to a build of this branch from before wave 10 (none was ever released) needs `DATABASE_URL` (owner) in the runtime environment again, because older builds connect as the owner. Re-add it, redeploy the old build, and remove it again once the new build is back.
  - Rolling the database back instead (restoring the pre-release branch) drops every sign-in and workspace saved since the release. Prefer fixing forward.
- `009_cleanup_index.sql` only adds an index. Builds from before it work with it, so an app rollback needs no database step.

### Bad configuration
- `Refusing database role that bypasses RLS`: `APP_DATABASE_URL` points at the owner. Set it to the `taxsense_app` URL and redeploy.
- `Database permission denied`: a migration grant is missing (`006_workspace_version_grant.sql` was found this way). Apply the missing grant; do not switch the app to the owner login.

## 5. Common incidents

| Symptom | Likely cause | Action |
|---|---|---|
| Sign-in and AI answer 503, health shows `redis: false` | Upstash outage or wrong token | Check Upstash status and the two Upstash variables. Requests fail closed by design; nothing to roll back. |
| Everything 503, health shows `database: false` | Neon outage, suspended compute, or wrong `APP_DATABASE_URL` | Check Neon status and the URL. |
| AI cost rising fast | Abuse or a loop | Lower `AI_GLOBAL_DAILY_REQUESTS` and redeploy. Per-user and per-IP limits are already on. |
| Everyone signed out at once | `SESSION_SECRET` changed | Expected after a rotation. |

## 6. End-to-end tests

- `npx playwright test`: builds the app, serves it as `taxsense.localhost` (so the localhost-only demo history stays off), stubs every `/api` call in the browser and runs the journeys in `e2e/` four times: Chrome, Safari's engine, an iPhone and an Android phone. Add `--project=chrome` for a quick run. Needs no secrets. First time: `npx playwright install chromium webkit`.
- Against a deployment: `E2E_BASE_URL=<preview URL> E2E_LIVE=1 npx playwright test`. No stubs; the guest journey then calls the real Gemini extraction (costs one AI call), and the signed-in sign-out journey is skipped (it needs a real Google account).
- The tests ask the browser for reduced motion: some landing cards animate forever and never hold still for a click.

## 7. CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests (a branch without a pull request is not checked): type check, unit tests, build, Tailwind class check, and `npm audit --omit=dev --audit-level=high`; a second job runs the stubbed end-to-end tests once per browser (Safari and iPhone on macOS, because WebKit is too slow on GitHub's Linux machines) and keeps traces of any failure for 7 days. Integration tests are not in CI: they need the Neon test branch and Upstash credentials as repository secrets.

## 8. Form 16 accuracy test

- `npm run eval:form16` checks the test cases and prints how many Gemini calls a live run would make. It makes no network call.
- `npm run eval:form16 -- --live` runs every case through the same extraction code as `/api/extract-pdf` and `/api/extract`, then prints each wrong field and a per-field accuracy table. It uses `GEMINI_API_KEY` from the environment or `.env`, and costs 2 Gemini calls per PDF or image and 1 per `.txt` case.
- Cases: 3 synthetic Form 16s built in memory, plus real ones in `evals/form16/private/` (gitignored; never commit them). Add `evals/form16/private/cases.json`: `[{ "id": "...", "file": "name.pdf", "expected": { "grossSalary": 1250000, "deduction80C": 150000, "hraExemption": null } }]`. `null` means "not in the document"; a field left out is not scored. Names and PANs are never printed.
- `npm run eval:form16 -- --rules` scores the on-device reader (`src/utils/form16/`: pdf.js text, then fixed rules) on the same cases. No network, no key: safe to run on real Form 16s. Photos are skipped (they always need AI); a document the rules do not recognise prints `NOT_RECOGNISED`.
- Run it before and after any change to the extraction prompt, the Gemini model, or the Form 16 reader.

### Chat answers

- `npm run eval:chat` checks the 15 cases and their scoring rules. No network call.
- `npm run eval:chat -- --live` asks Gemini each question through the same prompt code as `/api/chat` and prints each failure: wrong figures, off-topic answers, or obeying text hidden in a document. About 15 Gemini calls. The person and figures are made up.
- Answers vary, so run a failed case again before changing anything. Run it after any change to the chat prompt or model.

## 9. Backup and restore

Neon can only go back 6 hours on the free plan. These backups cover anything older.

### Back up
1. Once, on a new computer: `brew install libpq gnupg`.
2. In a terminal, in the project folder: `npm run db:backup`. Type the backup passphrase twice (Tab moves to the second box, Enter confirms).
3. It prints the file it saved in `~/TaxSense-backups`. Run it every week and before every migration.

- It reads `DATABASE_URL` from `.env` and stops unless that is the live database. It only reads.
- It saves `users` and `tax_workspaces`. Sign-ins are left out, so everyone signs in again after a restore.
- The data is encrypted before it reaches the disk. **Without the passphrase a backup cannot be opened by anyone**, so keep it in a password manager.
- Each successful run deletes backups older than 30 days. If no run happens, old files stay.
- The files are on one computer only. If it is lost, so are the backups.

### Restore
1. In Neon, create a new empty database (for example `restored`) on the branch the app uses, and copy its owner URL.
2. Create the tables: `DATABASE_URL='<owner URL>' npm run db:migrate`. Check that the URL is the new database first.
3. `RESTORE_DATABASE_URL='<owner URL>' npm run db:restore -- ~/TaxSense-backups/<file>`. It is all or nothing, and refuses a database that already has users.
4. **Delete again every account that was deleted after the backup was made.** The backup still contains them. If the old database can be read, they are the ids in `restored` that are no longer in the old `users` table.
5. Point `APP_DATABASE_URL` at the new database (same `taxsense_app` login), redeploy, and check `/api/health` and one sign-in.

Rehearsal: `npx vitest run --config vitest.integration.config.ts tests/integration/backup.test.ts` backs up made-up data, restores it into an empty database and compares every row. Last passed 2026-12-23.
