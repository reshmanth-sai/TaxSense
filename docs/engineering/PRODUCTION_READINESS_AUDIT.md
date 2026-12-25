# TaxSense production readiness audit

Phase 1 audit of branch `feat/prod-hardening`, 2026-12-14. Nothing in here is fixed yet. Fixes start after the Phase 1.5 checkpoint is approved.

## How this audit was produced

| Source | Who | Scope | How findings were accepted |
|---|---|---|---|
| Recon (K-ids) | Claude, directly | Whole repo, baseline checks | Read in code; K1, K11 and K12 reproduced by running code |
| A1 (F-ids) | Gemini `gemini-4-hydrogen-xhigh`, read-only | Frontend, user journeys, accessibility | Claude re-checked F-01, F-05, F-10 in code |
| A2 (B-ids) | Gemini xhigh, read-only | API, reliability, Document Vault, extraction | Claude re-checked B-01, B-02; added B-10 |
| A3 (S-ids) | Claude subagent `ijfw-security-auditor` | Security threat model | Claude re-checked S-02, S-03, S-04 |
| A4 (C-ids) | Claude subagent | Capital Gains, export parity | Claude re-checked C-01, C-02; C-01 ran with repro scripts |
| R1, R2 | Claude architect + Gemini xhigh | RLS and least-privilege design | Both reviews' claims tested on the Neon dev branch (51 passing proofs) |

Severity: **P0** critical security or data-loss risk; **P1** major correctness, security or functionality defect; **P2** reliability or maintainability; **P3** polish. Where an agent's severity was changed, the change and the reason are noted.

"Needs source" marks a tax rule an agent stated from memory. None of those is treated as fact until checked against a primary document in Phase 3.

## Baseline (before any change)

| Check | Result |
|---|---|
| TypeScript `tsc --noEmit` | 0 errors |
| Unit tests | 93/93 before the Capital Gains merge, 150/150 after |
| Integration tests | none existed; 51 now (harness 8, RLS proofs 43) |
| `npm audit --omit=dev` | 1 critical (`proxy-addr`), 7 high, 2 moderate, all fixable |
| Largest bundle chunks | ExportService (jspdf) 397 KB, CSS 282 KB, main 185 KB |
| E2E or browser tests | none |

## Architecture as found

- **Frontend:** React 19 + Vite + Zustand. `src/App.tsx` (about 1,900 lines) holds routing, most screen state and many modals. Tax numbers come from `src/utils/taxCalculator.ts` through 17 separate call sites.
- **API:** the same handlers run as Vercel functions (`api/**`) and under Express locally (`server.ts`). One security gate, `services/security/http.ts`, checks method, origin, session, role, CSRF and rate limits.
- **Identity:** Google ID token with a server nonce goes to a database-backed session cookie. Guests get a stateless HMAC cookie with a 30-minute lifetime. The A3 audit found this core sound.
- **Data:** Neon Postgres over the HTTP driver. Tables: `users`, `user_sessions`, `tax_workspaces` (one JSONB document per user per assessment year). Upstash Redis holds rate limits, nonces and guest revocation.
- **AI:** Gemini extracts Form 16 data (text and PDF) and answers chat over SSE. Tax amounts are computed by code, not by the model.
- **Capital Gains:** broker CSV, then parser, then a FIFO and Schedule 112A engine, which fill `stcg`/`ltcg`. This was merged into this branch during Phase 1 from uncommitted work in the original workspace.

## P0: fix first

| ID | Finding | Evidence | Source |
|---|---|---|---|
| K1 | Rate limits "fail closed" in name only. If Redis stalls, the Upstash SDK resolves after 5 s with `success: true, reason: "timeout"`, and `services/rateLimit.ts:200` treats that as allowed. Nonce, guest, auth and AI limits all open up. | `node_modules/@upstash/ratelimit/dist/index.js:1018`; `services/rateLimit.ts:192-205` | Recon |
| K2 | Known-vulnerable dependencies in the server stack: critical `proxy-addr`; high `body-parser`, `compression`, `ws`, `vite`, `react-router`, `dompurify`, `source-map-js`. | `npm audit --omit=dev` | Recon |
| F-05 | **A guest's work is wiped at first Google sign-in.** The UI invites guests to "Sign in with Google to save your session". If the cloud workspace is empty (every new account), `hydrateCloudWorkspace` replaces the guest's income, deductions and uploads with empty defaults. Raised from P1: this is data loss at a promised-safe moment. | `src/store/useTaxStore.ts:503-529`; `src/App.tsx:1872-1908` | A1 |

