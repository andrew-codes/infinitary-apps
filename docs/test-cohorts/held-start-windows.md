# The held start's Windows test

`src/core/helper/windowsHeldTask.windows.integration.test.ts` runs the keeper and the update's watcher under Windows' own PowerShell,
for a task Task Scheduler does not hold (`docs/helper/a-start-windows-holds-back.md`).
It runs only on Windows, in the Windows check's tests job (`.github/workflows/windows.yml`).
Each case's budget is 60 s; one takes a few seconds, most of it PowerShell starting.
