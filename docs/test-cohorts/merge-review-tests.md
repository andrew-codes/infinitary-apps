# The merge review tests' cohort

`src/core/orchestrator/mergeReviews.contributor.test.ts` and `src/core/orchestrator/mergeReviews.skipRules.test.ts` are in the integration cohort,
as `mergeReviews.test.ts` beside them is:
each makes a real `git init` per project.
Both keep the 5 s default budget that file has.
The slowest case of each is its first one,
at its fastest 2.2 s and 2.1 s on hosted Linux.