## P1: correctness, security, functionality

### Tax engine (Phase 3)

| ID | Finding | Source |
|---|---|---|
| K3 | No surcharge at all, so tax for income above ₹50L is understated. No marginal relief on surcharge or on the new-regime 87A rebate (income just above ₹12L shows the full slab tax). No adjustment of unused basic exemption against special-rate gains. Age-blind: no senior slabs, a single ₹75k 80D cap, 80TTB for anyone. Let-out house-property loss is uncapped and allowed in the new regime. 80CCD(2) uses 14% in the old regime. The standard deduction is not limited to salary. 80G and 80GG caps are wrong. No s.288A/B rounding. `assessmentYear` is ignored. `src/lib/taxEngine.js` is a dead duplicate engine. | Recon |
| C-06 | The 87A rebate test counts LTCG that is exempt up to ₹1.25L, so a ₹12L salary plus ₹1L exempt LTCG loses a ₹60,000 rebate (needs source). | A4 (run) |
| C-07 | The 87A rebate offsets 111A STCG tax, contradicting the code's own comment (needs source on Finance Act 2025). | A4, Recon |
| C-02 | Capital losses are clamped to zero (`setIncomeProfile` does `Math.max(0, …)` on every number), so there is no s.70/71 set-off. Example: STCL ₹1L plus LTCG ₹3L is taxed ₹22,750 instead of ₹9,750. It also triggers a false "you edited this" warning, and carry-forward is lost. | A4 (run), F-06 |
| C-05 | No financial-year filter. Any sale date is summed into FY 2025-26, and pre-23-Jul-2024 rates are never considered. | A4 (run) |
| C-04 | "Profit" is preferred over "Taxable Profit" by column order, so grandfathered gains are taxed in full. | A4 (run) |
| C-03 | The Zerodha preset cannot read a real Tax P&L: no Entry/Exit Date aliases, no header-row detection, price columns required. Both sample CSVs in the repo fail to parse (they are per-trade files with MIS and F&O rows). | A4 (run) |
| C-08 | Removing a statement leaves the old `stcg`/`ltcg` and ITR-2 in place. Confirming overwrites earlier values. A zero-transaction parse can be confirmed. The Form 16 confirm step overwrites the seeded totals. | A4 |
| C-01 | Schedule 112A never reaches the export: `buildTaxData`, the App memo and history snapshots drop `capitalGainsSummary`. Lowered from P0: a disclosure is missing, but no tax amount is wrong. | A4 (run), F-02 |

### AI and document extraction (Phase 4)

| ID | Finding | Source |
|---|---|---|
| B-01 | **AI chat fails for anyone whose Form 16 text was captured.** The client sends the full text and the server rejects anything over 1,500 characters. | A2 (verified) |
| K4, S-09, S-10 | Raw Form 16 text goes into the privileged system prompt. `</document_content>` can break out of the delimiter. PAN and name are sent to Gemini on every chat turn, and identity fields are not delimited. | Recon, A3 |
| B-02 | The chat SSE stream sends HTTP 200 before validating the request. It does not cancel the upstream stream on disconnect, and the client cannot cancel. | A2 (verified) |
| B-03 | Five extracted fields (`assessmentYear`, `ltaExemption`, 80E, 80G, 80TTA) are silently dropped between the API and the store. | A2 |
| F-01 | The extraction-confirm screen never receives the AI's extraction (`extractedData` is only ever set to `null`), so every "AI extracted" badge reads "Not detected". Zero claims are silently overwritten, and HRA received is confused with HRA exemption. | A1 (verified) |
| K5, B-04, F-08 | The ingestion state machine has no ERROR state. Text, logout and cancel flows have no abort or generation guards. Checklist uploads stick in Processing. Pasted text is wiped on error. Deleting or clearing a document leaves stale tax figures. | Recon, A2, A1 |
| B-05 | PDF size cap mismatch (4 MB in code, 3 MB in the message, 4.5 MB Vercel limit). Shallow magic-byte check. No timeout or retry on OCR. | A2 |
| B-06 | `/api/extract` does not validate the model's JSON shape, so `null`, arrays and strings pass as success. Permanent errors are retried with no per-call timeout. | A2 |

