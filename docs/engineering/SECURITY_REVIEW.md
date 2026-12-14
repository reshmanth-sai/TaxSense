# TaxSense security review

Phase 1, 2026-12-14. Sources:
- A3 threat model (Claude `ijfw-security-auditor`), spot-checked by Claude;
- recon by Claude;
- RLS reviews R1 (Claude `ijfw:architect`) and R2 (Gemini xhigh);
- 51 integration proofs on the Neon dev branch `hardening-test`.

Nothing here is fixed yet.

## 1. Assets and trust boundaries

| Asset | Where it lives |
|---|---|
| Form 16 contents: PAN, name, employer, salary, deductions | Browser store; `tax_workspaces.workspace_data` (JSONB, plaintext); sent to Gemini |
| Broker statements (capital gains) | Parsed in the browser; summary stored in the workspace |
| Session tokens | Cookie; only the SHA-256 is stored in `user_sessions` |
| Google identity (`sub`, email) | `users` |
| Gemini, Neon, Upstash and session-signing credentials | Server environment only |

The boundaries are:
- browser to API (origin, CSRF, session);
- API to Neon (one database role today);
- API to Upstash;
- API to Gemini (third-party processing of PII).

## 2. Controls found sound (A3, verified)

- Google ID-token verification against Google's keys, checking audience and issuer, with a single-use server nonce redeemed atomically.
- A fresh random session token on every login (no fixation). Only the token's SHA-256 is stored, and sessions can be revoked.
- HMAC-signed cookies compared in constant time. CSRF tokens are bound to the session and checked on every mutating method. The origin allow-list uses exact match.
- Workspace ownership comes only from the verified session. Every query is scoped by `user_id` and parameterised.
- Uploads are checked by magic bytes and size. Error responses are generic.

## 3. Findings

| ID | Sev | Finding | Fix (phase) |
|---|---|---|---|
| K1 | P0 | Rate limits fail open after a 5 s Redis stall (the Upstash SDK resolves `success: true, reason: "timeout"`) | Our own timeout; treat a timeout as unavailable and fail closed with 503 (Phase 2) |
| K2 | P0 | Critical and high CVEs in `proxy-addr`, `body-parser`, `compression`, `ws`, `vite`, `react-router`, `dompurify` | Upgrade, then the full suite (Phase 2) |
| K4, S-09, S-10 | P1 | Raw Form 16 text goes in the system prompt. A `</document_content>` sequence breaks out of its delimiter. PAN and name are sent on every chat turn. | Move the document into the user turn, escape delimiters, redact PAN, send only the fields needed (Phase 4) |
| K6 | P1 | 15 MB JSON body limit on every route | Per-route limits (Phase 2) |
| B-08 | P1 | Security gate reads the database before the rate limit; 429s burn the AI quota; partial-revocation paths | Rate limit first, then the database (Phase 2) |
| S-01 | P2 | AI cost abuse: quotas use rotatable keys; no global ceiling; up to 9× fan-out | IPv6 /64 keys, a global daily budget, a retry cap (Phase 2/4) |
| S-02 | P2 | Unlimited workspace rows (any assessment year accepted) | Allow-list of years and a per-user row cap (Phase 2) |
| S-03 | P2 | Raw model JSON with PII logged when parsing fails | Log the shape, not the values (Phase 2) |
| K10 | P2 | Runtime uses `neondb_owner`: DDL rights, **BYPASSRLS**, no RLS | Migrations 002/003 plus repository changes (Phase 5, see §4) |
| T10c | P2 | Neon HTTP leaks session-level settings between requests | Session-level settings are banned by a static test; TEMP is revoked |
| S-04 | P3 | Sanitizer's `in` check walks the prototype chain | Use `Object.hasOwn` |
| S-05 | P3 | Idle timeout is client-only; a failed logout is silent | Server-side idle expiry; check the logout result |
| S-06–S-08 | P3 | Auth limiter (shared or carrier-grade NAT IPs), `trust proxy` when self-hosted, OIDC claim pinning | Phase 2 hardening |
| S-11 | P3 | No account deletion, no session cleanup, PAN stored in plaintext, no retention policy | Decision gate (encryption and retention) |
| S-12 | P3 | No `__Host-` cookies, no key-rotation ID, unbounded request-id header, health endpoint discloses configuration, `unsafe-inline` styles | Phase 2/7 |

## 4. Database least privilege and RLS (drafts 002/003, revision 2)

Files:
- `db/proposed/002_least_privilege.sql.draft`
- `db/proposed/003_rls.sql.draft`

They are **applied only to the dev branch `hardening-test`. Not applied to production, and not to be applied without your approval.**

### What the drafts do

- **002.**
  - Creates the non-login owner `taxsense_owner` and the runtime role `taxsense_app` (`NOINHERIT`, `NOBYPASSRLS`, no memberships).
  - Moves table ownership to `taxsense_owner`. `neondb_owner` can `SET ROLE` to it but does not inherit its rights.
  - Adds non-blank CHECK constraints on `google_sub`, `email` and `token_hash`.
  - Revokes `CREATE` on schema `public` and `TEMPORARY` on the database from `PUBLIC`, and pins the app role's `search_path`.
  - Grants `taxsense_app` only the columns it needs. It cannot read `user_sessions.token_hash`, has no direct grant on `users`, and has `UPDATE` only on `revoked_at`/`last_seen_at` and `workspace_data`/`updated_at`.
