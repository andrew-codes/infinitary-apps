# What a change to the merge reviews selects

`src/core/orchestrator/mergeReviews.ts` selects every `mergeReviews` test beside it through a link in `scripts/unit-reach-links.ts`:
they reach it only through `tests/helpers/prCiHarness.ts`,
a hub over `TWO_HOP_IMPORTER_CAP`.
`src/shared/batches.ts` selects `mergeReviews.test.ts` and `mergeReviews.skipRules.test.ts` the same way,
because their check readings run it and neither file imports it.
`tests/unit-reach.test.ts` holds both for the three files that were once one:
`mergeReviews.test.ts`,
`mergeReviews.contributor.test.ts` and `mergeReviews.skipRules.test.ts`.
