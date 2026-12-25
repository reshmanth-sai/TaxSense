# Phase 1.5 approval package

Prepared 2026-12-15 in `/Users/sai/TaxSense-hardening`, branch `feat/prod-hardening`, HEAD `9e4f440`.

**Nothing is committed or pushed.** Production is untouched. Phase 2 has not started.

## 1. Capital Gains merge: exact files and diff

The merge used three versions:
- **Base:** `9e4f440`.
- **Ours:** the hardening tree before the merge.
- **Theirs:** the original workspace, read-only.

| File | How it was brought in | Verified |
|---|---|---|
| `src/App.tsx` | Three-way `git merge-file` (both sides changed); 0 conflicts | Re-running the merge from the saved copies reproduces the working tree byte-for-byte; base = HEAD; theirs = the original's current file |
| `src/store/useTaxStore.ts` | Same | Same |
| `src/components/ExtractionConfirm.tsx` | Copied (hardening copy was still identical to the base) | Identical to the original |
| `src/config.ts` | Same | Same |
| `src/services/ExportService.ts` | Same | Same |
| `src/types.ts` | Same | Same |
| `src/utils/taxCalculator.ts` | Same | Same |
| `src/components/CapitalGainsUpload.tsx` | New file, copied | n/a |
| `src/services/ExportService.test.ts` | New file, copied | 6 tests pass |
| `src/utils/capitalGains/fifoEngine.ts` and `.test.ts` | New files, copied | 26 tests pass |
| `src/utils/capitalGains/statementParser.ts` and `.test.ts` | New files, copied | 25 tests pass |
| `tests/fixtures/capital-gains/sample_zerodha_tax_pnl.csv` and `sample_zerodha_tax_pnl_clean.csv` | Moved here from the project root | Synthetic: public NSE/BSE tickers, round prices, no names, PANs, emails, account or client IDs. Not referenced by code. Byte-identical to the original's copies. |

Commit B's diff against commit A for the 7 merged or copied tracked files is included in the commit B totals (section 8). The full diff can be viewed with `git diff 9e4f440 -- <file>` in the hardening folder.

## 2. The original workspace `/Users/sai/TAXSENSE`

- **Application content unchanged.** Its fingerprint (`git status`, `git diff` and the hashes of untracked files, excluding `.ijfw/`) is `4047c5df…` both when it was recorded on 2026-12-14 and now.
- **Refs unchanged.** The current branch is `main`. `main` and `feat/prod-hardening` both point at `9e4f440`.
- **Plugin writes, not mine.** The IJFW plugin's hooks have written to it because this session started in that folder:
  - one journal line (`.ijfw/memory/project-journal.md`, `session-end: #12`);
  - their own hidden bookkeeping files under `.ijfw/` (git-ignored);
  - a rewrite of `AGENTS.md` at 2026-12-14 23:41 with **identical content**. Only the modification time changed; the fingerprint above proves the content is the same.

  None of these was reverted, because reverting would itself be a write. Starting future sessions from `/Users/sai/TaxSense-hardening` stops this; it is saved as a standing instruction.

## 3. Tests: latest results (2026-12-15)

| Suite | Files | Result |
|---|---|---|
| TypeScript `tsc --noEmit` | whole repo | 0 errors |
| Unit (`npx vitest run`, hermetic) | 9 files | **150/150 pass** |
| Integration (`vitest.integration.config.ts`, Neon `hardening-test` and Upstash `tstest:` namespace) | 2 files | **70/70 pass** |
| Build (`npm run build`) | n/a | pass |
| Class check (`npm run check:classes`) | n/a | pass |
| Dependency audit (`npm audit --omit=dev`) | n/a | **10 known vulnerabilities (1 critical, 7 high, 2 moderate). Recorded as Phase 2 work (K2); not upgraded here.** |

**Unit tests by file:**

| File | Tests |
|---|---|
| `taxCalculator.test.ts` | 48 |
| `fifoEngine.test.ts` | 26 |
| `statementParser.test.ts` | 25 |
| `apiSecurity.test.ts` | 16 |
| `authSessionSecurity.test.ts` | 14 |
| `fileValidation.test.ts` | 7 |
| `ExportService.test.ts` | 6 |
| `storagePrivacy.test.ts` | 6 |
| `cloudWorkspaceSync.test.ts` | 2 |