- **003.**
  - Enables RLS on all three tables.
  - `users` has no policy, so the app role is default-deny.
  - `user_sessions` and `tax_workspaces` have one policy each: `user_id = (SELECT taxsense_current_user_id())` for both USING and WITH CHECK.
  - `taxsense_current_user_id()` returns NULL, so no rows match, when the context is missing, empty or not a valid UUID. It never throws.
  - Two `SECURITY DEFINER` functions handle the pre-authentication paths, where no user is known yet:
    - `taxsense_find_and_touch_session(token_hash)`
    - `taxsense_upsert_google_user(sub, email, name, avatar)`

    Both are owned by `taxsense_owner`, use `search_path = pg_catalog, pg_temp` and schema-qualified names, and have execute revoked from `PUBLIC` and granted only to `taxsense_app`.

### Threat model: what RLS here does and does not give

`app.user_id` is a custom setting that **any `taxsense_app` session can set to any value**. Therefore:

- **It does not protect against:**
  - a compromised server;
  - a leaked `taxsense_app` password;
  - SQL injection that can call `set_config`;
  - a caller of `taxsense_upsert_google_user` who knows a victim's Google `sub`.

  Each of these gets full access.
- **It does protect against:**
  - application bugs, such as a missing or wrong `WHERE user_id`, the wrong user ID passed to a query, or a new endpoint that forgets ownership checks;
  - the app role changing schema, reading session token hashes, or writing to `users` directly;
  - a missing context, which fails closed with 0 rows.
- **The primary control remains** the server-derived `session.userId` plus parameterised queries.

**Wording rule:** call it "defence in depth against application bugs", **never** "database-enforced tenant isolation".

Stronger options, deferred as decisions:
- **C:** an HMAC-signed context verified in SQL, with the key in a table the app role cannot read.
- **D:** Neon JWT / `pg_session_jwt`.

Both add real cost on the Neon HTTP driver.

### Proofs on `hardening-test` (all pass; `tests/integration/rls.test.ts`)

| Proof | Result |
|---|---|
| T0 | `taxsense_app` has no dangerous attributes and no memberships. Only `neondb_owner` is a member of `taxsense_owner` (SET, never INHERIT). Tables are owner-owned with RLS enabled. Definer functions have a pinned `search_path` and no PUBLIC execute. |
| T1, T4 | No context, or an empty or malformed one: reads return 0 rows, writes violate the policy, and nothing throws |
| T2, T5 | Context is transaction-scoped and never reaches the next HTTP request |
| T3 | Cannot move, update, delete or insert another user's rows; the user's own work still succeeds |
| T6 | The definer functions return only live sessions, ignore the caller's context, upsert idempotently and reject blank identifiers. The app has no direct access to `users` or to token hashes. |
| T7 | No privilege escalation (DDL, TEMP, TRUNCATE, role changes all denied) |
| T8 | A temporary shadow table does not hijack the definer functions |
| T9 | The app role cannot plant a role-level default for `app.user_id` |
| T10 | 100 concurrent context transactions each see only their own user. **Session-level `set_config(…, false)` does leak** over Neon HTTP (13/200 and 4/200 later requests); this is kept as a characterisation test and banned in app code by a static test. |
| T12 | Deleting a user cascades only to that user's rows; the app cannot delete users |
| T13 | Privileges match the design exactly (read via `aclexplode`) |
| T14 | The owner role sees every row (RLS is not forced), which is reachable only by an administrator |

Spoofing `app.user_id` from the app role is not a test: it works by design, which is the limit stated above.

### Release gate (R2-07, both reviewers)

**002/003 must ship in the same release as the application changes, never alone.** Applied by itself, every query in `services/db/authRepository.ts` breaks, and four of them fail silently:
- session lookup returns null, so nobody can sign in;
- logout reports success without revoking the session;
- the workspace read looks empty;
- the workspace delete is a no-op.

Required changes:
1. A new `APP_DATABASE_URL` for the `taxsense_app` login. Remove the owner URL from the runtime environment, and rotate the `neondb_owner` password afterwards.
2. A `withUserContext(userId, statements)` helper that validates the UUID and sends `set_config('app.user_id', $1, true)` first in one `transaction()`. There is no fallback to plain `query()`.
3. Session lookup and Google upsert go through the definer functions.
4. Logout checks the revoke result.
5. A startup check that refuses to run if the runtime role has BYPASSRLS.

Roles must **never** be created through the Neon console or API: that path adds `neon_superuser` membership and BYPASSRLS.

### Login flow: option B drafted as 004 (2026-12-15)

`db/proposed/004_login_function.sql.draft` implements option B. It was reviewed by Gemini (R3) and proven on the test branch (T15). See PHASE_1_5_APPROVAL.md section 5.

### Original decision note (R1)

- **A (current draft).** The app inserts into `user_sessions` under RLS.
- **B (R1 recommends).** One definer function, `taxsense_login(sub, email, …, token_hash, expires)`, upserts the user and creates the session, and the app loses `INSERT` on `user_sessions`.

  B narrows what a leaked app credential can do (it cannot mint sessions for arbitrary users without a `sub`). It does not remove the `sub`-knowledge risk.

## 5. Secrets handling in this phase

- `SESSION_SECRET` was generated with `openssl rand -base64 48` and appended to `.env` (git-ignored, mode 600). It was never printed.
- `.env.test` (mode 600) holds the dev-branch URLs. The test app-role password was generated locally and is used only on the dev branch.
- No secret values appear in any report, log or file under version control. Agents worked in a snapshot with 0 `.env` files and no credentials.
- Still needed from you: `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, `APP_URL`, `ALLOWED_ORIGINS`.
