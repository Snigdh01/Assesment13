# Assessment 10 – Git collaboration & governance
* **Branching:** trunk-based with short-lived branches `feat/…`, `fix/…`, `chore/…`; `main` is always releasable and protected (see deployment.md for the exact settings).
* **Commits:** Conventional Commits (`feat(leases): …`, `fix(payments): …`) – readable history, changelog-able.
* **Pull requests:** template enforces test evidence, doc regeneration, migration rules and “no secrets”; CODEOWNERS routes migrations to DB reviewers and `authz.js` to security reviewers; Dependabot keeps dependencies current.
* **Migration governance:** migrations are append-only numbered SQL files applied by `scripts/migrate.js` (advisory-locked, transactional, recorded in `schema_migrations`). CI fails any PR that modifies/deletes an existing migration. Rule: new migration = backward compatible with the previous release (expand → migrate → contract).
* **Releases:** semantic version tags `vMAJOR.MINOR.PATCH` trigger CD; release notes from merged PR titles. A first tag `v1.0.0` marks this deliverable.
* **Issues:** bug / feature templates carry severity and the assessment number; incidents are filed as S1–S3 bugs with the `requestId`.
* **Evidence of history:** the packaged repository is initialised with a meaningful multi-commit history (one commit per area: schema, API, authz, lifecycle, payments, analytics, frontend, infra, docs).
