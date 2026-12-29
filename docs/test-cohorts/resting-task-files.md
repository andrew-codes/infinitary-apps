# The budgets of a resting task's file tests

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/tasks/restingTaskFiles.integration.test.ts` | real git in throwaway checkouts at the run's own priority; its sharing cases read APFS's own count of unshared bytes and the system's list of open files, and run on a Mac only | 5 s default |
| `src/core/workspace/sharedFiles.integration.test.ts` | a Mac's own disk and the system's list of open files, read as files are shared while this process has one open or mapped; runs on a Mac only | 5 s default |
| `src/core/workspace/sharedFiles.bounded.test.ts` | a Mac's own disk: every order of a few acts by one or two programs, and of one or two quits, around the sharing of one file, over 3,000 at about 12 ms each; runs on a Mac only | 60 s (Mac slowest case 11.2 s) |
