# Which saved outputs the outside-data pass has read

`integrations/outside-reads.json` gains `outputsRead`,
the computers whose tasks' saved outputs were visited once more,
by device id,
this computer's being empty,
and `overflow`,
what the last pass over the first mate's `overflow/` folder left there:
the kinds it looked for,
the moment it covers every change up to,
and for each file it left some words in,
when the earliest of each kind were read (`OutsideReads`;
`docs/task-retention.md`,
"Words from outside").
It holds file names and times, none of the words.
A ledger without them reads as none read, so the next sweep visits those tasks and reads the whole folder once.
An older build ignores both and drops them at its next write, so a newer one reads everything once more.

It gains `wholeReads` too:
conversations that may hold words no hour in the ledger names,
each entry with the moment they are owed from,
until everything read before it is due and each conversation was put in line to be read once more,
whole (`OutsideReads.oweWhole`).
A takeover adds one for the first mate and the tasks open then,
since it starts from a copy.
A ledger without the field was written by an earlier version,
which noted no hour for a refusal that repeats Google's or X's words,
so the first sweep adds one for the first mate and the tasks open at the update.
A ledger this version begins has the field,
empty.
An older build drops it at its next write,
and a newer one then owes that read again from its first sweep.
