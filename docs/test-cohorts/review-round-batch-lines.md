# The budget of the check on a review round's line count

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/orchestrator/reviews.batchLines.test.ts` | real git in a scratch project with a batch version the batch has moved past, for a review round's line count, at the run's own priority | 10 s, as `reviews.covered.test.ts`, which runs the same harness and git work |
