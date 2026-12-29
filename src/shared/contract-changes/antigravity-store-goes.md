# The Antigravity program's own store goes with its due words

The Antigravity program keeps a crewmate's conversations in databases of its own, in the task's record on the computer that runs it, and words from outside stayed there past their days and past the person's delete (docs/task-retention.md, "Words from outside").
`inf:session:delete-outside` takes an optional `store`: the home sends it, true when it knows of due words in that store, and the computer then removes the store whole, as it does when the conversation's text holds due words.
Its answer says `storeWent`, and the home lets go of its own session for that conversation, so the next words open a new one that is told what the task was doing.
A home without the change sends no `store`, and the computer leaves the store as it is.
A home waits for the update of a computer without the change when its copy of the task's record holds such a store.
`inf:session:copy` no longer sends the store: a computer without the change still does, and its home keeps that copy until the store goes there or the task closes.
A computer with the change also removes the store when its home asks `inf:session:clean-temp`, and, as its work starts, that of every task closed there.
