# The Antigravity program's own folders

This build removes the Antigravity program's own folder,
with the conversations in it,
from each closed or set-aside task's record,
from an open task's once words from outside in it are due,
and at `firstmate/antigravity`,
from when the first mate could run on Antigravity (`docs/task-retention.md`,
"The Antigravity program's own conversations").
What went does not come back:
an older build that opens such a task,
or that still seats the first mate on Antigravity,
finds no conversation to reopen and starts a new one.
The app's own record of each conversation stays and reads as before,
and the first mate's saved id (`firstmate-antigravity-session`) stays until Forget removes it.

`userData/integrations/outside-reads.json` gains two fields:
`storeReads`, when the earliest words of each kind a conversation's folder may hold were read,
and `storesOwed`, whether the conversations an earlier version had cleaned were looked for.
An older build reads the file without them and drops them at its next write,
so this build looks once more after a downgrade.
