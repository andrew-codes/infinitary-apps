# A Windows computer's paths

A home on a Mac or Linux reads a path a Windows computer wrote by Windows's own rules, and a Windows home reads a Mac's or a Linux computer's by theirs.
`pathRulesOf` (`src/core/folderMove/pathRules.ts`) tells them apart from the path itself: a drive letter followed by `\` or `/`, or a `\\` network share, is Windows's.

- A card's file kept on a Windows computer is asked for only when the last part of its path, by those rules, is the file's kept name (`CardFileReads`).
- The files command starts a path at a drive or a share as it does at `/` or `~`, so `Studio PC:C:\Users\sam\notes.txt` and `Studio PC:C:/Users/sam/notes.txt` name one file (`splitTarget`).
  A computer whose own name ends in a colon and one letter, such as `lab:b`, is named without the colon, as `labb`, since names compare without punctuation.
- A copy is named by the last part of its path under the rules of the computer it came from (`FileRouter.copy`).
- A job kept running on a Windows computer has its kept folder's own name in its id (`keptJobId`, `src/core/tasks/keptRunning.ts`).

## Tests

- `src/core/files/cardFileSave.test.ts`: a copy kept on a Windows computer saves whole by the path that computer wrote, and one under another name is never asked for.
- `src/core/files/fileRouter.test.ts`: files named by drive, share and home folder copied under their own names, and a bounded check that every computer and path written as one target reads back.
- `src/core/tasks/keptRunning.integration.test.ts`: the id of a job kept on a Windows computer.
