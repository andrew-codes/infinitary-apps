# A file from outside that cannot be removed

`inf:session:delete-outside` names the files from outside due in a task's hand-over folder,
and a computer that runs work may be unable to remove one,
such as a saved attachment open in another program on Windows.
It replaces the conversation's words all the same and names that file in the answer's `stays`,
so the home keeps it listed and asks again at its next sweep (`SavedOutsideData`,
`docs/task-retention.md`,
"Words from outside").
Once only files are due, the home asks with `filesOnly`:
the computer tries the files and neither reads the conversation nor lets go of it,
so the home sends that order even while a turn runs there or an open there is unanswered.
An order for the conversation's words still waits for both,
and while it waits unsent every file it would have named stays listed.
Both sides need the `outside-files-stay` change.
A home without it takes any answer for a removal,
so for one this computer fails the order at the first file that stays, as a computer without the change does.
