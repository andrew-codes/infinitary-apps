# Links for tests that broke in a batch

Each test here failed in a merge batch on a change whose branch check never chose it, since no import leads from the changed file to the test.

`scripts/unit-reach-links.ts` links every file in `src/shared/i18n/messages/en/`, and `scripts/languageSites.json`, to `tests/browser/language-record.test.ts`.
That test draws a task record's five tabs in each language and refuses an entry of `scripts/languageSites.json` nothing needs any more, which words moving into the catalog can leave.

Two rows of `FALLBACKS` (`scripts/affected-journeys.ts`) run on a task branch's request:

- The first-run screen and its join step request `source-start.spec.ts`, whose fresh profile opens on that screen, beside `bedrock-provider.spec.ts` and `follow-along-owner.spec.ts`.
- `src/core/connection/heldAnswers.ts` requests `crash-file.spec.ts`, which fills the heap inside that file's write of an answer.
