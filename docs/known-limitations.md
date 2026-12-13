# Known limitations, mocks and honest status
**Real & verified in the authoring sandbox:** PostgreSQL 16 (real DB, concurrency tests), Express API, FastAPI service, Next.js production build, real full-stack smoke test over HTTP, BullMQ worker against real Redis, backup + restore verification, OpenAPI validation, dependency audits.

| Area | Status |
|---|---|
| Payments | **Sandbox mock** (`integrations/paymentProvider.js`). Signed-webhook + idempotency flow is real; no PSP, no real money. |
| E-signature | **Sandbox mock**; produces a fake envelope id, completion arrives via signed webhook. *No legally binding signature is created.* |
| Notifications | Outbox + worker are real; “delivery” is a log line (no email/SMS provider). |
| Maps | Distance/geo ranking is real (haversine); no map tiles/geocoding provider integrated – UI offers “use my location” + list, not a map canvas. |
| Object storage | Local-disk adapter (S3-compatible interface). Not exercised against S3/MinIO. |
| Playwright e2e | Spec written (`frontend/e2e/journey.spec.ts`) and wired into CI, **not executed here** (browser download blocked in the sandbox). |
| Docker / Compose | Dockerfiles & compose written and YAML-validated; **images were not built here** (no Docker daemon). CI builds them. |
| Cloud deployment, DNS, HTTPS, monitoring stack | **Not deployed** (no VM/domain). Documented procedure + configs only; live URL is therefore not provided. |
| Redis caching | Redis is used for BullMQ jobs only; no response caching implemented. |
| Backend language | JavaScript (CommonJS) with zod validation; TypeScript used for the frontend. |
| Frontend auth | Refresh token in `sessionStorage` (XSS trade-off documented); httpOnly-cookie BFF is the recommended hardening. |
| Rent rules | No proration, late fees or tax; due date = same day-of-month as start (clamped). |
| Rate limiting | In-memory (per instance); use Redis-backed limiter when scaling out. |
| Accessibility | Semantic controls, labels, `aria-invalid`, roles, keyboard-operable; no automated axe audit run. |
| Scale | Not load-tested beyond the geo benchmark (5,000 candidates ≈ 3 ms). |
