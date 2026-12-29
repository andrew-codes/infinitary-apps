# The repair of a moved home's task folders

A home that moved from an older folder may still name that folder on a task held on another computer (`docs/saved-data-compatibility.md`, "The one-time move").
`repairMovedTaskFolders` (`src/core/folderMove/taskFolders.ts`) rewrites those rows from the move's record when the home next opens.

The repair reads every task's row, so each move is repaired once.
Its transaction also saves the `folder-move-repaired` settings row, which names the repaired move by the time in its record.
A later move has another time and is repaired in its turn, and an older build ignores the row and repairs at each open as before.
The mark is not in `folder-move.json`, because an older build refuses a record with a field it does not know.

A start makes the repair on the database thread (`openDatabaseForStart`, `src/core/storage/db.ts`) and hands out the database only after it.
On a record of 24,000 tasks with none of its pages in the system's file cache, the repair held the main thread for 2 to 4 s at every start (INF-17565).
When that thread fails, the start logs it and repairs on the main thread.

`src/core/folderMove/rewrite.test.ts` checks the repair, its one run per move, the thread it runs on and the failed thread.
