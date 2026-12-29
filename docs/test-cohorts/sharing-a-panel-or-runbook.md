# The budgets for sharing a panel or runbook

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/listings/sharePublish.integration.test.ts` | real git and a stand-in GitHub of bare repositories on disk | 60 s |
| `src/core/listings/shareStopped.bounded.integration.test.ts` | the same, 73 shares stopped and finished from one prepared draft | 60 s each |
| `src/core/listings/shareCommand.integration.test.ts` | the same, with the real gateway | 60 s |
