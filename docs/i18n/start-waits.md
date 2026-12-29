# A queued task's start wait

Every start wait `queueWaitOf` words comes from the catalog in the window's language,
its date included (`taskQueueWaitSince`),
so a queued task's line reads in the window's language wherever the task record,
its tile or its row shows it.

- Each wait carries its fact on `queueWait.said`, as a placement wait does (`docs/i18n.md`, "Saved facts"), so the phone words it in its own language (`PhoneTask.QueueWait`),
  with the month and day before the time even on the day itself, as the desktop's line has it.
- A level gate's wait is a message of its own for each level and each cause (`LEVEL_WAITS`), since a level's words take a different form inside each language's sentence.
- A wait on tasks whose keys carry a mark,
  such as `(not started)` or `(dropped)`,
  saves no fact,
  and a failed start's fact fills its wait with the words as the computer worded them,
  since a fact fills its blanks one level deep.
- The first mate's task reader and crew status read the same waits in English (`inLanguage(SOURCE_LANGUAGE, ...)`).
