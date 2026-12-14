# TaxSense engineering changelog

## Phase 1.5: approval package (2026-12-15)

- Two commits prepared, not made: A (earlier auth and security work), B (Phase 1). Tree IDs and file lists are in PHASE_1_5_APPROVAL.md.
- Synthetic broker CSVs checked for personal information (none) and moved to `tests/fixtures/capital-gains/`.
- **Migration revision 3** = forward draft `004_login_function.sql.draft` (login option B).
  - Reviewed by Gemini xhigh (R3); 3 findings fixed before first apply.
  - Applied to `hardening-test` only. 002 and 003 are unchanged, and their history is recorded in `TEST_BRANCH_HISTORY.md`.
  - Both apply scripts are now forward-only.
- Integration proofs: 51 → 70 (T15 added). T10c now waits for closed connections; this fixes a once-in-4-runs failure in T12.
- F-05 specification written (`docs/engineering/specs/F-05-guest-data-preservation.md`), including the root cause: sign-in deletes the guest copy before fetching the account.
- Production untouched (verified by read-only queries).
- Dependency audit unchanged: 10 known vulnerabilities, Phase 2.

| Task | Assigned to | Outcome | Recovery | Files | Tests | Review |
|---|---|---|---|---|---|---|
| R3 review of draft 004 | Gemini xhigh (SQL inline) | 6 findings | none needed | none | n/a | Claude checked each finding against PostgreSQL behaviour; F-05 operator advice judged unnecessary |
| Draft 004, T15, apply scripts | Claude directly | 70/70 | First draft revised after R3 before applying | `db/proposed/*`, `rls.test.ts` | 70/70 | Gemini R3 |
| F-05 specification | Claude directly | Written | n/a | `specs/F-05-…` | Cases specified | Pending your review |
| Commit preparation and checks | Claude directly | Trees A and B built in temporary indexes; A checked on its own (93/93) | Class-check rerun with the default build folder | none | all green except the known audit | n/a |

No Claude subagents were used in this pass: their session-end hooks write into the original workspace while this session starts there.

## Phase 1: integration, test infrastructure and audit (2026-12-14)

No application behaviour was changed, apart from bringing in the Capital Gains feature. Nothing has been committed.

### Changes in `/Users/sai/TaxSense-hardening`

**Capital Gains merge.** A three-way merge with base `9e4f440`, ours = the hardening tree, theirs = the original tree (read-only).
- `src/App.tsx` and `src/store/useTaxStore.ts` had changed on both sides. They were merged with `git merge-file` in a scratch folder: 0 conflicts, and every changed line from both sides was checked as present.
- `ExtractionConfirm.tsx`, `config.ts`, `ExportService.ts`, `types.ts` and `taxCalculator.ts` were copied from the original, because the hardening copies still equalled the base.
- New files copied in:
  - `CapitalGainsUpload.tsx`
  - `ExportService.test.ts`
  - `src/utils/capitalGains/` (engine, parser and their tests)
  - two synthetic sample CSVs
- Result: tsc 0 errors; unit tests 93 → 150, all passing.

**Secrets.**
- `SESSION_SECRET` was generated and appended to `.env` without being printed.
- `.env.test` (git-ignored, mode 600) holds the dev-branch URLs and the guard values.

**Test infrastructure.**
- `tests/setup/hermetic-env.ts` and the `setupFiles` entry in `vitest.config.ts` keep unit tests away from real services.
- `vitest.integration.config.ts` and `tests/integration/setup.ts` configure the integration run.
- `tests/integration/guards.ts` holds the database endpoint and marker guards and the Redis namespace with cleanup.
- `tests/integration/harness.test.ts` has 8 tests; `tests/integration/rls.test.ts` has 43 RLS proofs.

**Database drafts (dev branch only).**
- `db/proposed/002_least_privilege.sql.draft` and `db/proposed/003_rls.sql.draft`, both revision 2.
- `db/proposed/apply-to-test-branch.mts` and `db/proposed/set-test-app-login.mts`, both guarded so they run against the dev branch only.

**Documents.** Six documents and `agent-registry.md` in `docs/engineering/`.

### Infrastructure changes

- Neon branch `hardening-test` was created from production (0 users at the time).
- On that branch only:
  - the marker table `_taxsense_branch_identity`;
  - migrations 002 and 003, applied in one transaction (39 statements);
  - a login for `taxsense_app`.
