# The record's attention line

`recordAttentionOf` (`src/shared/recordAttention.ts`) words the line a task record leads its Info tab with,
such as Task failed or Work is paused,
and the guidance under it,
from the catalog's `recordAttention*` messages,
in the language the process speaks.
Each reads what the phone's matching `phoneRecordAttention*` or `phoneRecordParts*` message says, so a record reads the same on the desktop and the phone.

A wait in that line is worded in two places:

- The core words a wait's label,
  such as Waiting for Start,
  Scheduled start or Waiting for your decision (`taskWait*` messages in `src/core/tasks/taskWaits.ts`),
  in the language it speaks,
  as it words a queued task's wait.
  An allowance wait names the provider,
  the plan or the level it waits for,
  such as Claude allowance,
  Hard model allowance or Normal model that reads pictures (`taskWaitAllowance*` and `taskWaitLevelModel*`),
  the level by its own label in that language (`levelWord`).
- `taskWaitText` (`src/shared/taskWaits.ts`) words its next event and when it was recorded from the `taskWaitNext*`,
  `taskWaitDue*` and `taskWaitLine*` messages,
  which read as the phone's `phoneRecordWait*` messages do.

A failed task's problem (`problem`,
`problemOf` in `src/core/tasks/taskDetail.ts`) reads in the language the core speaks where its line is a catalog message,
such as Something went wrong - your first mate is told;
a line the problem rules still type in English stays English.
