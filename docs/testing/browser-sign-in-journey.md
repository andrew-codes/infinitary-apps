# The browser sign-in wait's journey

An edit to `src/core/integrations/browserSignInWait.ts` requests `integrations-google.spec.ts`, which waits on a sign-in and cancels it through the running app.
Rule 14 of `docs/testing.md`, "Journeys on the pull request", reaches the integrations service that holds the wait, and stops one import short of the wait's own file.
The row is in `FALLBACKS` (`scripts/affected-journeys.ts`), and `tests/affected-journeys.test.ts` holds it.
