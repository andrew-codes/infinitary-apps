# A card opens plain http to a listed private site

Outside request #660, built on the plan the captain approved (question plain-http, "Yes, for names on your Private sites list"): a card, its thread and a task's record open plain http to a name the captain's Private sites list covers, beside https anywhere and http to loopback and `.localhost` names; a written-out private address stays refused, as in task browsers.

What changed for the first mate:

- The `private-site-allow` line in `app_change`'s integrations area now says a card's plain http link to a listed site opens too. It is read through `app_state`, so the fixed context does not grow.
- The app's own Allow card says a card's plain http link to the site would open in the captain's browser.

What changed for a crewmate (crew only, not the first mate's contract):

- The card authoring text tells a crewmate to link a page its computer serves for the captain's other devices as `http://<name those devices resolve>:<port>/`, listening only where they reach it, to name an unlisted name in its report so the first mate offers the Allow card, and that a bare `name:port` stays words. About 85 tokens of a crewmate's fixed context (characters / 4).

Homes: the action's line in `src/shared/actions.ts`, and one crew-only part of the card authoring text in `src/core/prompts/cardContract.ts`.

Removed or altered served sentences (`node scripts/served-sentences.ts`): none; it lists the two added crew sentences.
