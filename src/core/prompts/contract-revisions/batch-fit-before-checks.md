# A clash is told while the change's own checks still run

An approved change is tried on the waiting batch before its own checks end (INF-19268's approved plan, "Fit before checks"), so its crewmate can be told to rebuild a change that is not in line yet.
The `batch-rebuild` wake then no longer says it waits in line.

Altered sentences, in the wake with `early`; without it they read as before:

- Before: "Your change at […] waits in line for this project's next batch of approved changes, and a practice combine of that batch found a clash: […]. Rebuild it now rather than waiting to be left out of that batch: […]"
- After: "Your change at […] is approved and its own checks still run, and a practice combine of this project's next batch of approved changes found a clash: […]. Rebuild it now rather than waiting for those checks: […]"
- Before: "Your change at […] waits in line for this project's next batch of approved changes, but […]. Bring it up to date with the branch work goes into now rather than waiting to be left out of that batch: […]"
- After: "Your change at […] is approved and its own checks still run, but […]. Bring it up to date with the branch work goes into now rather than waiting for those checks: […]"
- Before: "Your change at […] clashes with this project's open batch of approved changes, […]: […]. Rebuild it on that batch's version now rather than waiting for the batch to merge: […]"
- After: "Your change at […] is approved and its own checks still run, and it clashes with this project's open batch of approved changes, […]: […]. Rebuild it on that batch's version now rather than waiting for those checks or for the batch to merge: […]"

Its home: the crewmate's `batch-rebuild` wake (`renderBatchRebuild` and `renderWaitingRebuild`, `src/core/orchestrator/deliveryWakes.ts`).
The fixed context does not change.
