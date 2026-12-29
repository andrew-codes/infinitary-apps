# Copies of task folders followed on computers their tasks left

`integrations/outside-reads.json` may carry `left`,
the copies of task folders on computers their tasks left whose hours and saved files it follows,
each under a key of its own in `hours` and `files`,
`<task>@<when it moved>` (`OutsideReads.followLeft`;
`docs/task-retention.md`,
"Words from outside").
A file without it reads as following none, and the next pass follows each copy the record names (`WorkShape.away_copies`).
An older build finds no task by such a key, so it drops the copy's hours and files, and `left` with its next write.
Back on this build each copy is followed again and read whole once, with the saved files its task still lists.
A file name the older build dropped is not known again, so that file stays on that computer until the copy is removed.
