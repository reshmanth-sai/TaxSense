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
| No high or critical CVEs (K2) | open |
| Per-route body limits (K6) | open |
| Rate limit applied before the database (B-08) | open |
| AI spend ceiling (S-01) | open |
| No PII in logs (S-03) | open |
| Form 16 removed from the system prompt; PAN redacted (K4) | open |
| Least-privilege runtime role (002) | integration (dev branch only; release-gated) |
| RLS defence in depth (003) | integration (dev branch only; release-gated) |
| Repository changes for 002/003 (R2-07) | open |
| `SESSION_SECRET` set locally | done (not yet set in Vercel; needs your approval) |
| External credentials provided | open (yours) |

## Data integrity
| Item | Status |
|---|---|
| Guest work kept at sign-in (F-05) | open |
| Capital Gains autosave accepted (K11) | unit (real parser-shaped summaries, losses included; not yet run against Neon) |
| K11-FU1: large broker statements (about 890 trades, or 430 when the profile is also in `taxProfiles`) exceed the 512 KB workspace cap, so autosave still fails with only a console warning | open (needs a decision) |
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
| Ingestion ERROR state (K5) | open |

## Frontend
| Item | Status |
|---|---|
| Real exports (F-02) | open |
| 404 page (F-10) | open |
| Dialog accessibility (F-07, F-11) | open |

## Operations
| Item | Status |
|---|---|
| Structured logs and request IDs | open |
| Deep health checks | open |
| Rollback runbook | open |
| Migration runner handles `$$` (B-10) | open |

## Testing
| Item | Status |
|---|---|
| Hermetic unit tests | done (150/150) |
| Integration harness with production guards | done (51/51) |
| End-to-end journeys | open |
