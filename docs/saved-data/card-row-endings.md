# How a card's row ended

The migration `src/core/storage/migration-steps/card-row-endings.ts` adds nullable `cards.resolved_how` and `cards.resolved_by` beside `chosen_action`: how the card ended and who ended it (`CardRowEnded` in `src/core/storage/cardRowEnding.ts`).
`resolved_how` is one of `chose`, `signed-off`, `settled`, `answer-done`, `note-read`, `author-withdrawal`, `host-withdrawal`, `task-retired` or `duplicate`; `resolved_by` is `captain`, `firstmate`, `crewmate` or `host`.
`CardStore.resolve` is their only writer and saves both with every ending the app records; reopening a card clears them with `chosen_action`.
`chosen_action` keeps the strings it held before: the declared id, its `host:` or `script:` spelling, `close` for a note's Got it or Done, `duplicate`, or the ending's own reason.
Every reader of the row goes by its ending (`rowEnding`), since a card may declare a choice whose id is spelled like one of those, such as `close`, `duplicate` or a withdrawal's reason.
Every existing row keeps both null and reads by its spelling as it did: a declared id is the captain's choice, `close` a note's Got it or Done, `duplicate` a duplicate flag, and a `host:` or `script:` spelling the app's or an agent's choice.
A card that declares `close` reads a saved `close` as that choice, since a card with actions is no note.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the two columns and removing the migration's history row undoes it; the rows then read by their spelling again.
The format revision therefore stays at 1.
