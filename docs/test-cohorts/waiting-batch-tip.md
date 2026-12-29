# Tests of the waiting batch's tip

`src/core/batches/tip.test.ts` runs real git against a bare host at the run's own priority.
It reads the tip back after a restart, forms a batch from it while another change is tried, forms one after the default branch moved, and saves the project's writes while a try is held.
Its budget is 10 s (Mac slowest case 1.8 s, on a loaded host).
`src/core/batches/halved.test.ts`, which finds the change a clash is with, runs in memory and is a unit file.
