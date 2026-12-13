# PropertySphere – Architecture

## 1. System context & service boundaries
```mermaid
flowchart LR
  B[Browser] -->|HTTPS| N[nginx reverse proxy]
  N --> W[Next.js 16 UI<br/>App Router · TypeScript · Tailwind · TanStack Query]
  N -->|/api/v1| A[Express API<br/>business rules · authz · transactions]
  A --> P[(PostgreSQL 16<br/>system of record)]
  A -->|read-only snapshots,<br/>timeout + bounded retry| F[FastAPI service<br/>geo ranking · analytics]
  A --> R[(Redis)]
  WK[Worker<br/>BullMQ] --> P
  WK --> R
  A -.sandbox.-> PSP[Payment sandbox]
  A -.sandbox.-> ESIGN[E-sign sandbox]
  PSP -.signed webhook.-> A
  ESIGN -.signed webhook.-> A
  A --> S[(Object storage<br/>local disk · S3 adapter)]
```
**Rule:** the Express API is the only writer of business data. FastAPI owns *no* entities – it receives a snapshot and returns computed values, so there is no duplicated authoritative data.

### Data ownership
| Entity group | Owner (writes) | Notes |
|---|---|---|
| users, refresh tokens | Express API | bcrypt hashes, hashed refresh tokens, rotation + reuse detection |
| properties, units, staff, listings, inquiries, visits | Express API | listing status history is audited |
| applications, leases, occupants, rent schedule, deposits | Express API | all state transitions are explicit & transactional |
| payments, webhook events | Express API | provider events deduplicated by `(source,event_id)` |
| maintenance, documents, notifications, audit log, failed jobs | Express API / worker | notifications use a transactional outbox |
| derived analytics (occupancy, arrears, NOI, distance) | FastAPI (computed, never stored) | |

## 2. Entity-relationship diagram
```mermaid
erDiagram
  users ||--o{ properties : owns
  properties ||--o{ property_staff : "assigned brokers / facility mgrs"
  users ||--o{ property_staff : is
  properties ||--o{ units : contains
  units ||--o{ listings : "listed as (1 open at a time)"
  listings ||--o{ listing_history : audited
  listings ||--o{ inquiries : receives
  listings ||--o{ visits : receives
  listings ||--o{ applications : receives
  users ||--o{ applications : submits
  applications ||--o| leases : "approved into (draft)"
  units ||--o{ leases : "NO overlapping ACTIVE (EXCLUDE constraint)"
  leases ||--o{ lease_occupants : houses
  leases ||--o{ rent_schedule : "one per month"
  leases ||--|| deposits : secures
  leases ||--o{ payments : "paid by"
  rent_schedule ||--o{ payments : settles
  units ||--o{ maintenance_requests : has
  leases ||--o{ documents : holds
  maintenance_requests ||--o{ documents : holds
  users ||--o{ notifications : receives
```
Key constraints (enforced by PostgreSQL, not just code):
* `leases_no_overlap_active` – `EXCLUDE USING gist (unit_id WITH =, daterange(start,end,'[]') WITH &&) WHERE status='active'`
* `applications_one_live` – partial unique `(applicant_id, unit_id) WHERE status IN ('submitted','approved')`
* `listings_one_open_per_unit`, `visits_slot_unique`, `rent_schedule UNIQUE(lease_id,due_date)`, `payments UNIQUE(user_id,idempotency_key)`, `payments.provider_ref UNIQUE`, `webhook_events PK(source,event_id)`
* CHECKs on every status column and money/date range; FK on every relation.

## 3. Rental lifecycle (domain rule)
```mermaid
stateDiagram-v2
  [*] --> submitted: tenant applies (Idempotency-Key)
  submitted --> rejected: manager rejects
  submitted --> approved: manager approves (unit row locked, overlap re-checked)
  approved --> LeaseDraft: DRAFT lease + pending deposit created  (NOT a tenancy)
  LeaseDraft --> PendingSignature: send-for-signature (sandbox envelope)
  PendingSignature --> Signed: signed webhook (HMAC, idempotent)
  Signed --> Active: activate = signed AND deposit held AND approved application
  Active --> Expired: end date passed (job)
  Active --> Terminated: manager terminates
  LeaseDraft --> Terminated: cancel
  PendingSignature --> Terminated: cancel
```
**A reservation/application is never a tenancy.** Only `Active` leases occupy the unit, generate rent, promote the tenant role (`prospective_tenant → active_tenant`) and remove the listing from search. Two overlapping drafts can exist, but only one can become `active` – the loser gets `409 LEASE_OVERLAP` and its transaction rolls back completely.