- Production: no writes.
- Upstash: test keys only, under `tstest:<run>:`. 0 keys left after cleanup.

### Original workspace `/Users/sai/TAXSENSE`

I made no writes. One line was added by the IJFW plugin's session-end hook: `.ijfw/memory/project-journal.md` gained `session-end: #12`, because Claude subagents inherit this session's working directory. No application file changed; the app-content fingerprint was recorded. It has not been reverted, because reverting would also be a write. Running future sessions from the hardening folder avoids this.

### Verification

| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | 9 files, 150/150 |
| `npx vitest run -c vitest.integration.config.ts` | 2 files, 51/51 (dev branch and `tstest:` namespace) |
| Leftover test rows and keys | 0 and 0 |

### Transparency table

| Task | Assigned to | Outcome | Recovery | Files changed | Tests | Review |
|---|---|---|---|---|---|---|
| L0 Gemini liveness gate | Claude runs `agy` probes | Pass (READY, models, byte-exact file create/edit/readback) | The medium-model probe hit a Bash auto-deny; retried on xhigh using file tools only | Probe folder only, then deleted | n/a | Claude verified bytes with `od -c` |
| M1 Capital Gains merge | Claude directly | Done | none | 7 tracked files plus new Capital Gains files | 150/150 | Line-by-line check of both sides |
| S1 `SESSION_SECRET` | Claude directly | Done | none | `.env` | n/a | Value never displayed |
| D1 Neon dev branch and guards | Claude directly | Done | none | `.env.test`, `guards.ts` | 8/8 | Production verified to have no marker |
| A1 Frontend and journeys audit | Gemini xhigh (plan mode) | 13 findings | none | none (read-only) | n/a | Claude verified F-01, F-05, F-10; F-05 raised to P0 |
| A2 Backend and Document Vault audit | Gemini xhigh (plan mode) | 9 findings | none | none | n/a | Claude verified B-01, B-02; added B-10 |
| A3 Security threat model | Claude subagent `ijfw-security-auditor` | 12 findings, no P0 | none | none | n/a | Claude verified S-02, S-03, S-04 |
| A4 Capital Gains and export parity | Claude subagent (general-purpose) | 19 findings with repro scripts | none | none | n/a | Claude verified C-01, C-02; C-01 lowered to P1 |
| R1 RLS design review | Claude subagent `ijfw:architect` | Blockers found | Drafts revised to revision 2 | 002/003 drafts | 51/51 after fixes | Claude reproduced the schema CREATE failure on the dev branch |
| R2 RLS design review | Gemini xhigh | 7 findings, including the R2-07 release gate | Attempts 1–2 failed (headless `read_file` auto-denied under `db/`); attempt 3 put the SQL inline | none | n/a | Reconciled with R1; R2-07 adopted |
| P1 RLS proofs and fixes | Claude directly | 51/51 | Fixed 2 test bugs (PG16 creator grant; `information_schema` visibility); turned T10c into a characterisation test and a static ban | `rls.test.ts`, drafts | 51/51 | n/a |

### Skill and agent usage (honest status)

| Skill | Status |
|---|---|
| Vercel React best practices | Copied into the agent snapshot and referenced in A1's task card. Whether Gemini read it cannot be verified. Claude did not load it in Phase 1. |
| pstack `prove-it-works`, `statechart` principles | Copied into the agent snapshot for A1 and A2. Not loaded by Claude. |
| pstack `swarm`, `poteto-mode`, `interrogate`, `reflect` | Only their frontmatter was read, to confirm they exist. **Not loaded or followed** in Phase 1. The 3-agent concurrency limit came from `~/.claude/rules/pstack-models.md`. |
| mattpocock-skills, superpowers (`tdd`, `verification-before-completion`), `security-review` | **Not invoked in Phase 1.** Planned for Phases 2–5 (test-driven fixes, tax research, verification before each "done"). |
| Claude subagents | `ijfw:ijfw-security-auditor` (A3), `general-purpose` (A4), `ijfw:architect` (R1) |
| Gemini (Antigravity `agy`, `gemini-4-hydrogen-xhigh`) | A1, A2, R2 (3 attempts) |

**Limitation found:** headless `agy` auto-denies shell commands and some file reads, and `--dangerously-skip-permissions` is not used. Gemini agents therefore cannot run tests, so Claude runs every completion check.
