# TaxSense QA strategy

## Test layers

| Layer | Tool | Location | Runs against | Command | Today |
|---|---|---|---|---|---|
| Static | `tsc --noEmit`, `check:classes` | whole repo | n/a | `npx tsc --noEmit` | 0 errors |
| Unit | Vitest | `src/**/*.test.ts`, `services/**/*.test.ts` | Nothing external (hermetic) | `npx vitest run` | 150/150 |
| Integration | Vitest | `tests/integration/*.test.ts` | Neon `hardening-test` branch and Upstash `tstest:` namespace | `npx vitest run -c vitest.integration.config.ts` | 51/51 |
| Tax reference | Vitest (Phase 3) | `src/utils/tax/*.test.ts` | Hand-worked cases with cited rules | unit command | planned |
| Property | fast-check (Phase 3) | same | Generated incomes | unit command | planned |
| End-to-end | Playwright (Phase 8) | `e2e/` | `npm run dev` with synthetic files | `npx playwright test` | planned |
| Dependencies | `npm audit --omit=dev` | n/a | n/a | n/a | 10 findings |

## Isolation rules (enforced in code)

- **Unit tests are hermetic.** `tests/setup/hermetic-env.ts` blanks every credential variable before imports, so a unit test can never reach a real service.
- **Database.** `tests/integration/guards.ts` refuses to run unless:
  - the URL's endpoint is the dev branch endpoint (and not production's), and
  - the database contains the marker row `hardening-test`, which production does not have.

  Synthetic users have random IDs and `tstest-` subjects, and are deleted in `afterAll`, which asserts that 0 rows remain.
- **Redis.** Every key lives under `tstest:<uuid>-<time>:` with a TTL of at most 600 s.
  - Writes outside the prefix throw.
  - Cleanup deletes the exact keys found by SCAN and asserts that none remain.
  - No FLUSH is exposed.
- **Agents** have no credentials. Only Claude runs integration tests.

## Rules for new work

1. Every bug fix starts with a failing test that reproduces it (test-driven).
2. Tax rules: each test names the section it checks. A rule without a primary source is marked `needs-source` and blocks release.
3. Security fixes need a test of the failure path, not just the happy path: a stall, a bad token, a revoked session, cross-tenant access.
4. A change counts as done only with command output showing green on all layers it touches.
5. Never use session-level SQL settings (`SET`, `set_config(…, false)`). A static test enforces this.

## Release gate (Phase 8)

All layers green, `npm audit` without high or critical findings, Playwright journeys green on a preview deployment, migration rehearsal on the dev branch, and the PRODUCTION_READINESS_CHECKLIST.md signed off.
