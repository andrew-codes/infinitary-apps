# Code libraries and binary files on a card

INF-17696, section 3 of INF-17658's plan, which the captain approved with "Approve and build" after asking that tracking a face or motion be done by the card's own code, as a normal website does it.
A card's own inline script could not hold a tracker or a game engine: a body carries at most a small script, and WebAssembly was refused on every card.

A builder is now told that a body may name a classic script file and binary files by path, that a script reads a binary file's bytes with `inf.bytes(src)`, given the `src` the element carries once the card is kept, the 16 MB limit per file inside the card's 64 MB, that WebAssembly runs only in a body naming a binary file with the network, workers and eval still refused, one tested tracker by name and license with the way its engine is handed over, and that an older window or phone draws only the markup.
The first mate reads the same passage in its composition guide, where the line on how it names files now also lists a code library and a binary file.

Homes:

- The passage lives once, in the card contract (`CARD_AUTHORING_PARTS`, `src/core/prompts/cardContract.ts`): a crewmate reads it with the card authoring text, and the first mate only in its composition guide, never in its fixed context.
- The refusals at `emit_card` (`src/core/pi/cardImages.ts`) hold each repair: a module script, a file that is not text, one past 16 MB, a path outside the task's reach.

## Served sentence ledger

- Altered: "Any body may bring its own <style>, classes, <canvas> and an inline <script> (no src), which may add behavior, including inf.action(id, value) for a declared action, and loads nothing."
  Now without "(no src)".
  Dropped: "(no src)", since a script may name a library's file; the next sentence says how.
- Altered: "For you, a picture, demo, sound, font or data file is named by its absolute path in the evidence folder of a task the card names in task_id or related, never a working-copy path; emit_card's files saves one for the captain."
  Now "a picture, demo, sound, font, data file, code library or binary file".
  Kept.
- Added: the passage that opens "A body may name a code library as".

This adds about 385 tokens to a crewmate's instructions and to the first mate's composition guide, and none to the first mate's fixed context.
