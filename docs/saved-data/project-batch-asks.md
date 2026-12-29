# A project's saved batch controls

A migration adds the nullable `repos.batch_asks_json` column,
empty on every existing project:
the Start now,
Pause and Resume presses still to carry out and why the last Start now failed (`BatchAsks`,
`docs/forge.md`,
"Batch controls");
`RepoRegistry` is its only writer.
It may also carry an optional `repair`,
the task filed as the held batch's repair that no turn at the batch record has put there yet (`docs/forge.md`,
"A held batch");
no migration adds it,
a column saved before it reads as one with no filing waiting,
and an older build ignores it,
so such a repair counts there only once its task declares its fix.
A project's `repos.batch_json` may also carry an optional `pushing`,
the combined batch whose push is under way (`docs/forge.md`,
"A push that is cut");
no migration adds it,
and a record saved before it reads as one with no push under way.
Undoing the migration drops the column, which loses only presses and a filing not yet carried out.
An older build refuses the profile, because its migration history names a migration it does not know ("Before services start").
The format revision stays at 1.
