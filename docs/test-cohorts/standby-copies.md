# The budgets of a standby copy's file tests

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/standby/keeperClones.integration.test.ts` | a Mac's own disk: APFS's count of the bytes no clone shares, read through koffi; runs on a Mac only | 5 s default |
| `src/core/standby/keeper.bounded.test.ts` | real files in scratch work folders: 576 full copies after one given up, each a few small files | 60 s for that case (Mac 2.4 s) |
