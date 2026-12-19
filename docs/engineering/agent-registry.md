# Agent registry

Live record of every delegated task. A file may appear in only one active allow-list. Concurrency limit: 3 delegated agents at once.

Delegation order: Antigravity Gemini (`agy`, model `gemini-4-hydrogen-xhigh`) first, Claude subagents second, Claude directly last. Claude reviews and integrates everything.

## Gemini liveness gate (2026-12-14)

| Check | Result |
|---|---|
| Headless READY prompt (`--mode plan`) | Pass: `SUCCESS`, "READY", 11 s |
| `agy models` | Pass on retry: `gemini-4-hydrogen-{low,medium,high,xhigh}` |
| File create, edit and readback in a disposable git repo (`--sandbox --mode accept-edits`) | Pass on xhigh: byte-exact contents verified with `od -c`; no writes outside the probe directory; probe deleted |

**Constraint found:** headless `agy` auto-denies shell commands, and `--dangerously-skip-permissions` is not used. Gemini agents can read and edit files but cannot run tests, so Claude runs every completion-condition command.

**Side effect:** every `agy` session writes `.ijfw/` and `ijfw/` (IJFW hooks) into its working directory. These are ignored in scope checks.

## Isolation

- Agents work in `/Users/sai/TaxSense-wt/<task>`, an rsync of the hardening tree that excludes `.env*`, `.git`, `dist` and `.ijfw`. `node_modules` is a symlink.
- The read-only audit snapshot is `/Users/sai/TaxSense-wt/audit-snapshot`, verified to contain 0 `.env` files.
- Agents never receive database or Redis credentials.

## Tasks

| ID | Agent | Mode | Workdir | Allow-list (write) | Status |
|---|---|---|---|---|---|
| A1 | Gemini xhigh | plan (read-only) | audit-snapshot | none | accepted (13 findings; F-01, F-05, F-10 verified; F-05 P1→P0) |
| A2 | Gemini xhigh | plan (read-only) | audit-snapshot | none | accepted (9 findings; B-01, B-02 verified; +B-10 migration splitter) |
| A3 | Claude subagent `ijfw-security-auditor` (sonnet) | read-only | audit-snapshot | none | accepted (spot-checked S-02, S-03, S-04) |
| A4 | Claude subagent (sonnet): Capital Gains and export parity | read-only | audit-snapshot | none | accepted (C-01, C-02 verified; C-01 P0→P1) |
| R1 | Claude subagent `ijfw:architect`: RLS design review | read-only | audit-snapshot | none | accepted (blockers fixed in rev 2: schema CREATE, ownership-transfer order, app-side release gate; option B recommended as a decision) |
| R2 | Gemini xhigh: RLS design review | plan (read-only) | audit-snapshot | none | attempt 1 failed (headless read_file auto-denied on .sql.draft files, empty output); attempt 2 (plain .sql copies) failed identically — headless agy cannot read files under db/ here; attempt 3: all SQL + repo queries inline in the prompt (no file reads) — SUCCESS (226 s, 0 denials, 7 findings). Accepted, reconciled with R1; R2-07 (repository breakage) adopted as a release gate |
| R3 | Gemini xhigh: review of draft 004 (login option B) | plan (read-only), SQL inline in prompt | scratch folder (no repo access) | none | accepted 2026-12-15: 6 findings; F-01, F-03, F-04 fixed before first apply; F-05 partly adopted (operator qualification unnecessary: pg_temp is never searched for operators); F-02, F-06 documented |
| K1-R | Gemini xhigh: review of the K1 fix | plan (read-only), diff and tests inline | scratch folder | none | accepted 2026-12-15 with corrections: F1 (unhandled rejection) disproved by experiment, though its test exposed a fake-client artefact that was fixed; F3 and F4 adopted; F2 (cancel in-flight calls, retry policy) deferred as a decision; F5 not applicable (cache already cleared on client rebuild). First attempt failed: Claude's command ran agy inside the repo with an empty prompt; stray files removed, no edits made |
| K11-R | Gemini xhigh: review of the K11 validator | plan (read-only), diff, tests, types and engine inline | scratch folder | none | accepted 2026-12-15: no validator defects; 4 test gaps (NaN, positive overflow, null optional, non-string text) and weak path assertions, all adopted |
| F05-R | Gemini xhigh: review of the F-05 change | plan (read-only), diff and code inline | scratch folder | none | accepted 2026-12-15: 9 findings. 1 to 6 fixed; 8 and 9 partly adopted (sign-in button, dialog summary); 7 (autosave right after loading) was there before and is left. Not adopted: server-side account check on saves |

## Locks (files under active write assignment)

None. Phase 1 makes no delegated writes.

## Wave 0 re-check (2026-12-15)

