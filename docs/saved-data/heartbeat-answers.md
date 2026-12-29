# Heartbeat looks and answers

A heartbeat's looks are rows of `inbox_once` that `HeartbeatLooks` alone writes (`src/core/storage/heartbeatLooks.ts`, `noteInspection`).
`heartbeat-inspection` on a row's id is when that row was last shown,
and `heartbeat-inspection:<row id>` on a task's id is when that task's own clock was last shown on it (`docs/automation.md`,
"The standstill clock").
The migration `src/core/storage/migration-steps/heartbeat-answers.ts` adds nullable `inbox_once.answer`: the first mate's last declared wait on a row, as JSON on that row's look (`noteWait`).
A look saved by an earlier build names no row for its task, so it counts as no look, and each row due then is shown once more.
A task's looks go when it closes (`InboxStore.purgeTask`).
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Undoing the migration drops the column, which no published view reads, and removes its history row.
