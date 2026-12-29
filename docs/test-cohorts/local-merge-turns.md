# The local merge tests

`src/core/orchestrator/settleService.localLandTurns.git.test.ts` lands two overlapping local merges through the crew harness's settle with real git, at the run's own priority.
A filter of the project's own holds the first one open while git holds `index.lock`.
Its budget is 15 s per case (Mac slowest case 4.6 s, on a loaded host).

`src/core/workspace/localLandRefused.bounded.test.ts` runs every case of the rule that a refused local merge leaves the project folder as it was,
a real git project a case,
and the git locks that another program holds.
Its budget is 15 s per case (Mac slowest case 5.7 s, on a loaded host).
