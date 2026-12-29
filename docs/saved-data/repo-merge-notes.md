# A repository's merge notes

The migration `src/core/storage/migration-steps/repo-merge-notes.ts` adds the nullable `repos.merge_notes`:
whether work that merges there with no click of the person's leaves a note (`docs/card-authoring.md`,
"Merge notes turned off").
`RepoRegistry.configure` is its only writer; it saves 0 for off and 1 for on.
Every existing row keeps null, which reads on, as every value but 0 does.
A change's merged receipt may carry `quiet: true`,
saved as the merge is recorded while the setting is off (`TaskWriter.mergeWrites`);
a receipt without it,
every one saved before this included,
leaves its note as before.
A quiet note's closing `exit` observation carries `quietMerge: true` beside its `host-withdrawal` reason, and one without it reads as it did.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the column and removing the migration's history row undoes it; the receipts and observations then read without their extra field.
The format revision therefore stays at 1.