| Check | Result |
|---|---|
| `agy --version` / `agy models` | 1.5.31; `gemini-4-hydrogen-xhigh` listed |
| Headless READY (`--mode plan`, xhigh, empty scratch dir) | `SUCCESS`, "READY", 99 s, 74,780 tokens |
| File create, edit, readback in a disposable git repo (`--sandbox --mode accept-edits`) | Pass: byte-exact (`od -c`, shasum match); only `created.txt`, `probe.txt` and the known IJFW `.ijfw/` marker changed; nothing newer outside the probe; probe deleted. 51 s, 38,075 tokens |

## Wave 1 (2026-12-15)

Workdirs: plain copies made with `git archive 9366aac`, `.ijfw/` and `ijfw/` removed, own `git init` + baseline commit, no `.env*` except the tracked placeholder `.env.example` (verified by hash/shape, contains no real values), no `node_modules` during agent runs. Shell is auto-denied in headless `agy`.

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G1 | 5 | Gemini xhigh | `/Users/sai/TaxSense-wt/G1-taxinputs` | `taxCalculator.ts` (buildTaxData), `taxCalculator.test.ts`, `App.tsx` (taxData memo), `ContextService.ts`, `DeductionCard.tsx`, `FilingReviewCard.tsx` | integrated (uncommitted) | 194,399 / 139 s |
| G2 | 6 | Gemini xhigh | `/Users/sai/TaxSense-wt/G2-landing` | 2 landing components, `landing/helpers/landingTax.ts` + test | integrated (uncommitted) | 185,691 / 190 s |
| G3 | 16 | Gemini xhigh | `/Users/sai/TaxSense-wt/G3-vault` | `DocumentVault.tsx`, `vault/extractionMapping.ts` + test | integrated after 1 re-brief (uncommitted) | 237,676 + 116,681 / 169 s + 157 s |

G3 re-brief reason: attempt 1 always wrote 80E/80G/80TTA, so a Form 16 without them reset manual entries to 0 (data-loss regression found in Claude review). Fixed by writing them only when extraction returned a value; new test fails on attempt 1 and passes on attempt 2.

## Wave 2, part 1: G4 (2026-12-15)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G4 | 3 | Gemini xhigh | `/Users/sai/TaxSense-wt/G4-confirm` (baseline `cd718f2`) | `ExtractionConfirm.tsx`, `extractionConfirmValues.ts` + test (new), `App.tsx` (`acceptExtractedData` only) | integrated (uncommitted) | run 1: 228,208 / 24 s (failed); run 2: 231,432 / 230 s |

- Run 1 failed with no output: headless `agy` auto-denied a `read_file` permission. Nothing in the folder changed. Not worked around with `--dangerously-skip-permissions` or a permissions rule. Retried once with "read only relative paths inside this folder"; run 2 succeeded.
- Claude review edit: one help-text line under the renamed "HRA Exemption" field (it still described HRA received).
- Claude mutation check: with the old HRA initialisation and 80TTA fallback put back, 4 of 5 G4 tests fail; with the fix, 5 pass.
- Not covered by an automated test: removal of the second save in `App.acceptExtractedData` (App is not testable in the node test setup); covered by diff review and a scripted reproduction with the real store.

## Logout security fix: L1 (2026-12-16)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| L1 | Sign-out reported as done while the session stays valid | Gemini xhigh, then Claude rework | `/Users/sai/TaxSense-wt/L1-logout` (baseline `238a31f` + known-failure test) | `api/auth/logout.ts`, `services/rateLimit.ts` (`LOGOUT_RATE_LIMIT` only), `apiClient.ts`, `SessionService.ts`, `logoutState.ts` + test, `SignOutPendingDialog.tsx`, `App.tsx`, `useSessionTimeout.ts`, `authSessionSecurity.test.ts` | integrated (uncommitted) | 421,387 / 534 s |

- Kept from Gemini: the server fix, the server tests, the design (stored marker, block in `apiFetch`, dialog).
- Reworked by Claude: 4 type errors; guest data stayed on screen until the server answered; several flags decided whether completion ran; other tabs could stay blocked without a retry button if the first tab closed. `useSessionTimeout.ts` needed no change.
- Mutation check: putting back each of the 4 faults makes tests fail.

## Wave 3: chat (2026-12-17)

Liveness gate re-run first: READY passed; the file probe failed twice with relative paths (Gemini tried shell, which is denied, and wrote nothing) and passed once briefed with absolute paths and "no shell". `agy` 1.5.32 is the latest. Task cards now give absolute paths.

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G5 | 1 | Gemini xhigh | `/Users/sai/TaxSense-wt/G5-chatctx` (baseline `8863b19`) | `src/services/ai/ContextService.ts`, `ContextService.test.ts` (new) | integrated (uncommitted) | 91,597 / 85 s |
| G6 | 2 | Gemini xhigh | `/Users/sai/TaxSense-wt/G6-chatmem` (baseline `8863b19`) | `src/services/ai/ConversationMemory.ts`, `ConversationMemory.test.ts` (new) | integrated (uncommitted) | 56,007 / 79 s |

