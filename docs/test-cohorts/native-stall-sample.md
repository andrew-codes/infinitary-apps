# The native stall sample's budget

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/freeze/nativeSample.integration.test.ts` | macOS's `sample` taking and naming the stacks of the test's own stuck main thread, which waits until the record holds them or, with the record's write hung, until the sampler has exited; naming waits on the Mac's other load | 90 s (Mac fastest 4 s, 17 s to name one process under load) |
