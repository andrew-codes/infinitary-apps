# A window read that takes too long

A `tasks --since` read asks the record process for the window's tasks and for its token use, and each of the two has the process's own limit (docs/task-record.md, "Notes").
One that runs past it is refused alone: the other reads waiting in that process are answered.
The refusal says that a shorter window passes, such as one day at a time (`tooSlow`, `src/core/recordReads/recordReader.ts`).
