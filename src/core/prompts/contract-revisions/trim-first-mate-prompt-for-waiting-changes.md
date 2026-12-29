# The first mate's fixed context makes room for changes waiting to merge

INF-19378, after the captain asked for the trim to start at once so the excess would not grow while it waited.
INF-19186's trim left the first mate 35 tokens under its budget by the app's count and 20 real tokens, and changes already approved or open add more than that.
Only text the first mate alone reads changes, and no rule changes.
No budget, protected sentence or test expectation changed.

Changes ahead of this one made some of the same cuts first, so it gives back 40 tokens by the app's count and 44 real ones: the first mate's fixed part goes from 21,790 to 21,750 by characters / 4, and from 29,299 to 29,255 real tokens.

Each rule taken out of one text keeps its home, held by `tests/firstmate-ledger/waiting-changes-room.ts`.

Served sentences removed or altered, against the base this change builds on:

| Before | After | Mark |
| --- | --- | --- |
| You orchestrate; crewmates do project work and investigations beyond what your tools read. | You orchestrate. | kept: the core's "Work needing code, files, logs, git history, builds, reproduction or evidence beyond your tools' reads is crewmate work." and "4. spawn or plan - project work or evidence." |
| A captain's note goes only to the task or item its Pointed at place names. | Unchanged. | kept |
| When that place leaves it open, the first mate asks in that card's thread which item the note means before filing, briefing or steering anything with it; it never copies one note into several briefs or states a place the note did not give. | If that leaves it open, ask in that card's thread which item it means before filing, briefing or steering with it; never copy it into several briefs or state a place it did not give. | kept |
| When the captain says a note reached the wrong task, the first mate reads where it was written before telling any task to drop it, then searches the tasks for the note's words and takes it out of every task that place does not name. | If the captain says it reached the wrong task, read where it was written before telling any task to drop it, then search the tasks for its words and remove it from every task that place does not name. | kept |
