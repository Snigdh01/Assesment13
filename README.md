# PropertySphere
Property listings, rental lifecycle & facility-management platform (Project 13). Next.js 16 · Express · PostgreSQL 16 · FastAPI · Redis/BullMQ · Docker · GitHub Actions.

Roles: owner · broker · prospective tenant · active tenant · facility manager · administrator.

> Payments and e-signatures are **sandbox mocks**; use synthetic data only. See `docs/known-limitations.md` for exactly what is real vs mocked.

## Layout
```
backend/    Express API (system of record), worker, migrations, scripts, 97 tests
analytics/  FastAPI geospatial + analytics service, 27 tests
frontend/   Next.js App Router UI, 20 tests, Playwright spec
docs/       architecture, openapi, incidents, deployment, evidence/, assessments map
postman/    generated collection        infra/  nginx, backup/restore      .github/  CI/CD + governance
```
## Prerequisites
Node 22+, Python 3.12+, PostgreSQL 16 (with `btree_gist`), optional Redis 7, or just Docker.

## Run with Docker (recommended)
```bash
cp .env.example .env     # replace every CHANGE_ME (openssl rand -hex 32)
docker compose up -d --build --wait
docker compose exec -T -e NODE_ENV=development api node scripts/seed.js   # demo data (set APP_ENV=development in .env first)
open http://localhost    # API docs: docs/openapi.yaml
```
## Run locally
```bash
# DB:  createdb propertysphere ; createdb propertysphere_test   (role ps / password in backend/.env.example)
cd backend  && cp .env.example .env && npm ci && npm run migrate && npm run seed && npm start        # :4000
cd analytics && pip install -r requirements-dev.txt && uvicorn app.main:app --port 8000
cd frontend && cp .env.example .env.local && npm ci && npm run dev                                   # :3000
cd backend && npm run worker            # optional; REDIS_URL enables BullMQ, otherwise in-process timers
```
Demo users (password `Password#12345`, **dev seed only**): admin@ / owner@ / broker@ / facility@ / tenant@ / tenant2@`example.test`.

## Tests & checks
```bash
cd backend   && npm test                 # 97 tests, real PostgreSQL (TEST_DATABASE_URL), coverage: npm run test:coverage
cd analytics && python -m pytest -q && python scripts/benchmark.py
cd frontend  && npm run typecheck && npm run lint && npm test && npm run build
node scripts/e2e-smoke.js                # against RUNNING stack (API=… WEB=…)
node backend/scripts/integrity-check.js  # data-integrity detectors
python docs/tools/gen_api_docs.py        # regenerate OpenAPI + Postman after changing routes (drift test enforces it)
```
## Deploy / operate / incidents
`docs/deployment.md` · `docs/incidents.md` · `docs/git-workflow.md` · `infra/backup.sh`, `infra/restore-verify.sh`.

## Key design decisions
See `docs/architecture.md` (service boundaries & data ownership, ER diagram, lifecycle state machine, sequence diagram, concurrency decisions, trade-offs).
