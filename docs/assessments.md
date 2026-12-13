# Assessment map (1–15) – what was built, where, and the evidence

| # | Assessment | Implementation | Tests / evidence | Status |
|---|---|---|---|---|
| 01 | Property frontend | `frontend/src/app/{search,listings/[id],owner,broker,tenant,leases,maintenance}`, shared `components/` | 20 Vitest/RTL tests, `tsc`, ESLint, `next build` (12 routes), smoke over HTTP; Playwright spec written | Done (Playwright not executed here) |
| 02 | Backend APIs | `backend/src/routes/*` – 60 documented operations | 97 Jest/Supertest tests, 95 % line coverage | Done |
| 03 | Relational DB | `backend/migrations/001_init.sql` (22 tables, exclusion + partial unique constraints), ER in `architecture.md` | constraint tests (overlap, duplicates), restore verified | Done |
| 04 | Authorization | `authn/authz` – JWT+refresh rotation, RBAC + per-resource checks, 404-hiding | `auth`, `properties_listings`, `documents` tests | Done |
| 05 | Python analytics | `analytics/app/analytics.py` – occupancy, yield, arrears, maintenance cost, valuation indicator, stated assumptions | 8 unit tests + API tests, benchmark | Done |
| 06 | FastAPI geospatial | `analytics/app/geo.py` + `/v1/geo/rank`, SQL bbox prefilter, `/search/nearby` | 7 geo tests, brute-force correctness + 5,000-candidate benchmark (≈5 ms) | Done (haversine approximation, documented) |
| 07 | Rental lifecycle engine | `routes/applications.js`, `leases.js`, `services/jobs.js` – inquiry→application→approval→draft→signature→activation, renewal, overdue, expiry, maintenance assignment | `lifecycle`, `jobs`, `maintenance` tests incl. concurrency races | Done |
| 08 | Integrations | `integrations/*` – maps(distance), object storage adapter, e-sign **sandbox**, payment **sandbox**, notification outbox; HMAC webhooks, timeouts/retries, idempotency | `payments`, `lifecycle` (webhook) tests | Done as sandbox/mock – labelled, not production integrations |
| 09 | Docker stack | 3 Dockerfiles (non-root, healthchecks), `docker-compose.yml` (private DB/Redis, migrate one-shot, worker, nginx) | YAML validated | Written; images **not built** here (no Docker daemon) – CI builds them |
| 10 | Git collaboration | `.github/` CODEOWNERS, PR/issue templates, Dependabot, migration-immutability CI check, `docs/git-workflow.md`, multi-commit history | CI config | Done (branch protection must be switched on in GitHub UI) |
| 11 | CI/CD | `.github/workflows/ci.yml`, `cd.yml` – tests, lint, security scans, docker build, e2e, staging→manual-approval production | YAML validated; local equivalents all executed | Written; not run on GitHub here |
| 12 | Workflow testing | overlap, ownership, duplicate applications, rent calc (month-end), renewal, deposit settlement, maintenance state machine | `lifecycle`, `payments`, `maintenance`, `dates` tests | Done |
| 13 | API documentation | `docs/openapi.yaml/.json` (validated OpenAPI 3.0.3), `postman/` collection (60 requests with tests), generator + drift test | `openapi.test.js` (63 routes ⇄ spec), spec validator | Done |
| 14 | Deployment | `docs/deployment.md`, nginx configs, backup/restore scripts, health/ready/metrics, structured logs | **backup→restore verified** (11 tables match) | Procedure + configs only; **no live deployment / HTTPS / URL** |
| 15 | Incident simulation | `docs/incidents.md`, `scripts/integrity-check.js` (14 detectors), `tests/incidents.test.js` | 7 incident tests; found & fixed a real defect (listing stayed published after activation) | Done |

**Capstone domain rule** – *no overlapping active leases; an application is not a tenancy until approval + contract complete* – is enforced in three layers: gated API workflow, row-locked transactions, and a PostgreSQL `EXCLUDE` constraint; proven by a concurrent-activation race test and a direct-SQL bypass test.

## Evidence files (`docs/evidence/`)
`backend-test-run.txt`, `analytics-test-run.txt`, `analytics-benchmark.txt`, `frontend-test-run.txt`, `frontend-build.txt`, `e2e-smoke-run.txt`, `integrity-check.txt`, `backup-restore-verification.txt`, `worker-bullmq-run.txt`, `lint-and-audit.txt`.
