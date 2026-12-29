# The budget of the saved record copy's tests

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `tests/copy-record.integration.test.ts` | 700 small SQLite files with their logs; on a Mac also `dd` and APFS's count of the bytes no clone shares, read through koffi | 5 s default; 30 s on the 700 copies (Mac 4.6 s) |
