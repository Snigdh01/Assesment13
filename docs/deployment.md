# Assessment 14 / 09 / 11 – Deployment, operations & CI/CD

## Topology (single VM, Docker Compose)
`proxy (nginx :80/:443)` → `web` (Next.js) and `api` (Express) → `db` (PostgreSQL, **no published port**), `redis` (no published port), `analytics` (FastAPI, internal only), `worker` (BullMQ). Only nginx is internet-facing. Environment separation: three `.env` files (local / staging / production) with different secrets, DBs and `APP_ENV`; the compose file is identical.

## First deploy (any Ubuntu VM with Docker)
```bash
git clone <repo> /opt/propertysphere && cd /opt/propertysphere
cp .env.example .env && nano .env           # generate secrets: openssl rand -hex 32
docker compose up -d --build --wait         # runs migrations (one-shot "migrate" service), then api/worker/web/proxy
curl -f http://localhost/health
```
**HTTPS:** point DNS A-record at the VM, then `certbot certonly --webroot` (or Caddy/Traefik) and use `infra/nginx.prod.conf.example` (HTTP→HTTPS redirect + HSTS). Firewall: allow 22 (SSH key only), 80, 443; deny everything else. *Not executed in this submission – no domain/VM was available; steps are documented, not claimed as done.*

## Monitoring & alerts
* Liveness `/health`, readiness `/ready` (DB check), Prometheus `/metrics` on api and analytics; Docker healthchecks on every service.
* Structured JSON logs with `requestId` (ship to Loki/CloudWatch); alert on: readiness failing, 5xx rate, `failed_jobs` rows unresolved, `integrity-check` exit code ≠ 0 (cron every 15 min), backup age > 26 h.
* Suggested: UptimeRobot on `/health`, Grafana dashboard on the metrics.

## Backups & restore (validated)
`infra/backup.sh` → `pg_dump -Fc` + file archive + SHA-256 sums, 14-day local retention (ship off-host). `infra/restore-verify.sh <dump>` restores to a scratch DB and compares row counts per table – run on every backup in cron. Evidence: `docs/evidence/backup-restore-verification.txt`. A pre-deploy backup is part of the production CD job.

## CI (`.github/workflows/ci.yml`) – on every PR
backend (lint, migrate, 97 tests + coverage on real Postgres) · analytics (pytest + benchmark) · frontend (typecheck, lint, vitest, build) · OpenAPI drift check · migration immutability check · security (gitleaks secret scan, `npm audit`, `pip-audit`, Trivy fs scan) · docker build of all images + `compose config` · e2e (boot whole stack, run smoke test + Playwright).
## CD (`.github/workflows/cd.yml`) – on tag `vX.Y.Z`
build & push images to GHCR → deploy **staging** → health check → **production** behind a GitHub Environment *required-reviewer* approval → pre-deploy backup → deploy → health check. Rollback = redeploy previous tag (migrations are additive/backward compatible).

## Required GitHub settings (cannot be committed as code)
Branch protection on `main`: PR required, ≥1 approval, CODEOWNERS review, status checks (`backend`, `analytics`, `frontend`, `api-docs-drift`, `migration-governance`, `security`, `docker`, `e2e`) required, linear history, no force-push. Environments `staging` / `production` with secrets `DEPLOY_HOST/USER/SSH_KEY` and reviewers on production.
