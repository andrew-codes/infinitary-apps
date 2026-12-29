# A closed task's line

The task record's closed line,
`Merged 46m ago as pull request #57. The checks passed.`,
is one catalog sentence whose blanks are the close's time and a merge's change (`recordClosedLineOf` in `src/shared/recordAttention.ts`).
The window draws the time as its age and the change as its link wherever the language puts the two blanks.
A German short age ends in a period of its own (`46 Min.`, `docs/i18n/short-ages.md`), so no German sentence ends right after the time.
Both phones word the same line from the same messages (`recordClosedLine…`, `recordClosedWord…`).
The words a close adds beyond its reason are saved as a fact in the close event, and the record's detail carries the fact for only those words (`closing.noteSaid`, `src/core/tasks/closingNote.ts`).
A close message whose words open with its reason, such as `answered - its crewmate reported the answer`, names a second message holding the rest.
What the captain, the crew or a tool wrote, and the note of a close saved before its fact was, show as saved.
