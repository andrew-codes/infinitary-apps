# Infinitary's own notes

The migration `src/core/storage/migration-steps/card-app-note.ts` adds nullable `cards.app_note`.
It is 1 on a note Infinitary wrote from its own copy: the startup note and the first crewmate's note.
The arrival of such a note makes no notification (`docs/release-notes.md`, "The startup note").
`CardStore` is its only writer.
A note put off until later comes back with the column null, so its return notifies like any card (`docs/card-authoring.md`, "Not until").
Every card saved before it reads with no mark and notifies as before; a startup note still on the stack from an earlier launch is old news at a restart either way.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Undoing the migration drops the column, which no published view reads, and removes its history row; such a note still on the stack is old news at a restart.
