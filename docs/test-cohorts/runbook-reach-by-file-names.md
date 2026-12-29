# The budgets for runbooks' reach by file names

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/orchestrator/runbookFilesReach.git.test.ts` | real git in scratch projects for a crewmate's start and a review's rounds, through the crew harness, at the run's own priority | 15 s, as `reviews.version.test.ts`, whose cases do the same work |
| `src/core/workspace/projectFileNames.git.test.ts` | real git in scratch repositories for a project's tracked file names | 5 s default |