- Both first runs succeeded; both stayed inside their allow-lists. An `ijfw/` folder in each copy was written by the IJFW hook, not the agent, and was not integrated.
- Claude review: no edits needed. Against the old code, 2 of 3 G5 tests and 2 of 4 G6 tests fail; with the fix all pass.
- Incident (Claude, not an agent): a shell loop that failed to `cd` ran its commands in the original `/Users/sai/TAXSENSE`. It created one symlink `node_modules/node_modules`, which was removed after checking its target. No test ran (no test files matched), no stash or ref changed, the 19 changed files there are unchanged. An empty `node_modules/.vite-temp` folder was left as found. Later loops check the folder before running anything.

## Wave 4: persistence (2026-12-17)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G7 | 9 | Gemini xhigh | `/Users/sai/TaxSense-wt/G7-snapshot` (baseline `dcc1275`) | `CloudWorkspaceSync.ts` (`workspaceSnapshot` only), `useTaxStore.ts` (`addFilingHistory` only), `App.tsx` (`executeFilingSubmission` only), `workspaceSnapshotLimits.test.ts` (new) | integrated (uncommitted) | 220,484 / 156 s |
| 12 | 12 (B-07) | Claude directly | hardening | `db/migrations/002_workspace_version.sql` (new), `authRepository.ts`, `api/workspace.ts`, `SessionService.ts`, `CloudWorkspaceSync.ts` (autosave controller), `App.tsx` (conflict wiring), tests | integrated (uncommitted) | n/a |

- G7 first run succeeded, inside its allow-list; no Claude edits. All 3 new tests fail on the old code.
- 12 ran after G7 was integrated, because both touch `CloudWorkspaceSync.ts` and `App.tsx`.
- Migration `002_workspace_version.sql` was applied to `hardening-test` only (see `db/proposed/TEST_BRANCH_HISTORY.md`); production is untouched.
- Mutation checks for 12: repository ignoring the version, create-only save overwriting, API without 409, client not sending the version, autosave treating a conflict as an error: each makes a test fail.
- Not tested automatically: the 6 lines in `App.tsx` that send an autosave conflict to the sign-in sync (no browser run).
- K11-FU1 (your decision, 2026-12-17: stop saving lots): Claude directly. The cloud copy leaves out `lots`; loading rebuilds them with `lotsFromTransactions`, the same call the upload uses. The server now accepts a statement without lots (older copies with lots still load). A 1,500-trade statement now saves (about 890 fitted before). Mutation checks: keeping lots in the snapshot, or not rebuilding them on load, each make a test fail.

## Wave 5: privacy and prompts (2026-12-17)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G8 | 11 | Gemini xhigh | `/Users/sai/TaxSense-wt/G8-logs` (baseline `75fb96e`) | `api/extract.ts`, `src/services/extractLogging.test.ts` (new) | integrated (uncommitted) | 82,841 / 97 s |
| G9 | 15 | Gemini xhigh, then Claude review edit | `/Users/sai/TaxSense-wt/G9-prompt` (baseline `75fb96e`) | `services/ai/promptBuilder.ts`, `api/chat.ts`, `ContextService.ts` + test, `promptBuilder.test.ts` (new) | integrated (uncommitted) | 133,201 / 266 s |
| G10 | 10 | Gemini xhigh, plan mode (no writes) | `/Users/sai/TaxSense-wt/G10-privacy` | none: draft only | draft in `docs/engineering/PRIVACY_COPY_DRAFT.md`, awaiting your approval | 353,284 / 475 s |

- All three first runs succeeded and stayed inside their allow-lists (G10 wrote nothing).
- G8: on the old code the tests fail only because the new function is missing, so Claude also put the leak back (logging the reply): a test fails.
- G9 Claude review edit: the PAN pattern required a boundary, so a PAN glued to text in OCR output ("PANABCDE1234F") was not redacted. Now any PAN-shaped run is redacted. 9 of 11 tests fail on the old code.
- G10 Claude review: 3 of 33 rows changed (cookies are in fact set; two badge labels).

### Wave 5b: delete control and privacy wording (2026-12-17)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G15 | delete my saved data | Gemini xhigh | `/Users/sai/TaxSense-wt/G15-delete` (baseline `edffb29`) | `src/services/CloudWorkspaceSync.ts`, `src/App.tsx` (Settings Danger Zone + handler), `src/services/deleteSavedWorkspace.test.ts` (new) | integrated (uncommitted) | 257,705 / 166 s |
| G16 | 10 (approved wording) | Gemini xhigh | `/Users/sai/TaxSense-wt/G16-copy` (baseline `edffb29`) | the 8 component files named in `PRIVACY_COPY_DRAFT.md` | integrated (uncommitted) | 120,572 / 76 s |

