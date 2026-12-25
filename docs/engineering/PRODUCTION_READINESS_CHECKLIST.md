# TaxSense production readiness checklist

Status values:
- **open**: not done.
- **implemented**: code written.
- **local**: proven by unit tests.
- **integration**: proven on the dev branch.
- **staging**: proven on a preview deployment.

As of 2026-12-14, end of Phase 1.

## Security
| Item | Status |
|---|---|
| Rate limits fail closed on a Redis stall (K1) | integration (real network stall and real Upstash; not yet on staging) |
| K1-FU1: abandoned Redis requests and retries keep running after a timeout (known limitation; can use up an OIDC nonce after a 503) | open (follow-up; decision deferred 2026-12-15) |
| K1-FU2: a slow first Redis call (over 1.5 s) makes fail-closed limits answer 503. Seen twice in the integration suite on 2026-12-15 | open (needs a decision on `RATE_LIMIT_TIMEOUT_MS`) |
| No high or critical CVEs (K2) | done locally: `npm audit --omit=dev` 0 (wave 6); 6 dev-only remain, need breaking upgrades |
| Per-route body limits (K6) | done locally for `server.ts` (wave 6); Vercel keeps its 4.5 MB platform cap |
| Rate limit applied before the database (B-08) | done locally (wave 6): per-IP check before the session read |
| AI spend ceiling (S-01) | done locally (wave 6): ≤3 Gemini calls per request, 50 s budget, global 5,000/day (`AI_GLOBAL_DAILY_REQUESTS`), IPv6 /64 keys |
| No PII in logs (S-03) | local (wave 11): request-path logs go through the redacting logger; the few remaining direct console lines (rate limiter, database role errors, startup, migration CLI) carry no user data |
| Form 16 removed from the system prompt; PAN redacted (K4) | open |
| Least-privilege runtime role (002) | integration (dev branch only; release-gated). Draft 005 adds `UPDATE (version)`, which the versioned save needs |
| RLS defence in depth (003) | integration (dev branch only; release-gated) |
| Repository changes for 002/003 (R2-07) | integration (wave 10, dev branch only; release-gated: needs `APP_DATABASE_URL` plus drafts 002–005 shipped together) |
| `SESSION_SECRET` set locally | done (not yet set in Vercel; needs your approval) |
| External credentials provided | open (yours) |

## Data integrity
| Item | Status |
|---|---|
| Guest work kept at sign-in (F-05) | unit, integration (Neon dev branch round trip) and local browser run with mocked API and Google sign-in; not tested with real Google sign-in |
| Failed saves are shown to the user | unit and local browser run |
| Capital Gains autosave accepted (K11) | unit and integration (round trip on the Neon dev branch) |
| K11-FU1: large broker statements (about 890 trades, or 430 when the profile is also in `taxProfiles`) exceed the 512 KB workspace cap, so autosave still fails. The user now sees why | open (storage needs a decision) |
| No lost updates across tabs (B-07) | open |
| Losses kept and set off (C-02) | open |

## Tax correctness
| Item | Status |
|---|---|
| Rules sourced and cited in `docs/tax-rules/AY2026-27.md` | open |
| Surcharge, marginal relief, 87A, age bands, house-property cap (K3) | open |
| One computation path across all screens (K8, F-03) | open |
| Schedule 112A in the export (C-01) | open |

## AI and extraction
| Item | Status |
|---|---|
| Chat works with Form 16 text (B-01) | open |
| Extraction shown in the confirm screen (F-01) | open |
| Ingestion ERROR state (K5) | done locally (wave 9) |

## Frontend
| Item | Status |
|---|---|
| Real exports (F-02) | open |
| 404 page (F-10) | open |
| Dialog accessibility (F-07, F-11) | done locally (wave 9); no browser or screen-reader run yet |

## Operations
| Item | Status |
|---|---|
| Structured logs and request IDs | local (wave 11): one JSON line per event, PAN/Aadhaar/email/URL-password redaction, `X-Request-Id` on every API route, unexpected 500s now logged |
| Deep health checks | local (wave 11): live database (as the app login) and Redis checks, 2 s timeout each, 503 when anything fails; AI is configuration-only |
| Rollback runbook | written (`OPERATIONS_RUNBOOK.md`, wave 11); not rehearsed |
| CI workflow (type check, unit tests, build, class check, audit) | written (`.github/workflows/ci.yml`, wave 11); runs once the branch is pushed |
| Migration runner handles `$$` (B-10) | local (wave 10): dollar quotes, nested comments, `E''`; the real drafts split as recorded; migrations always run as the owner, one transaction per file |

## Testing
| Item | Status |
|---|---|
| Hermetic unit tests | done (350/350, wave 11) |
| Integration harness with production guards | done (82/82, wave 11) |
| End-to-end journeys | local (wave 12): 4 Playwright journeys on the production build with a stubbed API (guest Form 16 → confirm → regime → PDF statement; sign-out failure and retry; Capital Gains CSV; smoke). Not yet run live on a preview deployment |
