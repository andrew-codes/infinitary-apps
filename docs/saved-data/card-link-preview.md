# A card link's own preview

The migration `src/core/storage/migration-steps/card-link-preview.ts` adds two things to `firstmate.db` (`docs/card-links.md`, "Preview in posts and chats").
Nullable `card_links.preview` is 1 while the share service holds the link's own preview,
2 while the app does not know whether a preview it sent or removed arrived,
and 0 or null when the service holds none.
`card_link_preview_switch` holds one row once a person moves the switch: 1 for on, 0 for off.
Every link saved before reads as holding none, and a missing row reads as on, so nothing is rewritten.
`CardLinkStore` is the only writer and no published view reads either.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the column and the table, and removing the migration's history row, undoes it.
The format revision therefore stays at 1.
