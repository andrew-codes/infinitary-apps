# A test that flushes many files

A test whose product code flushes many files to the disk makes its folder with `checkoutScratchDir(prefix)` (`tests/helpers/scratchDirs.ts`), not `scratchDir`.
Its folder is in the checkout's own `node_modules/.cache/infinitary-test-scratch`, registered and removed as `scratchDir`'s is.

GitHub's hosted Windows machines keep the temp folder on the system disk and the checkout on a second one.
A flush on the system disk can wait over a second behind other programs' writes.
Windows has no disk-wait counter,
so the load clock cannot leave that wait out of a test's limit as it does on Linux (`docs/test-cohorts.md`, "Budgets").

`src/main/view/pairedRecovery.test.ts` is such a file:
it runs on Windows to check the real private-file writer and its flushes,
so it keeps them real.
`src/core/plugins/folderPanel.windows.integration.test.ts` is another:
the app makes the panels' workspace a real git repository first,
and git's `init`, `add` and `commit` wait on the same disk,
over 5 seconds together beside other programs' writes and under 0.4 seconds on the checkout's disk.
It hands `checkoutScratchDir` to the plugin installer's `harness` as `scratch`.
A test that loops over cases, each with a home of its own, is one test per case instead, so each case has the whole limit.

The Windows tests job keeps its temp folder where it is:
`src/core/homeMove/handOverCopies.windows.integration.test.ts` needs that folder's short name.
