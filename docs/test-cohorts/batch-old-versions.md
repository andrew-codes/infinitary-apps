# The budget of the check on a change built on an old batch version

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/batches/combine.oldVersion.bounded.test.ts` | real git against a bare host: every way a batch leaves a version behind, against each set of that version's other changes leaving, for a change that version carried or not and for a held batch's fix; the same change built on another task's version; a branch holding two versions; and a version saved without its changes, at the run's own priority | 60 s per test (Mac slowest 19 s) |
