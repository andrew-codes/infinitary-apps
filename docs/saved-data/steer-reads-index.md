# Task event steer reads index

The optional `task_events_steer_reads` index on `(task_id, at, id)` and the length of each steer's `prompts` list,
over the `steered` events,
is installed on opening the current schema,
without a migration version or changed table shape.
It lets the merge question check the captain's words it keeps for a task (`TaskService.transcriptMarks`) without reading each steer's words, which sit before `data_json` in each row.
The marks it reads give the same revision text as the events did, so a kept `captain-words.json` (`captain-words.md`) still reads after the update.
An older build opens the same database, reads the steers as before and keeps the index up to date on its own writes.
