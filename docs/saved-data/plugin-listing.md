# The listing an added item came by

The migration `src/core/storage/migration-steps/plugin-listing.ts` adds `plugins.listing_json`,
which keeps,
for a runbook or panel added by its public listing (`docs/personal-panels.md`,
"Adding a listed one"),
the listing's id,
the version added,
the author's GitHub login,
GitHub's number for the repository and the folder inside it.
Null on every existing row and on one added by its address or folder.
`PluginRecords` is its only writer; no published view reads it.
Dropping the column reverses it: the item stays, added by its address alone.
The last answer of the public list itself is a file, `cache/listings.json` in the data folder, which only `ListingIndex` writes; deleting it costs one read.
An older build refuses the profile on its migration history (`docs/saved-data-compatibility.md`, "Before services start").