- Both first runs succeeded and stayed inside their allow-lists; no Claude edits. agy also wrote an `ijfw/` folder in each copy (hook output, not integrated).
- G15 order: pause autosave, wait for the save in flight, delete on the server, then sign out. A failed delete resumes autosave. Mutation checks (no wait, no resume, `idle()` not waiting): each makes a test fail.
- G16: all 33 approved strings found in the files; the Google privacy link kept; the `LegalSection.tsx` heading left alone (open question 3).
- Not tested automatically: the Settings button wiring in `App.tsx` (no browser run).

## Wave 6: backend security (2026-12-17)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| 13 | 13 (CVEs) | Claude | hardening | `package-lock.json` (`npm audit fix`, no `--force`) | integrated (uncommitted) | n/a |
| 13b | Express could not start | Claude | hardening | `package.json` (override scoped to `@vercel/node`), `package-lock.json` | integrated (uncommitted) | n/a |
| K6 | K6 | Claude | hardening | `services/security/bodyLimits.ts` (new), `server.ts`, `src/services/bodyLimits.test.ts` (new) | integrated (uncommitted) | n/a |
| 18 + S-01 | 18, S-01 | Claude | hardening | `services/rateLimit.ts`, `services/security/http.ts`, `src/services/preSessionLimit.test.ts` (new), `src/services/apiSecurity.test.ts` | integrated (uncommitted) | n/a |
| G11 | 14 | Gemini xhigh, then Claude review edit | `/Users/sai/TaxSense-wt/G11-aicost` (baseline `276773d`) | `services/ai/googleClient.ts`, `api/chat.ts`, `api/extract.ts`, `api/extract-pdf.ts`, `src/services/aiCallBounds.test.ts` (new) | integrated (uncommitted) | 175,540 / 276 s |

