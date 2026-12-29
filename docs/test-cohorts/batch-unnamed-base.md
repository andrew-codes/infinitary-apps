# The budgets of the checks on a change moved onto another's version

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/orchestrator/unnamedBase.bounded.test.ts` | real git against a bare host, through the app's own wiring of batches over a fresh task record: every place a change's branch may start against every state of the other task, for a change that joins the line now and for one an earlier build saved there, at the run's own priority | 190 s per start (Mac slowest 37.4 s) |
| `src/core/batches/combine.broughtUpToDate.test.ts` | real git against a bare host: a change on each kind of base, its branch brought up to date with a default branch that then changed or took out the same lines, at the run's own priority | 20 s (Mac slowest 3.4 s) |
