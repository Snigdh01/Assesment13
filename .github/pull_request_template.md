## What & why
<!-- Link the issue: Closes #123 -->

## Assessment / area
- [ ] Backend  - [ ] Frontend  - [ ] Analytics  - [ ] Infra/CI  - [ ] Docs

## Checklist
- [ ] Tests added/updated (success, invalid input, authorization/boundary, failure path)
- [ ] Server-side validation + authorization for any new endpoint
- [ ] `docs/tools/gen_api_docs.py` updated and regenerated (openapi + postman)
- [ ] New DB change is a NEW migration file (never edit an applied one) and is backward compatible
- [ ] No secrets, real personal data or real payment data committed
- [ ] Mocked / sandbox behaviour clearly labelled in docs

## Risk & rollback
<!-- How do we roll back? Does the migration need a backup first? -->
