# The crew report files test's budget

`src/core/core.crewReportFiles.test.ts` boots the whole core once and ticks its clock ten times, with the crew report file removal on its worker thread.
Its budget is 60 s, including the boot, as for the other whole-core files in the page's budget table.
