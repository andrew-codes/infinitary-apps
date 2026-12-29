# The budgets of the checks on a branch read over a dropped connection

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/batches/combine.dropped.bounded.test.ts` | real git against a bare host: every set of dropped calls among the first three, for a branch at its approved version, moved or gone, for a change of the project, an outside pull request and a batch's generated commit, at the run's own priority | 60 s per test (Mac slowest 4.9 s) |
| `src/core/orchestrator/unnamedBase.dropped.bounded.test.ts` | real git against a bare host and the app's own record: every set of dropped calls among the first four of a batch's forming, for a change built on another task's approved version, its own branch still there or gone, at the run's own priority | 60 s per test (Mac slowest 14.2 s) |
