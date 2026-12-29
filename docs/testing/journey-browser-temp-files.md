# Where a journey's own browser keeps its temporary files

Repo rule: this is how this repository's journeys run, and no app behavior reads it.

A browser a journey opens beside the app,
as the browser door's journeys do (`tests/e2e/browser-door*.spec.ts`),
starts with `chromiumLaunchOptions` or `chromiumTempEnv` (`tests/helpers/browserChromiumTemp.ts`).
On Linux Chromium keeps its shared memory as files in TMPDIR that it unlinks right after making them,
so a process that ends in between leaves one no test made,
and the run's leftover scan would fail a run whose every test passed.
The journeys' global setup (`tests/e2e/globalSetup.ts`) makes that folder in the run's root and removes it before the scan,
as the unit run's does for Vitest's browser (`docs/testing.md`,
"Notes").
