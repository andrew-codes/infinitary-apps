# What the public list last said of an added item

The migration `src/core/storage/migration-steps/plugin-listing-state.ts` adds `plugins.listing_state_json`,
which keeps,
for a runbook or panel added by its public listing (`docs/personal-panels.md`,
"Updates and withdrawals"),
the newer version listed,
the last version Activity named,
why the listing was withdrawn,
whether that stopped the item or its owner turned it back on,
and whether the stop's card went up (`listingStateSchema`,
`src/core/plugins/listingState.ts`).
Null on every existing row until the list is next read, and on an item added by its address or folder.
`PluginRecords` is its only writer; no published view reads it.
Dropping the column reverses it: a stopped item serves again until the list is next read.
An older build refuses the profile on its migration history (`docs/saved-data-compatibility.md`, "Before services start").
