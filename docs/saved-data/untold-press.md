# Untold press index

The optional `task_permissions_untold_press` index,
over the permission rows whose kept asks hold a press on an approval card its asker was not told of (`WriteAsk.untold`),
is installed on opening the current schema,
without a migration version or changed table shape.
It lets a start seek those few rows instead of reading every finished task.
An older build opens the same database, ignores the mark, which it may leave in place, and keeps the index up to date on its own writes.
An ask an older build took carries no mark, so a start tells nothing of it.