**Integration tests by file:**
- `harness.test.ts`: 8 tests. Database guards, the Redis namespace, and cleanup leaving 0 keys.
- `rls.test.ts`: 62 tests. T0–T10 and T12–T14 as before, plus the new **T15** (21 login option B proofs). The two tests of the removed upsert function were dropped.

The integration count went from 51 to 70 because of revision 3.

**Commit A checked on its own.** Its tree was exported to a scratch folder with no `.env`. There: tsc 0 errors, unit tests **93/93** (equal to the Phase 0 baseline), build pass, class check pass.

**Test fix made in this pass.** T10c force-closes the app role's database connections. The next test could land on a connection that was still closing; this happened once in 4 runs, in T12. T10c now waits until those connections are gone.

## 4. Neon status (read-only queries, 2026-12-15)

| | Production `br-rough-resonance-bifecb2f` | Test `hardening-test` `br-crimson-shadow-bie9ckml` |
|---|---|---|
| Migrations | 001 only | 001, then drafts 002 + 003 (revision 2), then 004 (revision 3) |
| Table owner | `neondb_owner` | `taxsense_owner` |
| RLS | off on all 3 tables | on for all 3 tables; 2 policies |
| TaxSense roles | none | `taxsense_owner`, `taxsense_app` |
| TaxSense functions | none | `taxsense_current_user_id`, `taxsense_find_and_touch_session`, `taxsense_login` |
| Branch marker | absent | `hardening-test` |
| Rows (users / sessions / workspaces) | 0 / 0 / 0 | 0 / 0 / 0 (test data cleaned up) |

The applied history is in `db/proposed/TEST_BRANCH_HISTORY.md` with each file's sha256. The 002 and 003 files are byte-identical to what was applied on 2026-12-14; the branch's function bodies were checked against the 003 file before 004 was applied.

## 5. Login option B: SQL, evidence and application changes

### Approach chosen

**A forward migration on the existing test branch, with no new branch.** Reasons:
- the 002 and 003 files and their applied history stay untouched;
- it tests the real upgrade path from 002 + 003;
- it creates no new infrastructure.

A **fresh branch from production** (001 → 002 + 003 + 004 in one transaction) is still the right *release rehearsal*. It is planned for Phase 5 and needs your approval, because creating it is an infrastructure change.

Both apply scripts are now forward-only and refuse anything already recorded:
- `apply-forward-to-test-branch.mts` applies new drafts;
- `apply-to-test-branch.mts` (002 + 003) now refuses to run at all.

### SQL

File: `db/proposed/004_login_function.sql.draft`, sha256 `16684634…12ee`.

- `public.taxsense_login(google_sub, email, display_name, avatar_url, token_hash, user_agent_hash)`:
  - SECURITY DEFINER, owned by `taxsense_owner`, `search_path = pg_catalog, pg_temp`, static SQL;
  - **upserts the user and creates the session in one call**; if any part fails, nothing is written;
  - **the database sets the expiry**: exactly 168 hours, unaffected by the caller's time zone or the app's clock;
  - rejects bad input with error code 22023:
    - Google account ID: 1–255 characters, no whitespace or control characters;
    - email: one `@`, no whitespace, at most 320 characters;
    - display name: at most 256 characters, no control characters;
    - avatar URL: `https://` only, at most 2048 characters;
    - token hash: exactly 64 lowercase hex characters;
    - user-agent hash: 32 lowercase hex characters, or null.
- `REVOKE INSERT ON public.user_sessions FROM taxsense_app`: the app can no longer create sessions directly.
- `DROP FUNCTION public.taxsense_upsert_google_user`: superseded.

### Independent review R3 (Gemini xhigh, 2026-12-15)

The SQL was given inline in the prompt. Verdicts: the plpgsql is correct, the revoke behaves as intended, the drop is safe, and option B does narrow the risk.

| Finding | Severity | Outcome |
|---|---|---|
| F-01 | P2 | Fixed: `'7 days'` follows the caller's time zone across DST. The expiry is now 168 hours, computed in the database. |
| F-03 | P3 | Fixed: Google account IDs or emails with spaces or control characters were accepted. Shape checks added. |
| F-04 | P3 | Fixed: an expiry supplied by the app created clock-skew failures. The app no longer supplies it. |
| F-05 | P3 | Partly adopted: the migration's `search_path` is now pinned. Qualifying operators was **not needed**: PostgreSQL never searches `pg_temp` for functions or operators, and 002 already revokes TEMP. |
| F-02 | P2 | Documented residual risk: anyone who knows a person's Google account ID can still create a session for them. |
| F-06 | P3 | Documented: 002, 003, 004 and the app must deploy together (no rolling upgrade across them). |

