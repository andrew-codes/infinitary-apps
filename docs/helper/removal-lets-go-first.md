# A removal lets go of its own folder first

A run that takes away what Infinitary set up (`docs/helper.md`, "Removed") first lets go of what it holds open in the work folder itself (`letGoOfFolder`, `src/core/helper/cli.ts`).
Today that is the watch on its crash files (`docs/crash-file.md`).
Windows refuses to delete a folder while a program watches one inside it,
the program deleting it included,
so the removal would not finish and the Task Scheduler entry would start the run again every minute.
Anything new the run keeps open in that folder is let go there too.
