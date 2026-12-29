# Helpers called while a module loads

A test or module that calls a helper as it loads makes the helper read files for it.
The read recorder (`tests/helpers/readRecorder.ts`) credits those files to the caller,
and records the helper apart, under `calls` in `tests/helpers/readLedger.json`.

The unit test chooser uses `calls` only for a test the ledger names no reads for.
No run records an integration test, so nothing else shows that it calls the same helper.
A test the ledger names is chosen by its own reads, so another test's call does not select it.
A test that holds a helper's assertions without reading the changed file itself keeps a row in `scripts/unit-reach-links.ts`, as the workflow job-name tests do for `ci.yml` and `release.yml`.