All fixes were made **before** 004 was first applied, so no applied history was rewritten.

### Test evidence on `hardening-test`

- **Before applying 004:** 19 tests failed, exactly the revision 3 assertions. That proves the tests detect the change. This run used the first draft of T15; after the R3 review the T15 cases were revised (6-argument function, expiry and input-shape tests) before 004 was first applied.
- **After applying 004:** **70/70 pass.** T15 proves:
  - user and session are created in one call, and the session can be found;
  - the expiry is exactly 168 hours under the UTC, America/New_York, Australia/Lord_Howe and Asia/Kolkata time zones;
  - a second login reuses the same user, updates the profile and adds a session;
  - each of the 14 bad inputs is rejected, and none leaves a user row behind;
  - a duplicate token hash fails as a whole, with no user created;
  - the function ignores any user context the caller set;
  - the old upsert function no longer exists.

  T3 proves the app cannot insert a session row for any user, itself included. T13 proves there is no INSERT privilege on `user_sessions`, at table or column level.

### What option B does and does not give

- **It does:** remove the path where a misused app connection creates a session for any user it knows the internal ID of.
- **It does not** stop someone who knows a person's Google account ID.
- **Cookie signing:** a session row alone is useless without `SESSION_SECRET`, because cookies are signed by the server.
- **Primary control:** RLS remains defence in depth against application bugs.

### Application changes (Phase 5, ship atomically with 002 + 003 + 004)

| File | Change |
|---|---|
| `services/db/neonClient.ts` | Connect with a new `APP_DATABASE_URL` (the `taxsense_app` login). Refuse to start in production if it is missing. On first use, run a **role check** and refuse to run if the role has BYPASSRLS or superuser. Map SQLSTATE 22023 to `InvalidLoginInputError` (400) and 42501 to a logged `DatabasePermissionError` (a bug, not an outage). `transaction` becomes required. |
| `services/db/authRepository.ts` | New private `withUserContext(userId, statements)`: it validates the UUID, then runs `set_config('app.user_id', $1, true)` and the statements as one `transaction()`, with **no fallback** to plain `query()`. New `login()` calls `taxsense_login`; `upsertUserByGoogleSub` and `createUserSession` are deleted. `findActiveUserSession` calls `taxsense_find_and_touch_session` in one round trip, so the separate throttled UPDATE and the injectable `now` parameter go. `revokeSessionById`, `getUserWorkspace`, `upsertUserWorkspace` and `deleteUserWorkspace` go through `withUserContext`. All SQL is schema-qualified (`public.`). |
| `api/auth/google.ts` | One `authRepo.login(...)` call. The cookie lifetime comes from the returned `expires_at`. `InvalidLoginInputError` maps to 400. |
| `services/security/session.ts` | Logout checks the revoke result. If it is false, clear the cookies but return an error, and the client tells the user (S-05). |
| `.env.example` | Add `APP_DATABASE_URL`. |
| Tests | Unit tests use a mock executor that asserts the `set_config` statement comes first. New **T11** integration test runs the real `AuthRepository` against `hardening-test` as `taxsense_app`: login, find, workspace create/read/update/delete, logout really revokes, cross-user isolation through the repository. A static test fails if `authRepository.ts` touches the user tables outside `withUserContext` or the definer functions. |

**Release sequence.** Every step needs your approval.
1. Fresh-branch rehearsal from production, plus the full test suite.
2. Production snapshot.
3. Apply 002 + 003 + 004 and deploy the app together, in a short maintenance window.
4. Smoke tests.
5. Rotate the `neondb_owner` password.
6. Remove the owner URL from the runtime environment.

A rollback script is part of Phase 5.

## 6. F-05: keeping guest work at sign-in

The full specification is in `docs/engineering/specs/F-05-guest-data-preservation.md`.

- **Root cause found.** Sign-in deletes the guest's saved copy (`taxsense_session_cache`) **before** the account's workspace is even fetched. Loading the empty account then overwrites what was on screen, and autosave stores the empty defaults.
- **Behaviour:**

  | Guest work | Account | Result |
  |---|---|---|
  | none | any | Load the account |
  | some | empty | Save the guest work to the account |
  | some | has data | Ask the user; never merge or overwrite silently |

