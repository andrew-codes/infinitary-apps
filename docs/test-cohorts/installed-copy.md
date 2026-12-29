# The installed Mac app's own file

This row belongs to the table of budgets in `docs/test-cohorts.md`; the behavior is in `docs/mac-installation.md`, "Opened during an install".

| File | Depends on | Budget |
| --- | --- | --- |
| `src/main/installedCopy.integration.test.ts` | a copy of Node's own program moved away, replaced and deleted as it runs, and the kernel's answer for which file it runs (macOS only) | 5 s default |
