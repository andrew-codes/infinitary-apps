# The views upgrade test's budget

`src/core/storage/views.upgrade.bounded.test.ts` upgrades real database files from every saved version, whole and cut short after each step, in one test.
That test's limit is 140 s: five times its fastest run on a Mac, 27 s, rounded up as `docs/test-cohorts.md`, "Budgets", says.
It is not yet measured on Linux.
The file's other cases fit the 5 s default.
