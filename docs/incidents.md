# Assessment 15 – Incident simulation runbook

Method for every incident: **reproduce → inspect logs & data → root cause → fix → regression test → prevention.**
Tools: `X-Request-Id` (in every response + log line), structured JSON logs, `audit_log`, `backend/scripts/integrity-check.js` (14 read-only detectors, exit 1 on violation), `GET /api/v1/admin/audit`.
All reproductions are executable: `cd backend && npx jest tests/incidents.test.js`.

| # | Incident | Reproduce | Root cause found | Fix | Regression test | Recurrence prevention |
|---|---|---|---|---|---|---|
| 1 | **Incorrect availability** – a rented unit still shows as available / a vacant one doesn't | set `units.status` out of sync; or activate a lease and inspect `listings` | (a) availability was derived from one flag; (b) **found during this exercise:** lease activation left the listing `published`, so it would silently re-appear after termination | search now requires *published AND vacant AND no active lease*; activation closes open listings (+history); `units.status='occupied'` can only be set by the lease engine | `incidents.test.js` #1/#1b, `lifecycle.test.js` “activation closes the unit listing” | detectors `unit_occupied_without_active_lease`, `unit_vacant_but_active_lease_today`, `published_listing_on_unavailable_unit` run in monitoring cron |
| 2 | **Duplicate application** – same tenant applies twice (double-click, retry, race) | fire N parallel `POST /listings/:id/applications` | check-then-insert races | partial unique index `applications_one_live` + `Idempotency-Key` replay returning the original; UI keeps one key per form | `lifecycle.test.js` (concurrent submits → 1 row), `incidents.test.js` #2 | DB constraint is the authority; detector `duplicate_live_applications` |
| 3 | **Rent payment mismatch** – provider says X, we expected Y; or ledger ≠ payments | send webhook with different amount; edit ledger by hand | trusting the provider amount blindly; no reconciliation | amount compared in integer cents; mismatch → payment `mismatch`, ledger untouched, audit row; replay-safe event table; over-pay protection at apply time | `payments.test.js` (mismatch, overpay, duplicate), `incidents.test.js` #3 | detectors `rent_paid_amount_differs_from_payments`, `payments_flagged_mismatch_unreviewed`, `paid_instalment_underpaid` |
| 4 | **Document exposure** – someone reads another tenant's ID proof | request `/documents/:id/download` as other tenant / broker / facility staff | role-only checks would allow any “broker” | per-document relationship check shared by upload, list, download; identity documents limited to tenant + owner (+admin/uploader); 404 not 403; downloads audited | `documents.test.js`, `incidents.test.js` #4 | detectors on `audit_log` (`document_downloads_by_unrelated_users`, `identity_documents_read_by_non_owner_non_tenant`) |
| 5 | **Failed lease workflow** – lease active without signature/deposit/schedule, or stuck pending | force status to `active`; leave in `pending_signature` | activation must be gated; bypasses leave inconsistent rows | activation requires approved application + signature + deposit inside one transaction (all-or-nothing, incl. rent schedule); DB exclusion constraint; idempotent retry | `lifecycle.test.js` (gates, race), `incidents.test.js` #5 | detectors `active_lease_without_signature/rent_schedule/deposit`, `stuck_pending_signature_over_14d`; failed jobs recorded in `failed_jobs` with admin retry |

## Generic on-call procedure
1. Get the `requestId` from the user / error response → `grep requestId <log>`; check `audit_log` for the entity.
2. `node backend/scripts/integrity-check.js` – which detector fires?
3. Take a backup first (`infra/backup.sh`) before any data repair; repair with a **new migration or an audited admin action**, never by editing history.
4. Add a regression test that fails without the fix; re-run the detector; document in the PR.

## Evaluator-injected fault (capstone)
Reproduce locally (`docker compose up`), run the detector, locate the `request_id` in logs, fix, add the failing test first (see `tests/incidents.test.js` for the pattern), explain which constraint/gate prevents recurrence (exclusion constraint, partial unique indexes, idempotent webhook table, gated activation).
