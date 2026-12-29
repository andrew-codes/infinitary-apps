# The budgets of the checks on a joined Mac's app update

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/helper/workForUpdate.integration.test.ts` | a real shell runs the command that loads a Mac's work agent again after its app's update, with a script in `launchctl`'s place | 5 s default |
| `src/main/shell.workUpdate.bounded.test.ts` | every way a joined Mac's app update can go, on the real shell, update driver, link and folder lock, with launchd and Squirrel stood in and a real shell running each later start that comes due | 60 s |
