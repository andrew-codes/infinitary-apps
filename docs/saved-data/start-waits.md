# A task's waits before its start

A task's `created` event keeps the start policy the task was filed with (`startPolicy`; `docs/task-record.md`,
"Why a task waited to start").
An older build ignores it.
An event saved before has none and none is filled in:
the clock then claims a wait for Start only where a later line shows the task was on request.

A start that queues a task on request keeps a `startAsked` line, which ends that wait.
An older build folds the line under the start in Activity.
A start queued before it was kept is read from the row's date (`start_wait_since.policy`).

`task_time_totals` takes two more lanes, `waiting-on-work` and `waiting-for-start`, with no migration.
Totals kept before stay as they are, with the whole wait under `waiting-in-line`,
so a sum across closes from both sides of the update mixes the two.
An older build publishes the added lanes as two more rows of `v_task_time_v1`.
