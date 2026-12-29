# The budgets of the registry's tests

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `tests/registry-details.bounded.test.ts` | 1,024 small folders on disk, read by the app's own skill finder | 30 s |
| `tests/registry-details.integration.test.ts` | the app's own listing check, which compiles a sample panel, in most cases | 30 s |
| `tests/registry-fresh-checkout.integration.test.ts` | a copy of the tracked files, the check job's own steps in bash, and the listing check loaded by a node of its own | 60 s |
| `tests/registry-gone.integration.test.ts` | real git: a repository, a force push and three clones | 30 s |
| `tests/registry-pipeline.integration.test.ts` | the app's own listing check, which compiles a sample panel, in most cases | 30 s |
