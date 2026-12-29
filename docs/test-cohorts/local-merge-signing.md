# The signed local merge tests

`src/core/workspace/localLandSigning.bounded.test.ts` runs every case of the rule that a local merge in a project that signs its commits goes in signed or changes nothing,
a real git project and an SSH key of its own a case.
Its budget is 15 s per case (Mac slowest case 1.4 s, on a loaded host).

`src/core/orchestrator/settleService.localLandSigning.git.test.ts` settles such merges through the crew harness with real git and reads what Activity and the task's record say.
Its budget is 15 s per case (Mac slowest case 1.2 s, on a loaded host).

Both clear the `GIT_CONFIG_COUNT` settings the test run holds signing off with (`tests/helpers/runnerGitSettings.ts`),
and neither offers a key or an agent of the person's own.