- **The guest copy is deleted only after the server confirms the save.** On any failure (400, 401, 429, 5xx, network) it is kept, autosave stays paused, and a Retry button is shown. The only other deletion path is the user explicitly choosing "keep my saved account data" and confirming it.
- **Tests:** 9 unit, 12 sync/store, 1 integration and 3 end-to-end cases are specified.
- **Dependency:** F-05 must ship together with or after the K11 fix. Otherwise a guest who uploaded a broker statement can never save to their account, although their work stays safe.

## 7. Remaining Phase 1 risks

1. **Commit B ships a known P1 regression (K11).** After a broker statement upload, cloud autosave is rejected (400). This came from merging two lines of work and is fixed in Phase 2. Guest mode is not affected.
2. **Known code defects in commit A:**
   - the rate-limit fail-open on Redis stalls (K1, P0);
   - the 15 MB body limit (K6);
   - the other audit findings.

   Commit A records the existing work as-is; the fixes are Phase 2 onward.
3. **10 known dependency vulnerabilities** (K2), in Phase 2.
4. **The RLS drafts are not deployable on their own.** Applying them without the section 5 application changes breaks sign-in and logout (release gate R2-07).
5. **Integration tests need live credentials** (`.env.test`) and a Neon test branch. There is no CI yet, so only Claude runs them locally.
6. **T10c describes Neon platform behaviour** (session-state leaks over HTTP). It records the behaviour rather than asserting a fixed number.
7. **Non-secret identifiers in committed files.** Neon endpoint IDs (test and production) and the branch name appear in the guard tests and docs. They are not credentials, but they name your database hosts. If the repository is or becomes public, consider reading them from the environment instead.
8. **The test password stays local.** The test app-role password exists only in the ignored `.env.test`, and the role exists only on `hardening-test`.
9. **Plugin writes to the original workspace** continue while a session starts there (section 2). Start sessions from `/Users/sai/TaxSense-hardening`.
10. **Tax rules still need primary sources** (10 open questions in the audit). Phase 3 does not guess them.
11. **Gemini limits:** it cannot run commands and could not read files under `db/` here, so Claude runs every completion check.

## 8. Proposed commits (prepared, not made)

**Exclusion checks:**
- **Ignored:** `.env`, `.env.test` (`.gitignore` rule `.env*`), `node_modules/`, `dist/`.
- **Not present:** no IJFW files are in the hardening tree.
- **Secret scan of all 73 proposed files:**
  - no API keys, private keys, JWTs, Upstash hosts or tokens, or `npg_` passwords;
  - no value from `.env` or `.env.test` other than the non-secret endpoint IDs and branch name;
  - the only connection strings are placeholders or mocks.

### Commit A: earlier authentication, session, database and security hardening

38 files, +5,733/−535. Tree `4305a1be`.

| Kind | Files |
|---|---|
| New: API | `api/auth/google.ts`, `api/auth/logout.ts`, `api/auth/nonce.ts`, `api/session.ts`, `api/session/guest.ts`, `api/workspace.ts` |
| New: database | `db/migrate.ts`, `db/migrations/001_initial_auth_and_workspaces.sql`, `services/db/authRepository.ts`, `services/db/neonClient.ts` |
| New: security | `services/security/googleOidc.ts`, `services/security/http.ts`, `services/security/origin.ts`, `services/security/session.ts` |
| New: client | `src/services/CloudWorkspaceSync.ts`, `src/services/SessionService.ts`, `src/services/apiClient.ts` |
| New: tests | `src/services/authSessionSecurity.test.ts`, `src/services/cloudWorkspaceSync.test.ts` |
| Modified: API, server and config | `.env.example`, `api/chat.ts`, `api/extract-pdf.ts`, `api/extract.ts`, `api/health.ts`, `package.json`, `package-lock.json`, `server.ts`, `services/rateLimit.ts`, `vercel.json` |
| Modified: frontend | `src/App.tsx` (hardening side as it was **before** the merge), `src/store/useTaxStore.ts` (same), `src/components/DocumentVault.tsx`, `src/components/WorkspaceSelection.tsx`, `src/hooks/useSessionTimeout.ts`, `src/services/GoogleAuthService.ts`, `src/services/ai/StreamingService.ts` |
| Modified: tests | `src/services/apiSecurity.test.ts`, `src/store/storagePrivacy.test.ts` |

