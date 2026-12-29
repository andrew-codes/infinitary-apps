# The crew part of a stopped runbook is not read

INF-17180, part "updates-and-withdrawals" of INF-17153's approved plan, and INF-18617's review finding on it: a runbook whose listing was withdrawn as harmful serves nothing until its owner turns it back on, yet `app_state`'s read `runbooks.crew` still answered its crew sections whole.

- For a stopped runbook, `runbooks.crew` answers one sentence saying it is stopped and that its owner turns it back on in Settings, Runbooks, and none of its text.
- The rule's one home is the read's own description, listed by `area: "reads"`, which gains one sentence: "One stopped as harmful answers only that it is stopped."

A runbook that is only off is read as before.
The fixed part does not grow: the reads are served only when `app_state` is read.

The ledger entry that comes with it:

INF-17180. runbooks.crew answers only that a runbook is stopped while its harmful withdrawal stops it.
