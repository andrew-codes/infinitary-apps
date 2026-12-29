# A stay's state

The migration `src/core/storage/migration-steps/task-stay-state.ts` adds three nullable columns to `task_execution` (`docs/helper/stay-holder.md`, `docs/helper/move-ending.md`):

- `stay_state`: null for an open stay, or `ending` or `ended`.
- `stay_taker`: `move`, `close` or `discard` while the stay is ending, null otherwise.
- `move_ending_json`: the task's last move's one ending as JSON, null before one was written.

Only `TaskExecutionStore` writes them, through `TaskPlacement`, and no published view reads them.
Every task already there keeps the three null, so it reads as open with no ending.
The migration also adds the partial index `task_execution_taken`, on `stay_taker` over the rows whose stay is ending, which a launch reads to find a close or a discard a quit cut short.
A store whose table lacks the columns reads every stay as open.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the index, then the three columns and the migration's history row undoes it; SQLite refuses to drop a column the index still uses.
The format revision therefore stays at 1.