Proposed message:

```
feat(security): server-verified sessions, cloud workspaces and API hardening

Work that predates the Phase 1 audit, committed as found so it can be reviewed
and reverted on its own.

- Google sign-in verified server-side with a single-use nonce; opaque session
  tokens stored as SHA-256 in Neon; HMAC-signed guest sessions
- CSRF tokens bound to the session, exact-match origin allow-list, one
  security gate for every API route
- user-scoped cloud workspaces (migration 001, AuthRepository, autosave sync)
- Upstash rate limits for nonce, guest, auth and AI routes

Known issues, tracked in docs/engineering/PRODUCTION_READINESS_AUDIT.md:
rate limits fail open on a Redis stall (K1), 15 MB body limit (K6),
10 dependency vulnerabilities (K2).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

### Commit B: Phase 1 Capital Gains integration, test infrastructure, migration drafts and documentation

Applied on top of A. The tree equals the working tree exactly.

| Kind | Files |
|---|---|
| Capital Gains (merged or copied) | `src/App.tsx`, `src/store/useTaxStore.ts`, `src/components/ExtractionConfirm.tsx`, `src/config.ts`, `src/services/ExportService.ts`, `src/types.ts`, `src/utils/taxCalculator.ts` |
| Capital Gains (new) | `src/components/CapitalGainsUpload.tsx`, `src/services/ExportService.test.ts`, `src/utils/capitalGains/fifoEngine.ts`, `fifoEngine.test.ts`, `statementParser.ts`, `statementParser.test.ts`, `tests/fixtures/capital-gains/sample_zerodha_tax_pnl.csv`, `sample_zerodha_tax_pnl_clean.csv` |
| Test infrastructure | `vitest.config.ts`, `vitest.integration.config.ts`, `tests/setup/hermetic-env.ts`, `tests/integration/setup.ts`, `guards.ts`, `harness.test.ts`, `rls.test.ts` |
| Migration drafts | `db/proposed/002_least_privilege.sql.draft`, `003_rls.sql.draft`, `004_login_function.sql.draft`, `TEST_BRANCH_HISTORY.md`, `apply-to-test-branch.mts`, `apply-forward-to-test-branch.mts`, `set-test-app-login.mts` |
| Documentation | `docs/engineering/PRODUCTION_READINESS_AUDIT.md`, `SECURITY_REVIEW.md`, `ENGINEERING_ROADMAP.md`, `QA_STRATEGY.md`, `PRODUCTION_READINESS_CHECKLIST.md`, `ENGINEERING_CHANGELOG.md`, `agent-registry.md`, `PHASE_1_5_APPROVAL.md`, `specs/F-05-guest-data-preservation.md` |

Proposed message:

```
feat(capital-gains): integrate Capital Gains; add test isolation, RLS drafts and engineering docs

Phase 1 of the production-hardening initiative. No production changes.

- Capital Gains feature merged from the original workspace (three-way merge
  on 9e4f440; both sides' changes kept); synthetic broker CSVs moved to
  tests/fixtures/capital-gains/
- hermetic unit tests (credentials blanked before imports)
- integration harness guarded to the Neon hardening-test branch and a
  tstest: Upstash namespace; 70 proofs for the least-privilege and RLS drafts
- migration drafts 002, 003 (rev 2) and 004 (rev 3, login option B), applied
  only to hardening-test and recorded in TEST_BRANCH_HISTORY.md; not
  deployable without the repository changes (release gate R2-07)
- audit, security review, roadmap, QA strategy, checklist, changelog,
  agent registry and the F-05 guest-data specification

Known regression: cloud autosave rejects capitalGainsSummary (K11, Phase 2).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

### How the commits will be made (after approval)

1. `git read-tree 4305a1be…` into the real index; the working tree is untouched. Check that the staged files equal the A list, then `git commit`. Check that `HEAD^{tree}` equals A's tree.
2. Stage the B list. Check that `git write-tree` equals B's tree, then `git commit`. Check that `HEAD^{tree}` equals B's tree and that `git status` is clean.
3. Re-run tsc, unit tests, build and class check on the final commit.
4. **No push.** `main` is untouched.

Only the shared `.git` objects and the `feat/prod-hardening` ref change.

**Note:** this document and `rls.test.ts` are part of commit B. If anything in B changes before approval, B's tree ID is rebuilt and shown again.
