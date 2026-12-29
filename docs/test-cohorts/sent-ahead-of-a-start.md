# Tests of what a batch sends ahead of its start

`src/core/batches/sentAhead.test.ts` runs real git against a bare host at the run's own priority.
The host's `pre-receive` hook writes down the refs and objects of each push,
so a case reads what went up and how often.
Its budget is 20 s (Mac slowest case 3.6 s, on a loaded host).
`src/core/orchestrator/changePresentations.batch.test.ts` runs in memory and is a unit file.
