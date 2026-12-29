# A request's reasoning level

The migration `src/core/storage/migration-steps/usage-effort.ts` adds `usage_events.effort`,
which keeps,
per recorded request,
the reasoning level it ran at (`docs/usage.md`,
"What the ledger records").
Null on every existing row, which the usage report sends with no level.
`UsageStore.record` is its only writer; no published view, daily total or cost limit reads it.
Dropping the column reverses it: the report sends no level until a new row names one.
An older build refuses the profile on its migration history (`docs/saved-data-compatibility.md`, "Before services start").
