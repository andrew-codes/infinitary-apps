# What the card stack's owners select

`CardService` (`src/core/orchestrator/cardService.ts`) keeps three owners behind its own methods:
`cardStageView.ts` is the open cards as the stage shows them,
`cardThreadLines.ts` the write of one line on a card's thread,
and `cardBroadcast.ts` the push that paints both.
Only `cardService.ts` imports any of them, so an edit to one selects the unit tests the card stack selects.

Rule 14 of `docs/testing.md`, "Journeys on the pull request", stops one import short of them.
`HOST_CARD_PATHS` and a row of `FALLBACKS` in `scripts/affected-journeys.ts`,
with the `@journey-area` lines of `tests/e2e/cardFixtures.ts` and `tests/e2e/revisions.ts`,
request every journey the card stack requests.
A second row does the same for what the stage view alone imports: `cardProjects.ts`, `sinceSeen.ts` and `taskOrigin.ts`.
`tests/affected-journeys.test.ts` holds both.
