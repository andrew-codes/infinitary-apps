# Links to the tests of what a move offers

`scripts/unit-reach-links.ts` links `src/core/orchestrator/computerMoveEligibility.ts` to the tests that read what a task's move offers, refuses or waits for more than two imports away.
They are the spent allowance's refusal (`computerMoveSpent.test.ts`),
the hours,
unfinished and rehearsal moves through the move harness,
and what a move leaves behind across two placed computers (`placedStuckStop.test.ts` and `placedWorkingCopies.moves.test.ts`).
The same file links `src/shared/settingsPlaces.ts`, beside `src/shared/showActions.ts`, to `src/core/pi/cardTool.test.ts`, which pins the Settings section refusal it writes.
