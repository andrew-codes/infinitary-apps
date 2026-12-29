# Say what kept working files a computer could not delete

The answer to `inf:computer:kept-files` adds an optional `refused`: why the first thing that would not go stayed, in the words of the computer that runs work, when something in the files it was asked to delete could not be deleted (`src/shared/keptFiles.ts`; docs/task-retention.md, "Keeping working files longer").
The computer answers once those deletes end, instead of while they run.
The home says it, naming the computer, once the rest has gone: `inf:retention:kept-files:remove` fails with it, and the answer to `inf:retention:kept-files:set` adds an optional `refused`, since the length is saved.
A computer without the change leaves the field out, so its refusals stay in its own log as before, and an older home reads past the field.
An older view reads the answer to `inf:retention:kept-files:set` strictly, so the home leaves `refused` out for a view whose hello lacks this change, and that view shows the saved length and says nothing of what stayed, as before.