### Backend and data integrity (Phases 2 and 5)

| ID | Finding | Source |
|---|---|---|
| K11 | **Cloud autosave rejects Capital Gains.** The workspace sanitizer refuses `incomeProfile.capitalGainsSummary`, so after a broker upload every autosave returns 400 and all later edits stop saving. Introduced by merging the two branches; reproduced. | Recon (run) |
| B-07 | Workspace PUT is last-write-wins with no version check, so two tabs or devices silently overwrite each other. An in-flight autosave is not cancelled on logout. | A2 |
| B-08 | The security gate queries the database before the rate limit, so unthrottled requests reach the database. 429s burn the daily AI quota. Google login and logout have partial-revocation paths. | A2 |
| K6 | 15 MB JSON body limit on every route; workspace payloads are capped at 512 KB only after parsing. | Recon |

### Frontend and product (Phase 6)

| ID | Finding | Source |
|---|---|---|
| F-02 | "Download Package" and "View Processing Log" are `alert()` stubs while the UI claims a JSON file downloads. History hides real filings. | A1 |
| F-03 | Different screens build tax inputs differently, so the same user sees different tax figures (`basicSalary`, 80CCH and `section24bLetOut` are missing in `buildTaxData`; DeductionCard uses the wrong 24(b) key). Hard-coded fake numbers. Landing-page slabs are out of date. | A1 |
| F-04 | Readiness "Complete" buttons route to the landing page or nowhere. Personal details are read-only, with fake "Verified" badges. | A1 |
| F-06 | Capital Gains UI: net losses cause a false reconciliation warning, rows with warnings are reported as skipped, and the display goes stale when switching profile. | A1 |
| F-07 | The closed Copilot drawer still has keyboard-focusable controls off-screen. No dialog semantics, Escape or focus trap. The floating button on /history opens the PDF modal. Chat leaks across family profiles. | A1 |
| F-10 | Unknown URLs render the landing page instead of the 404 page. The error boundary's "Return to Dashboard" goes to `/`. | A1 (verified) |

## P2: reliability and maintainability

