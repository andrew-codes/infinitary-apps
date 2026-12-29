# The selected Mac journeys' place in the line

`node scripts/local-mac-journeys.ts` builds the app and then runs its two journey workers, one after the other, under one place in the load line.
It asks the larger of the two steps' needs (`localMacJourneyNeeds` in `scripts/heavy-run-place.ts`): `pnpm build`'s 2 processors and 8192 MiB,
or less where the line gives one run less, rather than the journeys' 3584 MiB.
