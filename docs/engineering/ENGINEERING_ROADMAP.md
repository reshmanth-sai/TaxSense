# TaxSense engineering roadmap

Updated 2026-12-14, at the end of Phase 1.

Every phase must end green:
- `tsc --noEmit`
- unit tests
- integration tests on `hardening-test`
- `npm run build`
- `npm audit --omit=dev`

Nothing is committed, migrated or deployed without your explicit approval.

## Status

| Phase | Scope | Status |
|---|---|---|
| 0 | Read-only reconnaissance and baseline | Done |
| 1 | Capital Gains merge, secrets, test infrastructure, audits, RLS review, documents | Done (no behaviour changes) |
| **1.5** | **Checkpoint: your review and approval** | **Waiting** |
| 2 | P0 security and data-loss fixes | Not started |
| 3 | Tax engine and Capital Gains correctness | Not started |
| 4 | AI and document extraction | Not started |
| 5 | Database least privilege and RLS (release-gated) | Drafts proven on the dev branch |
| 6 | Frontend and product | Not started |
| 7 | Observability and operations | Not started |
| 8 | End-to-end tests and release gate | Not started |

## Phase 2: P0 security and data loss

Owner: Claude directly. Shared security core, test-driven, with independent review.

| Item | Fix | Proof |
|---|---|---|
| K1 | Our own timeout around every limiter call; `reason: "timeout"` means unavailable, so fail closed (503) | A hanging-backend unit test; a bad-token integration test |
| K2 | Dependency upgrades | `npm audit` clean, full suite green, build passes |
| F-05 | When the cloud workspace is empty, carry the guest draft over instead of wiping it (needs your decision) | Store test plus a sign-in flow test |
| K11 | Accept `capitalGainsSummary` in the workspace sanitizer with strict bounds | Round-trip test with a real summary |
| K12 | Turn off Upstash auto-deserialisation in the app's Redis client | Integration test under the `tstest:` namespace |
| K6, B-08 | Per-route body limits; run the rate limit before any database access | Route tests |
| S-02, S-03, S-04 | Assessment-year allow-list and row cap; PII-free logs; `Object.hasOwn` | Unit tests |

## Phase 3: tax engine and Capital Gains

Owner: Claude directly, with two independent recomputations: one by a Claude subagent and one by Gemini.

1. Research every rule flagged "needs source" from primary sources (Income-tax Act as amended, Finance Act 2025, CBDT circulars and forms) into `docs/tax-rules/AY2026-27.md` with citations. Anything that can't be sourced stays flagged and is not guessed.
2. Build a year-keyed engine covering:
   - surcharge and marginal relief;
   - 87A marginal relief and its interaction with special rates;
   - basic-exemption shortfall;
   - age bands;
   - the house-property loss cap;
   - 80CCD(2), 80G and 80GG;
   - s.288A/B rounding.

   Delete `src/lib/taxEngine.js`.
3. Capital Gains:
   - set-off of losses instead of clamping (C-02);
   - a financial-year filter (C-05);
   - "Taxable Profit" taken first (C-04);
   - a real Zerodha Tax P&L parser (C-03, needs an anonymised sample from you);
   - stale-value cleanup (C-08);
   - Schedule 112A in the export (C-01).
4. One `useTaxComputation()` selector replaces the 17 call sites (K8, F-03).

Proof: boundary tests at ₹12L ±₹1, ₹50L, ₹1Cr and ₹2Cr, hand-worked reference cases, and property tests (tax never decreases as income rises; rebate within its cap).

## Phase 4: AI and extraction

Gemini works in worktrees; Claude reviews and runs a security review.

- K4, S-09 and S-10: move the document out of the system prompt, escape delimiters, redact PAN.
- B-01: fix the chat context length mismatch.
- B-02: validate the SSE request before streaming, and cancel upstream on disconnect.
- B-03: stop dropping extracted fields.
- B-05, B-06: model output validated against a schema; timeouts and retries.
- F-01: wire the extraction into the confirm screen, with confidence and source shown per field.
- K5, B-04, F-08: an ingestion state machine with an ERROR state, abort guards, and cleanup on delete.

## Phase 5: database (release-gated)

Claude directly, plus a final `ijfw:architect` review.

- Repository changes per SECURITY_REVIEW.md §4:
  - `APP_DATABASE_URL`;
  - a `withUserContext` helper;
  - definer function calls;
  - a checked logout;
  - a BYPASSRLS startup check.
- Fix B-10, the migration runner's `$$` splitting.
- B-07: optimistic concurrency (a version column) on workspace PUT. This needs migration 004.
- **Release sequence (each step needs your approval):**
  1. Dev branch rehearsal with the full suite.
  2. Production snapshot.
  3. Apply 002 and 003 together with the app deploy.
  4. Rotate the `neondb_owner` password.
  5. Smoke test.

## Phase 6: frontend and product

Gemini works in worktrees on disjoint files; Claude reviews.

- F-02: real exports.
- F-04: readiness routing.
- F-06: Capital Gains UI.
- F-07, F-11: dialogs and focus.
- F-09, K7: dead settings.
- F-10: the 404 page.
- F-12: mobile layouts and input bounds.
- F-13 and the bundle: lazy-load jspdf.
- Accessibility pass.

## Phase 7: observability and operations

A Claude subagent does the work; Gemini reviews.
- Structured JSON logs with request IDs and PII redaction.
- Deep health checks for the database, Redis and AI.
- Environment-variable documentation.
- Rollback runbook.

## Phase 8: end-to-end and release

Gemini owns `e2e/`; Claude runs it.

Playwright journeys with synthetic data:
1. Guest uploads a Form 16, confirms, compares regimes and exports.
2. A signed-in user's work persists across a reload.
3. Upload a broker statement, review Capital Gains, check Schedule 112A in the export.

Then a smoke load test on the rate-limited endpoints, and the final checklist.

## Decisions needed from you

1. Approval to start Phase 2.
2. F-05: carry the guest draft over when the cloud workspace is empty (recommended), or ask the user which to keep.
3. RLS login flow: option B, one definer login function (recommended), or the current A.
4. Tax scope: AY 2026-27 only for launch, on a year-keyed engine (recommended).
5. F&O and intraday income: explicitly unsupported, with a clear message (recommended).
6. Encryption at rest for `workspace_data` and the retention policy: deferred to a separate design review (recommended).
7. Approval to commit the Phase 1 work on `feat/prod-hardening`.
8. External credentials: `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, `APP_URL`, `ALLOWED_ORIGINS`.
9. An anonymised real Zerodha Tax P&L export, for the C-03 parser.
