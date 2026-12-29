# The memory of a test file that starts the whole core

Repo rule: how `pnpm test`, a direct `vitest run` and `pnpm test:repeats` size their place in the heavy-run line; no app behavior reads it.

A run asks for memory by the count of its files (`docs/testing.md`, "A local heavy run's place").
A test file that starts the whole core holds far more than that count says: the core, and the esbuild service of the record process it starts.
So a worker that runs one counts 4 GiB, or its share by file count where that is more, and each worker's is counted in full (`WHOLE_CORE_WORKER_MIB` in `scripts/heavy-run-place.ts`).
On the Mac mini `core.boot.test.ts` alone measured 6.2 GiB, and runs with two such files at once up to 9.8 and 10.5 GiB.

`wholeCoreFiles` knows such a file by its value import of the core's `startCore`,
or by a test helper it imports that has one,
such as `tests/helpers/phoneHome.ts`,
so a new one is counted as it is written.
A core started any other way is not counted: start it through `startCore`, in the test or in a helper the test imports itself.

A run whose filter names no file, such as a folder or a test name, can hold any of them, so it asks a whole core on each worker, within what a 16 GiB computer gives one run.
`pnpm test:repeats` holds one place for all its rounds, sized to the round that asks the most, which a narrow round with such a file can do.
