# Copying a running app's saved record

This adds to `docs/testing.md`, "Copying a real record for a lab run".

Copy a running app's saved record (`firstmate.db` and its log) with `pnpm copy:record <folder>` (`scripts/copy-record.ts`), never with `cp -c` or another clone.
A clone shares the live file's disk blocks, so when the app next folds its log into that file, macOS gives each page written a block of its own and holds every read of the file until the writes end.
Two clones of a 6 GB record were each followed within 30 seconds by a freeze of the live app, of 4.3 and 5.8 seconds.
On a lab copy, one read waited 300 to 1,809 ms while the app's own fold ran after a clone, and at most 9 ms after a full copy.
A full copy takes the record's size in free space, so make one, clone that one for each run, and delete them all when the measurement ends.
