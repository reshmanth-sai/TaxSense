# Draft migrations applied to the Neon test branch

The branch is `hardening-test` (`br-crimson-shadow-bie9ckml`, endpoint `ep-holy-night-biiolezu`). **Production (`br-rough-resonance-bifecb2f`) has none of these drafts.**

**Since 2026-12-22 the drafts are real migrations**, `db/migrations/003` to `008` (002 was already taken by `002_workspace_version.sql`). New changes go in `db/migrations/` and run with `npm run db:migrate`, not through this folder. The drafts stay only as the record of what was applied when.

| Draft | Migration | sha256 of the migration |
|---|---|---|
| 002_least_privilege | `003_least_privilege.sql` | `cd1541b770d9a23570b459a6b44a9901c34b4e46297a2a958c69f9d5022610ca` |
| 003_rls | `004_rls.sql` | `3bbd7e2c9a1bd2ad16cbfaec1bf771c489da5a7acc22d33423dcb81c0560144f` |
| 004_login_function | `005_login_function.sql` | `d49321a680521531462fa6f6c3506e32a38e2a0962f8dcfbf166f4c29dddc5cc` |
| 005_workspace_version_grant | `006_workspace_version_grant.sql` | `862256721d6208c94574360bba99688a7395c5a83bed0235de9f728a240715c7` |
| 006_account_deletion | `007_account_deletion.sql` | `8636c5eb1e85dfe830493b734620ce93c57944dcb96d061fe7b80c6111d0d869` |
| 007_idle_sessions | `008_idle_sessions.sql` | `cf14e2125acc8a39f6041bc374ff3be3aa5ddf1126af5b26a1dca87a54166b42` |

Only comments differ from the drafts. Applied to `hardening-test` on 2026-12-22 with `npm run db:migrate`, after the endpoint and branch marker checks. `tests/integration/migrations.test.ts` runs them from a production-like start (001 only, with data) and compares the result with this branch.

`009_cleanup_index.sql` had no draft. Applied to `hardening-test` on 2026-12-23 with `runMigrations`, after the endpoint and branch marker checks; sha256 `f0683986e468caf8a8cbec5746959c261390969efe6e7f5040f696bd6c88e816`.

Rules for the drafts:
- **Forward-only.** A file listed here is never edited again; any further change is a new numbered draft.
- `apply-forward-to-test-branch.mts` refuses to apply any file that is already listed.

| File | Revision | Applied | sha256 of the file | How |
|---|---|---|---|---|
| 002_least_privilege.sql.draft | 2 | 2026-12-14 | `be82c8ce1e023affc069f865972e188284d7c51a7b97cc7e0be8b56a22613b53` | `apply-to-test-branch.mts`, 002 and 003 in one transaction (39 statements) |
| 003_rls.sql.draft | 2 | 2026-12-14 | `6980072185f7cbe23dd2a49a782e799e350aa1f9a3d08d8826d221dc6a8adb56` | same transaction |
| 004_login_function.sql.draft | 3 | 2026-12-15 | `1668463422f94e4897da58afd920710410c15815c467fb7b03a87dee983012ee` | `apply-forward-to-test-branch.mts` (forward migration, 8 statements, one transaction) |
| `db/migrations/002_workspace_version.sql` (real migration, not a draft) | 1 | 2026-12-17 | `89283ff7a9ffc0f7ee568bad482768071559179858846ee8c4c2077e38b1fa46` | one transaction: `SET LOCAL ROLE taxsense_owner` (needed only here, where the drafts made `taxsense_owner` the table owner), the `ALTER TABLE`, `RESET ROLE`, plus a `schema_migrations` row. Endpoint and branch marker checked first |
| 005_workspace_version_grant.sql.draft | 1 | 2026-12-18 | `400596a2092f14d35e3137fcac282f5f1f3724f90093e68e6efa79bc6cadfeca` | `apply-forward-to-test-branch.mts` (3 statements, one transaction). Endpoint and branch marker checked first. T11 failed with 42501 before it and passed after |
| 006_account_deletion.sql.draft | 1 | 2026-12-22 | `72302883a4ea3e57c77e60956a88eb799e1c9932f59743cf4325dce14e6494c4` | `apply-forward-to-test-branch.mts` (10 statements, one transaction). Endpoint and branch marker checked first. T16 failed before it |
| 007_idle_sessions.sql.draft | 1 | 2026-12-22 | `dee93e006dc63803e5eb1fe36f996ac3a72124cf82265ad46ce9abe463a78da3` | `apply-forward-to-test-branch.mts` (3 statements, one transaction). Endpoint and branch marker checked first. T17 failed before it |

Evidence that the branch matches these files, checked 2026-12-15 before 004 was applied:
- all three function bodies on the branch match the 003 file;
- both policies are present;
- all three non-blank constraints are present;
- all three tables are owned by `taxsense_owner`.