## 4. User-journey data flow (browser → database → browser): “tenant pays rent”
```mermaid
sequenceDiagram
  participant U as Tenant browser
  participant W as Next.js
  participant A as Express API
  participant D as PostgreSQL
  participant S as Payment sandbox
  U->>W: click "Pay (sandbox)"
  W->>A: POST /payments/intents (Bearer JWT, Idempotency-Key)
  A->>A: authenticate (JWT + token_version), validate (zod), authorize (tenant of THIS lease)
  A->>D: read instalment, check outstanding balance
  A->>S: createIntent (sandbox)
  A->>D: INSERT payment (UNIQUE user+key)  -> replay returns same row
  A-->>W: 201 {payment, sandbox:true}
  S-->>A: POST /webhooks/payments (HMAC t=,v1=)
  A->>A: verify signature + 5-min replay window
  A->>D: BEGIN; INSERT webhook_events ON CONFLICT DO NOTHING; lock payment & instalment; compare amount; update ledger; COMMIT
  U->>W: refresh
  W->>A: GET /leases/:id/rent-schedule
  A-->>W: instalment status = paid
```

## 5. Concurrency-control decisions
| Risk | Decision |
|---|---|
| Two approvals for the same unit/dates | `SELECT … FOR UPDATE` on the **unit row** serialises approval and activation; overlap re-checked inside the lock |
| Overlapping active leases even if the API is bypassed | DB `EXCLUDE` constraint (last line of defence) |
| Duplicate applications (double click / retry / race) | Idempotency-Key replay + partial unique index |
| Duplicate / replayed webhooks | `(source,event_id)` primary key inserted in the same transaction as the effect |
| Double charge on retry | required `Idempotency-Key`, `UNIQUE(user_id,key)`; provider call precedes insert, so a crash can only orphan a sandbox intent |
| Over-payment from parallel intents | instalment row locked at apply time; excess → `rejected_overpay` |
| Notification sent for a rolled-back change | transactional outbox, dispatched by worker with `FOR UPDATE SKIP LOCKED` |
| Double-booked visit slot | partial unique index |

## 6. Security design
JWT (HS256, 15 min) + rotating opaque refresh tokens (hashed, family revocation on reuse); `token_version` for instant revoke-all; role **and** resource-level checks on every sensitive route (404 instead of 403 when the caller has no relationship, so ids can't be probed); zod validation on all inputs; helmet + CORS allow-list; auth rate limiting; uniform login failure; no stack traces to clients; secrets only via env; logs redact credentials/file content; documents served with `attachment`, `nosniff`, `no-store`, magic-byte verification, server-generated storage keys; HMAC-signed, replay-protected webhooks.

## 7. Trade-offs (and alternatives considered)
| Decision | Why | Alternative |
|---|---|---|
| Raw SQL via `pg` (no ORM) | Exclusion constraints, `FOR UPDATE`, partial indexes and explicit transactions are first-class; small surface, easy to explain in review | Prisma/Drizzle – better DX/typing, but needs raw SQL for the key invariants anyway |
| Express in JavaScript (CommonJS) | Brief requires TypeScript only for the frontend; kept the backend lean, validated by zod at the boundary | Port to TS incrementally |
| Haversine in FastAPI + SQL bounding-box prefilter | Documented approximation (≤0.5 % error), no PostGIS dependency | PostGIS `ST_DWithin` + GiST for polygons/very large data |
| Refresh token in `sessionStorage`, access token in memory | Simple SPA flow; documented XSS trade-off | httpOnly-cookie BFF in Next route handlers |
| Money as `numeric(12,2)` read as JS numbers, integer cents for arithmetic | Safe for 2-dp rupee values | decimal.js / integer-minor-units column |
| Notifications: outbox + logged sandbox delivery | Reliable semantics without a real provider | SES/Twilio adapter behind the same outbox |
| Local-disk storage adapter | Zero-dependency dev/test; same interface for S3/MinIO | S3 with pre-signed URLs |
