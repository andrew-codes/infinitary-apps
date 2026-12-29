A computer that runs work replaces a conversation's due words from outside even when a due file in the task's hand-over folder cannot be removed, such as one open in another program (docs/task-retention.md, "Words from outside").
`inf:session:delete-outside` answers an optional `stays`: the names of its `files` it could not remove, which the home keeps listed and asks for again.
It takes an optional `filesOnly`: only `files` are due, so the computer removes them and neither reads the conversation nor lets go of it.
A home sends `filesOnly` only to a computer that lists this change, and asks an older one with the whole order again.
An older computer fails the order at the first file it cannot remove, so that conversation's words wait with the file until it is updated.
An older home takes any answer for a removal, so a computer whose home does not list this change fails the order too.
