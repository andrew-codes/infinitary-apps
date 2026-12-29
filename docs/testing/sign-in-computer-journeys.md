# The computer sign-in journeys' shared fixture

`device-sign-ins.spec.ts` signs a computer that runs work in to its own accounts, and `device-custom-api.spec.ts` uses the home's custom API connections on it.
Both start the home and that computer through `tests/e2e/signInComputer.ts`, and each registers its `closeHomeAndComputer` with its own `test.afterEach`.

The fixture imports the helper's owners, so rule 14 of `docs/testing.md`, "Journeys on the pull request", stops one import short of the modules those owners import.
`SIGN_IN_COMPUTER_PATHS` in `scripts/affected-journeys.ts` lists those modules, and its `FALLBACKS` row requests both journeys for an edit to one.
`tests/affected-journeys.test.ts` holds it.