| ID | Finding | Source |
|---|---|---|
| S-01 | AI spend is effectively unbounded. Quotas are keyed by identities that are cheap to rotate (guest session, full IPv6 address). There is no global daily ceiling, and one request can fan out to 9 Gemini calls. | A3 |
| S-02 | Unbounded workspace rows: any `YYYY-YY` assessment year is accepted (0000-00 to 9999-99) at 512 KB each. One account can fill the free Neon tier. | A3 (verified) |
| S-03 | `api/extract.ts:92` logs the raw model JSON (PAN, name, salary) when parsing fails. | A3 (verified), B-06 |
| K10, R1, R2 | The runtime role is `neondb_owner`: DDL rights, **BYPASSRLS** (verified on Neon), no RLS. Drafts 002 and 003 address this (see SECURITY_REVIEW.md). | Recon, reviews |
| T10c | **Neon's HTTP path does not reset session state between requests.** A session-level setting was seen by 13 of 200, and then 4 of 200, later requests. Never use `SET`, `set_config(…, false)` or temp objects. Enforced by a static test; TEMP is revoked in draft 002. | RLS proofs |
| B-10 | `db/migrate.ts` splits SQL on every `;` outside single quotes, so it cannot run `DO $$ … $$` blocks or function bodies. | Claude (A2 hint) |
| K12 | Upstash auto-deserialises values (`"1"` becomes the number `1`) in `getKey`/`consumeKey`. | Recon (run) |
| K7 | The "AI model" and "temperature" settings are saved but never used (and the model name shown is wrong). | Recon |
| K8 | 17 components compute tax separately, which risks drift (see F-03). | Recon |
| K9 | No structured logs, correlation IDs, or deep health checks. | Recon |
| B-09 | Express and Vercel disagree on 404/405/OPTIONS. Error JSON shapes are inconsistent. A degraded health check returns 200. 503 hides database errors. | A2 |
| F-09 | The Settings compliance-year selector and Support links do nothing. The mobile header says AY 2025-26. Guest timers of 15 and 30 minutes conflict. | A1 |
| F-11 | Duplicate Cmd+K and Cmd+B handlers double-toggle. Global 1–7 keys steal typing. Modals lack dialog semantics and focus traps. | A1 |
| F-12 | A drawer overflows 320–430 px screens. Numeric inputs have no bounds, and 0 can't be entered in the Quick-Fix 80D field. Tooltips are hover-only. Some states use colour alone. | A1 |
| C-09 to C-15 | Dead `manuallyOverridden` field. Schedule 112A omits loss scrips. Intraday, MIS and F&O are not recognised, and same-day trades vanish. Rows are silently dropped. Grandfathering and FIFO flags are never shown. FMV and expense semantics are assumed. The grandfathering cutoff depends on the browser time zone. | A4 |

## P3: polish and hardening

- **S-04:** the sanitizer's `in` check walks the prototype chain, so keys like `toString` bypass the string limits (verified).
- **S-05:** idle timeout is client-only, and a failed logout is invisible.
- **S-06:** the auth limiter counts attempts before verification, so users behind a shared or carrier-grade NAT IP can be locked out.
- **S-07:** `trust proxy` is spoofable when self-hosted.
- **S-08:** OIDC hardening: pin RS256, require `exp`/`iat`, set a maximum token age.
- **S-11:** no account deletion, no session cleanup, PAN stored as plaintext.
- **S-12:** no `__Host-` cookies, no key-rotation id, unbounded request-id header, health endpoint discloses configuration, `style-src 'unsafe-inline'`.
- **C-16 to C-19:** 29-Feb holding edge, invalid dates accepted, lenient number parsing and floating-point noise, an ITR-1 untick produces a contradictory payload, non-CSV files land in the mapping UI.
- **F-13:** stale savings counter, unnecessary re-renders, timers not cleaned up.
- **P3-19 (Recon):** bundle weight (jspdf and motion loaded eagerly).

## Checked and found sound

A3 traced these and found them correct (details in SECURITY_REVIEW.md):
- Google ID-token verification with a server nonce and atomic redemption
- A fresh session token on every login (no session fixation)
- Only the SHA-256 of the token stored
- HMAC-signed cookies compared in constant time
- CSRF tokens bound to the session and enforced on every mutating method
- Exact-match origin allow-list
- Workspace ownership derived only from the verified session, with every query scoped by `user_id`
- Parameterised SQL throughout
- Upload magic-byte and size checks
- Generic error responses

A4 confirmed:
- the ₹1.25L LTCG exemption is applied once, to the total;
- the grandfathering formula is correct;
- the holding-period boundary is correct except on 29 February.

## Tax rules that need a primary source (Phase 3)

1. Set-off order and 8-year carry-forward (s.70, 71, 74).
2. Whether the s.87A rebate applies against 111A and 112A tax in each regime after Finance Act 2025.
3. Whether LTCG up to ₹1.25L counts in total income for the 87A test.
4. Basic-exemption shortfall under the provisos to s.111A and s.112A, and its order relative to the ₹1.25L exemption.
5. Surcharge rates, the caps for special-rate income, and marginal relief.
6. The 12-month holding period for an asset acquired on 29 February.
7. Which transaction charges are deductible as cost.
8. Whether Schedule 112A loss scrips appear as negative rows.
9. Rates and exemption for transfers before 23-Jul-2024.
10. The Zerodha Console Tax P&L layout. This needs a real anonymised export from you.
