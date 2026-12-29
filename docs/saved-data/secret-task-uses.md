# Secrets a task may keep using

Allow for this task is saved in its own file,
`<userData>/secrets/task-uses.json`,
with its digest in the native custody item `task-uses-head` (`docs/secrets.md`,
"Allow for this task"),
so the protected authority record keeps its shape and no migration runs.
Both are absent until the first Allow for this task, and an absent item reads as no allowance.
An older build reads neither: it holds a task's allowance in memory, so every task asks again there after a restart.
Back on this build, an allowance saved before stands only while its task is open and its secret is still at the version and record it names, so a secret replaced on the older build asks again.
An End access pressed on the older build ends only what that build holds in memory, so an allowance this build saved earlier returns with this build until its task closes or the person ends it here.
The older build's Reset Infinitary leaves the `task-uses-head` item, which holds a digest and no secret and matches no file a new home writes.
