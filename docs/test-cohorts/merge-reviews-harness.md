# The merge reviews' harness

`tests/helpers/mergeReviewsHarness.ts` sets up each task's project with `RepoRegistry.setup`, a real `git init`, in its `onGitHub`.
So the unit cohort fence (`tests/lint/unit-cohort.grit`) refuses an import of it, and every file that imports it is on the integration list:
`mergeReviews.test.ts`,
`mergeReviews.forkUpdate.test.ts`,
`mergeReviews.forkUpdate.bounded.test.ts`,
`mergeReviews.outside.test.ts` and `mergeReviews.story.test.ts` under `src/core/orchestrator/`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/orchestrator/mergeReviews.outside.test.ts` | a real `git init` per project through the harness, with a stand-in forge | 10 s (Linux check slowest case 1.73 s, the first, which loads the merge path cold; the other 13 at most 0.14 s) |
| `src/core/orchestrator/mergeReviews.story.test.ts` | a real `git init` per project through the harness, with a stand-in forge that serves the author's pictures | 10 s |