- `npm audit --omit=dev`: 11 → 0. Six dev-only findings (`tar`, `glob`, `minimatch`, `ajv`) need `npm audit fix --force` (breaking); left.
- Pre-existing bug found: since `9e4f440` the global `path-to-regexp` ^6 override broke Express 4 routing, so `npm run dev` / `npm start` threw on the first route. The override now applies to `@vercel/node` only; Express uses 0.1.13; audit still 0. The built server was started and probed.
- That probe ran with the hardening `.env` loaded: `/api/health` (no database access) added one 60-second rate-limit counter in the configured Upstash Redis. No database was touched. Later server probes run without credentials.
- Sign-in limit raised 10 → 30 per 15 min per IP: carrier-shared IPs (CGNAT) locked out real users.
- G11 first run succeeded inside its allow-list. Claude review edit: one timer per attempt instead of two identical ones.
- Mutation checks: per-IP check moved out, global cap removed, IPv6 key off, attempts reset per model, no abort signal, abort after a finished reply: each makes a test fail. Removing the "stop after caller abort" break is an equivalent mutant (the loop's next check stops it).
- Not tested automatically: the chat loop stopping on disconnect inside `api/chat.ts` (only `abortOnClose` is unit-tested).

## Wave 9: UI and lean (2026-12-17)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| G13 | 19 | Gemini xhigh | `/Users/sai/TaxSense-wt/G13-stubs` (baseline `e6d09b1`) | `AIFilingWorkspaceModal.tsx`, `App.tsx` (settings AI block) | integrated (uncommitted) | 111,975 / 63 s |
| K5 | K5 | Gemini xhigh (2 runs) | `/Users/sai/TaxSense-wt/K5-ingest` (baseline `e6d09b1`) | `DocumentVault.tsx`, `useTaxStore.ts` (type), `Sidebar.tsx`, `VaultComponents.tsx`, `uploadViewState.test.ts` (new) | integrated (uncommitted) | 170,768 + 225,038 / 65 + 185 s |
| F07 | F-07, F-11 | Gemini xhigh, then Claude review edit | `/Users/sai/TaxSense-wt/F07-dialogs` (baseline: hardening after G13 + 20) | `src/hooks/useDialog.ts` + test (new), `App.tsx`, 10 overlay components | integrated (uncommitted) | 329,366 / 297 s |
| 20 | 20 | Claude | hardening | 8 dead files, `ConversationMemory.extractRecentTopics`, `autoprefixer`, stale `App.tsx` import/comment | integrated (uncommitted) | n/a |

- G13: removed the "Download Package" / "View Processing Log" stubs and the AI model + temperature settings (the server fixes both).
- K5 run 1 produced nothing: a `read_file` outside the folder was denied. Re-briefed once with exact absolute paths; permissions unchanged. Run 2 succeeded inside its allow-list (left `Sidebar.tsx` unchanged: it only passes the state through).
- K5: every failure ends in `ERROR` with a message; pasted text survives a failure; the paste flow got the cancel/generation guard. `ingestionState` is only in sessionStorage, never in the cloud workspace, so the new value cannot break autosave.
- F07 Claude review edit: Escape on the extraction-confirm dialog does nothing (it would discard an unreviewed AI extraction); Cancel still does.
- 20: dead set rebuilt from an esbuild metafile over every entry point, then a whole-tree grep. `src/types.ts` and `vite-env.d.ts` appear unreached only because they are type-only; `src/lib/empty-module.ts` is used by `vite.config.ts`. Deleted about 1,070 lines (8 files: 1,049; the method: 18) plus `autoprefixer`.
- Mutation checks: `ERROR` shown as uploading; stage keys honoured with modifiers held: each makes a test fail.
- Not tested automatically: any of the UI wiring (no DOM test harness); no browser run. Not fixed here: F-07's "chat leaks across family profiles" (data model change).
- Accessibility review (`ijfw-accessibility-eng`, read-only, static): 2 BLOCK (5 overlays without dialog semantics; no focus ring on the search inputs), 6 FLAG.
- F07b (Gemini xhigh, `/Users/sai/TaxSense-wt/F07b-a11y`, 238,986 tokens / 159 s): fixed both BLOCKs and FLAGs 3–5 (Enter only from the search input; copilot opens on its input via `data-autofocus`; focus falls back to `<main>` when the opener is gone) and the mobile sidebar drawer. Mutation (ignore `data-autofocus`) caught. Left as FLAG: Cmd+K over another modal, first focus on Close in some dialogs, no Escape hint on the extraction-confirm dialog.

## Wave 10: database, release-gated (2026-12-18)

| ID | Finding | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| B10 | B-10 | Gemini xhigh | `/Users/sai/TaxSense-wt/B10-split` (baseline `acbb1da`) | `db/migrate.ts` (`splitSqlStatements`), `src/services/splitSqlStatements.test.ts` (new) | integrated (uncommitted) | 155,242 / 256 s |
| R2-07 | R2-07 | Claude | hardening | `services/db/{neonClient,authRepository}.ts`, `api/auth/{google,logout}.ts`, `services/security/session.ts`, `db/migrate.ts` (owner executor), tests, `.env.example` | integrated (uncommitted) | n/a |
| 005 | (found by T11) | Claude | hardening | `db/proposed/005_workspace_version_grant.sql.draft` (new) | applied to `hardening-test` only | n/a |

- B10: 6 of its 10 tests fail on the old splitter. The real drafts split into 19 / 20 / 8 statements, matching `TEST_BRANCH_HISTORY.md`.
- R2-07: the runtime uses `APP_DATABASE_URL` (`taxsense_app`). Before the first statement it refuses a superuser or BYPASSRLS login. Login and session lookup are one SECURITY DEFINER call each (004, 003). Every other statement on user rows runs after `set_config('app.user_id', …, true)` in one transaction; there is no plain-query fallback. SQLSTATE 22023 → 400 `INVALID_LOGIN_INPUT`; 42501 → logged `DB_PERMISSION` (500).
- Deviation from the design note: when the database cannot confirm a revoke, logout answers 503 and keeps the cookies (matches the wave 4 logout fix) instead of clearing them.
- T11 (`tests/integration/repository.test.ts`, app login under RLS) failed with 42501 on the versioned save: 002 grants column UPDATE without `version`. Draft 005 fixes it; applied through `apply-forward-to-test-branch.mts` with the endpoint and branch marker checked; then T11 passed.
- Mutation checks: no `set_config`; plain-query fallback; no role check; no 22023 mapping: each makes a test fail. The first role-check test was vacuous (the owner also lacks EXECUTE on the definer function, so it failed for the wrong reason); it now uses `SELECT 1`.
- Not tested: the cross-user check in T11 is weak (the repository uses one id for context and filter); `rls.test.ts` covers RLS directly. Production has none of 002–005.

## Wave 11: operations (2026-12-18)

| ID | Item | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| W11A | Structured logs, request IDs, redaction | Gemini xhigh | `/Users/sai/TaxSense-wt/W11A-logs` (baseline `262cf7e`) | `services/log.ts` + test (new), `googleClient.ts`, `http.ts`, 6 API handlers | integrated (uncommitted) | 185,380 / 260 s |
| W11B | Deep health check | Gemini xhigh | `/Users/sai/TaxSense-wt/W11B-health` (baseline `262cf7e`) | `api/health.ts`, `pingRedis` in `rateLimit.ts`, `pingDatabase` in `neonClient.ts`, test (new) | integrated (uncommitted) | 129,818 / 183 s |
| CI, runbook | CI workflow, rollback runbook, env docs | Claude | hardening | `.github/workflows/ci.yml`, `docs/engineering/OPERATIONS_RUNBOOK.md` | written (uncommitted) | n/a |

- Claude wrote CI and the runbook directly: both depend on release facts from this session (drafts 002–005 ship with the wave 10 code, owner URL only for migrations) that a fresh agent does not have.
- Claude review edits:
  - The logger redacts the object instead of serializing, parsing and serializing again.
  - Every route outside the security gate (`google`, `nonce`, `logout`, `session`, `guest`, `health`) now sets `X-Request-Id` on entry. In W11A as delivered, those routes made a fresh random id inside the catch block, which the user never saw.
  - The health check logs which check failed and why (the production body hides it).
  - Passwords inside URLs are redacted.
  - `neonClient` logs go through the logger.
  - The server no longer accepts `VITE_GEMINI_API_KEY` or a lowercase `gemini` variable as the Gemini key. No local `.env` uses either (checked by name only).
  - `tests/setup/hermetic-env.ts` now also blanks `APP_DATABASE_URL` and `TEST_APP_DATABASE_URL` (a wave 10 gap).
- Behaviour change: error-level AI log lines now go to `console.error`, not `console.log`; one test's console spy was updated.
- Mutation checks (no redaction; any request id accepted; no header outside the gate; no health timeout; database health from configuration only; no 500 log in workspace): each makes a test fail.
- The unit tests pass with an empty environment and no `.env`, as on CI. The built server was started without credentials from a folder with no `.env`: health answered 503 with `X-Request-Id` and no details; a valid client id was echoed, an invalid one replaced.
- Not tested: CI on GitHub (the branch is not pushed); live database and Redis health against real services; the runbook's rollback steps.

## Wave 12, part 1: local end-to-end tests (2026-12-18)

| ID | Item | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| W12 | E2E journeys | Gemini xhigh | `/Users/sai/TaxSense-wt/W12-e2e` (baseline: hardening `8be6850` plus the Playwright config) | `e2e/fixtures.ts`, `e2e/guest-filing.spec.ts`, `e2e/signout-failure.spec.ts`, `e2e/capital-gains.spec.ts` (all new) | integrated (uncommitted) | 139,552 / 215 s |
| harness | Playwright config, preview host, smoke spec, CI job | Claude | hardening | `playwright.config.ts`, `e2e/vite.e2e.config.ts`, `e2e/smoke.spec.ts`, `.github/workflows/ci.yml`, `.gitignore`, `package.json` | written (uncommitted) | n/a |

- `@playwright/test` pinned to 1.65.2, the version whose Chromium was already cached (no browser download). Dev dependency only; `npm audit --omit=dev` stays 0.
- Claude explored the real UI first (stubbed API, production build) and gave Gemini exact selectors and reply shapes. Gemini flagged one wrong fact in the card instead of guessing: the PDF statement does not show the employer name.
- Claude fixes after running the specs:
  - `openSidebarItem` moves the pointer off the sidebar after a click, because hovering expands the sidebar over the page.
  - The signed-in test opens `/dashboard`, because `/` is always the landing page.
  - A confirmed sign-out lands on `/start?redirect=…`, not the landing page; the test now checks for that.
  - The salary check matches only a visible copy of the figure.
- Mutation checks (no CSRF header; no sign-out failure dialog; gross salary dropped in the extraction mapping; STCG always shown as zero): each makes a journey fail. The suite passed 3 runs in a row.
- Findings, not fixed (outside this wave): with the sidebar collapsed, sign-out is only a clickable `<div>` (no keyboard access), and a click anywhere on the profile card signs out. Some landing cards animate without end (WCAG 2.2.2 asks for a way to pause motion that lasts over 5 s), though the app does respect the reduced-motion setting.
- Not done: the staging part of wave 12 (preview deployment, live run, real Google sign-in, Redis outage drill, load smoke test). It needs approval to push and to set preview variables.


## Wave 13: AI test set (2026-12-18)

| ID | Item | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| W13A | Shared Form 16 extraction module, scorer, synthetic cases, eval script | Gemini xhigh | `/Users/sai/TaxSense-wt/W13A-eval` (baseline `4fc7033`) | `services/ai/form16Extraction.ts`, `evals/form16/score.ts`, `evals/form16/synthetic.ts`, `scripts/eval-form16.ts`, `src/services/form16Eval.test.ts` (all new); `api/extract.ts`, `api/extract-pdf.ts`, `src/services/extractLogging.test.ts` (import only), `package.json` (one script), `.gitignore` (one line) | integrated (uncommitted) | 172,763 / 217 s |

- Gemini delivered inside its allow-list. Claude checked that the extraction prompt is byte-identical after the move and that the caps and sanitising were moved verbatim. The routes' replies, validation and logs are unchanged.
- Gemini flagged one wrong fact in the card: `authSessionSecurity.test.ts` does not mock `googleClient`. It wrote the mock in standard Vitest style instead.
- The script loads the local `.env` (through `googleClient`, as the server does), so `--live` uses the Gemini key in `.env`. The key is only checked for emptiness, never printed.
- Script checks: the dry run makes no network call and plans 6 calls for the 3 synthetic cases; `--live` without a key exits 1; private cases with a fake PDF, an unknown field or a missing file are each rejected by name.
- Mutation checks (±2 tolerance; 0 accepted for "not in document"; 80C cap removed): each makes a test fail.
- Not tested: a live run (it calls Gemini and needs approval). Private-field masking sits in the script's live loop and has no unit test.

### Wave 13 follow-up: live checks and backup model (2026-12-18, Claude)

- Live runs, made-up data only, key passed to each run only:
  - `gemini-3.6-flash`: a one-word question took 54.6 s; one synthetic Form 16 PDF read took 26.7 s, over the 25 s attempt limit, so all 3 eval cases timed out.
  - `gemini-2.5-flash` (the backup model): 404, "no longer available to new users".
  - `gemini-3.5-flash-lite`: 4.6 s and 1.1 s. Eval run: 2 of 3 synthetic cases had every field right; case `basic` failed after 3 attempts with 503 "high demand" (31/47 fields, 66.0%, all misses from that case). The app's retries made 10 requests (5 refused with 503) against 6 planned.
- Network to Google answered in 0.25 s.
- Fix (uncommitted): the backup list now ends with `gemini-3.5-flash-lite` instead of `gemini-2.5-flash`. New test written first and watched fail.
- Finding, not fixed: after a 503 or 429 the app retries the same model up to 3 times and never tries the backup model, so the backup only helps on non-transient errors such as 404.
- Busy-reply switch (uncommitted; Claude directly: a 3-line change in a loop already reviewed this session, smaller than a task card): after a 503 or 429, the app now moves straight to the next model instead of waiting and retrying the same one. On the last model it keeps the old wait-and-retry. The 3-attempt cap and the time budget are unchanged; timeouts (408) and 500s still retry the same model. Tests written first and watched fail; mutation "switch even on the last model" is caught.

## Wave 14: Form 16 read on the device (2026-12-18)

| ID | Item | Agent | Workdir | Allow-list (write) | Status | Tokens / time |
|---|---|---|---|---|---|---|
| deps | `pdfjs-dist` 6.5.438 (exact) | Claude | hardening | `package.json`, `package-lock.json` | installed (uncommitted) | n/a |
| fixes | pdf.js 6 API, test paths, Escape handler, e2e race, sidebar stuck-open bug, wording draft | Claude | hardening | `src/utils/form16/pdfText.ts`, `src/utils/form16/parseForm16Text.test.ts`, `src/components/DocumentVault.tsx`, `e2e/form16-local.spec.ts`, `src/components/sidebar/Sidebar.tsx`, `docs/engineering/PRIVACY_COPY_DRAFT.md`, runbook §8 | written (uncommitted) | n/a |
| W14A | PDF text reader, rule-based Form 16 parser, TRACES-style synthetic cases, eval `--rules` | Gemini xhigh | `/Users/sai/TaxSense-wt/W14A-reader` (baseline `f8c2a10`) | `src/utils/form16/pdfText.ts`, `src/utils/form16/parseForm16Text.ts` + test (new); `evals/form16/synthetic.ts`, `scripts/eval-form16.ts`, `src/services/form16Eval.test.ts` (only if needed) | integrated (uncommitted) | 184,319 / 374 s |
| W14B | Read-on-device-first upload flow, Gemini consent panel, e2e | Gemini xhigh | `/Users/sai/TaxSense-wt/W14B-ui` (baseline `f8c2a10`) | `src/utils/form16/pdfWorker.ts` (new), `src/components/DocumentVault.tsx`, `e2e/guest-filing.spec.ts`, `e2e/form16-local.spec.ts` (new) | integrated (uncommitted) | 205,751 / 241 s |

- Before the cards: Claude checked that the main pdf.js build crashes in Node 24 (`toHex is not a function`, a very new JavaScript feature) and that the legacy build reads the synthetic PDF in ~200 ms. Both cards use only the legacy build.
- `npm install` warned that it did not run install scripts for `protobufjs` and `esbuild` (npm's install-script approval); the build is checked after integration.
- Both agents stayed inside their allow-lists and ran in parallel on separate files. W14A flagged a real flaw in the card: in the two-column TRACES header, the card's name rule would have read the employer's name as the employee's. It matches names by column instead.
- Claude fixes after integration:
  - pdf.js 6 has no `isEvalSupported` option (it no longer uses eval) and closes through the loading task, not the document: `pdfText.ts` adjusted.
  - The parser test imported `evals/` one folder too shallow.
  - The consent panel's Escape key was handled twice; one page-level handler kept.
  - `form16-local` e2e counted the stub's calls before the stub had run; it now waits for the count.
- Under the production CSP (built `server.cjs`, no credentials, identical CSP to `vercel.json`): the digital-PDF test passes, so the pdf.js worker loads with `worker-src 'self'`. 4 specs × 3 runs green.
- Flaky e2e found and fixed at the root: the Capital Gains test timed out in 3 of 12 full runs (alone: 5/5). Playwright's log showed the expanded sidebar covering the Zerodha button. Cause in `Sidebar.tsx`: on mouse leave, the close was only scheduled if the handler already saw the sidebar as open; if the 200 ms open timer had fired but React had not re-rendered, no close was scheduled and the sidebar stayed open over the page. A user moving quickly off the sidebar could hit this too. Now the close is always scheduled. After the fix: 9 of 9 full runs green. There is no deterministic test for this timing race.
- Results: `--rules` scores 53/53 fields on the 3 synthetic TRACES-style PDFs, offline. The synthetic layout and the rules come from the same memory of the official format, so this proves the pieces fit, not that real certificates parse.
- Bundle: pdf.js loads only on upload (556.9 kB chunk + 1.33 MB worker); main bundle 201 kB.
- Mutation checks (PAN accepts any holder type; first amount on a row instead of last; 0.00 kept as 0; digital PDF never read locally; photo sent without consent): each makes a test fail.
- Wording: 18 sentences now over-state what is sent to Google. Draft in `PRIVACY_COPY_DRAFT.md` (wave 14 table); not applied.
- Not done: real TRACES certificates; a scanned PDF that has a text layer from OCR; password-protected PDFs (some employers send Form 16 with a password, commonly PAN plus date of birth; not checked how common): these fall back to the consent panel, and Gemini cannot read an encrypted PDF either; deduction caps are not applied on the device path (the deductible column is already capped on the form).

## Sidebar hover fix (2026-12-19)
- Correction to wave 14: the sidebar change in `6b2f6c7` did not fix the Capital Gains flake (it failed again after 6/6 and 9/9 green runs). Its explanation was wrong.
- Real cause, found by logging pointer events in the failing run: opening or closing the sidebar redraws the item icon under the pointer. If the pointer leaves in that frame, Chrome sends "pointer left" to the old, detached icon, so React's `onMouseLeave` never fires and the sidebar stays open over the page. The next event is a `pointerover` outside the sidebar with no out event before it.
- Test: `e2e/sidebar-hover.spec.ts` replays that recorded event order with synthetic events (real timing could not be made to hit the one-frame window on demand: 124 timed rounds all passed). Red 3/3 before the fix, green after. Mutation (drop the "outside → close" branch) makes it fail.
- W15S, Gemini xhigh (`agy`, 121 s, first run): replaced the React enter/leave handlers with a `document` `pointerover` listener that checks whether the pointer is inside the aside, plus `pointerout` with no `relatedTarget` for leaving the window; timer refs are now nulled on cleanup. Allow-list: `Sidebar.tsx` only; stayed inside it. Claude: card, test, review, integration (`git apply`, `cmp` identical).
- Claude did the investigation and test directly: they depended on live debugging in this session.
- Checks: tsc OK; 372 unit tests; build; class check. Full e2e suite 80 times after the fix: Capital Gains 0 failures; 78 runs fully green; 2 runs failed in `form16-local.spec.ts` "unrecognised PDF falls back to consent" (timed out waiting for `#vault-file-input`, so the Vault page had not opened). It passes 24/24 alone and 50 later full runs were green; its traces were overwritten before they could be read, so its cause is not known. Open.
- The Gemini agent was checked again on 2026-12-19: READY in 17 s.

## ProductVideoPlayer wording (2026-12-19)
- Approved by the user: the landing demo line "Read by Google Gemini, then discarded" now reads "PDFs are read on your device; photos and scans go to Gemini only if you agree", matching the approved wave 14 wording. `ProductVideoPlayer.tsx`: no other "Read by Google Gemini" text left in `src/`.
- W15C, Gemini xhigh: did not start. agy returned 429 RESOURCE_EXHAUSTED ("Individual quota reached", resets in about 4 h 49 min); no edits made. Claude made the one-string edit directly: a Claude subagent for one string was not worth it. tsc and build pass.
