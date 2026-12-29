# A task's checks line

The crew summary and the task record word a task's checks whole in the window's language: the state or the counts, how long they have run or took, and what shows on rest.

- The state and the counts are saved facts worded as `taskFactsOf` reads them (`currentCheckStateSaid`, `currentCheckTally`, `CHECK_SAID`, `RUN_CHECK_SAID`).
  The counts are a `[tally]` that stands as the whole fact, with no message around it.
- How long is one message for each reading, `uiTaskFactsChecksIn`, `uiTaskFactsChecksFor` and `uiTaskFactsChecksAfter` (`src/renderer/src/design/core/checksWords.ts`).
  Each places the state and the time itself, since Korean puts the time first.
  The length has the units of the age beside it (`docs/i18n/short-ages.md`),
  so it has messages of its own,
  `recordLengthUnderMinute` and `recordLengthHoursMinutes`,
  and counts its minutes as a merge card's strip does (`checksLength`,
  `src/shared/checksSpan.ts`).
- The crew summary's row cuts the state's words and never the time, so `checksTimeAround` splits that same message around the state.
- What shows on rest is the strip's own fact, `checksRestSaid` (`docs/i18n/merge-card-strip.md`), and `uiTaskFactsChecksStarted` when the app has not read the checks yet.

The English `checksSpanWords`, `checksRestWords` and `checksDuration` (`src/shared/checksSpan.ts`) serve readers that keep one language.
