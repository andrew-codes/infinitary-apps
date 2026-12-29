# Task markers

The migration `src/core/storage/migration-steps/task-markers.ts` adds `task_markers`,
the markers each task carries with who set each (`docs/task-record.md`,
"A task's markers");
it starts empty,
so every task carries none.
Each row's `task_id` references its task and goes with it when the task row is deleted.
No existing row changes, and nothing asks the person for a step.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
An export this build writes carries no markers, so a task imports with none.
Dropping the table and removing the migration's history row undoes it; a task's timeline lines about its markers stay as ordinary notes.
