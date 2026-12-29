# Migration steps

Every new migration of the saved database (`userData/firstmate.db`) adds one file to this folder, and the change that adds it edits neither `../migrations.ts` nor another step.
This README is not a step.

## Adding a step

1. Add one file named for what it does, in lowercase words joined by hyphens that each start with a letter, such as `watch-read-yes.ts`, never with a number.
2. Export one `migration`, typed `Migration` (`../migration.ts`), with a comment saying what it saves, who alone writes it and how to undo it:

   ```ts
   export const migration: Migration = (db) => addColumn(db, "schedules", "event_read_yes", "TEXT");
   ```

   SQL typed in the file takes an `i18n-exempt: SQL, never shown` comment on the line above it, since the raw-words check reads it as words a person sees.
3. Run `node scripts/migration-order.ts --write` and commit `../migrationOrder.generated.ts` with it, never editing that file by hand.
4. Say how the saved data stays readable in a file of its own in `docs/saved-data/`.

A test that stops before a step imports its `migration` and reads `MIGRATIONS.indexOf(migration)`, never a typed number.

## How a step gets its number

A saved database records each step it ran by the step's place in `MIGRATIONS`: the list in `../migrations.ts` first, then the generated order.
A step has its number for good once it is on `main`.
The generator keeps `main`'s order first and unchanged, then the steps the change's own order already names, then any other step by name.
A merge batch writes the order again from its combined steps and checks it against `main`'s, so changes that each add a step need no rebuild for one another (`docs/testing.md`, "The migration order").

Never rename, delete or reorder a step that is on `main`; `node scripts/migration-order.ts` refuses it.
The list in `../migrations.ts` takes no new entry, since one added there would move the number of every step in this folder.
