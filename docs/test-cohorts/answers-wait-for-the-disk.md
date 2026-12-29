# The budget of the check that answers wait for the disk

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/core.onDisk.integration.test.ts` | the whole core with the syncs of its record's log held by a stand-in, the e2e mock provider's first mate and crewmate sessions, real git at the run's own priority | 120 s on its boot, 150 s on its one case |
