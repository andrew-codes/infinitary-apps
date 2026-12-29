# The focused tests' budget

`tests/focused-tests-run.test.ts` is an integration file:
it drives the same task channel,
command processes and line as `tests/heavy-run-place.test.ts`,
and a clone of a project that merges in batches in real git.
It starts one local Vitest run of one file beside the line from cold, through the repository's own config and global setup, and one that waits in it.
Its budget is 90 s on the run beside the line, as for the cold run in `tests/heavy-run-place.test.ts`, and 25 s elsewhere.
