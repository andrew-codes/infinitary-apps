# Whether the share service counts open card links

The migration `src/core/storage/migration-steps/card-link-unlimited.ts` adds nullable `card_link_fingerprint.unlimited`: 1 while the share service's newest answer about a new link counted no open links for this first mate, 0 once it counted them (`docs/card-links.md`, "The allowance").
It is null on a row saved before, which reads as counted, so nothing is rewritten.
`CardLinkStore` is its only writer and no published view reads it.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the column and removing the migration's history row undoes it.
The format revision therefore stays at 1.
