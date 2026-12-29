# The record's word index

The tasks tool's word index (`docs/task-record.md`,
"Searching the record by its words") is kept in two places.

The migration `src/core/storage/migration-steps/task-search-index.ts` adds what the record holds for it:
two tables,
`task_search_queue` and `task_search_record`,
and nineteen triggers on the record's own tables that queue each changed row.
Nothing else in the record changes, so undoing the migration drops the two tables and the triggers.

The words are in `task-search.db`,
a file of their own beside `firstmate.db`,
with its own `user_version` (`TASK_SEARCH_FILE_VERSION`):
`task_search_parts`,
the FTS5 table `task_search` with its shadow tables,
`task_search_later` and `task_search_fill`.
`TaskSearchIndex` is their only writer.
The file is made from the record and can be deleted while the app is closed:
the next start makes it and fills it again in steps, and a task not yet filled is found only by its title and goal.
The next start makes a file of any other `user_version` again, so its tables change with no migration, and a read or write that meets damage sets it to 0.
A home move and the copies on other computers do not carry it (`RECORD_ROOTS`).

An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
The format revision stays at 1.
