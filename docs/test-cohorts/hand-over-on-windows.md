# The hand-over's Windows tests

`src/core/homeMove/handOverCopies.windows.integration.test.ts` runs real git and SQLite over a work service's folder beside a first mate's record, as `src/core/homeMove/workTakeover.test.ts` does.
It runs only on Windows, in the Windows check's tests job (`.github/windows-tests/hand-over-copies.yml`), under Git for Windows.
Its budget is 120 s per case, for a Windows git's start; a case takes about 5 s on hosted Windows.
