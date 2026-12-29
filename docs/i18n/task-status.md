# A task's status

`taskStatusOf` (`src/shared/taskPresentation.ts`) words a task's status,
such as Backlog or Waiting on you,
and the reason beside it from the catalog,
in the language the process speaks:
the `taskStatusWord*` messages,
the `taskStatus*` reasons and the `taskPosture*` reasons `workPostureLabel` (`src/shared/workPosture.ts`) gives.
Each reads what the phone's matching `phoneTaskFacts*` message says, so a task reads the same on the desktop and the phone.
A reason that is the status word itself, such as a turn's Working, comes from the word's own message, so the reading leaves it out in every language.
The core reads a reading's mark, never its words, so nothing served to a model changes with the language.
A reason the core words before the window reads it,
such as a queued task's start wait (`queueWait.line`) or a finished step's result,
keeps the core's words,
and an answer's wait keeps its English duration (`formatDurationShort`).
