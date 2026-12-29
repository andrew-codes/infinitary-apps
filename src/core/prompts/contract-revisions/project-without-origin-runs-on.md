# A project with no origin runs on another computer

INF-16186, part B of INF-15297's plan, which the captain approved: a project with no origin can run its tasks on a computer that runs work, as a project with an origin can.
`project-runs-on`, `spawn_crewmate`'s `shape.runs_on_ask` and `update_task`'s `runs_on` take the same values.
The `project-runs-on` line the first mate is told no longer says a project kept on this computer only runs here; it says only the personal workspace does.
The host's refusal list changes too: a project with no origin is no longer refused ("Kept on this computer only, so its tasks run there."), a project setup naming a computer for one is no longer refused ("Pass runsOn null."), and the other refusals keep their words.
The task's working copy there starts at this computer's commit of the project's branch, sent first as only the commits that computer lacks, and its branch comes home to merge in the project's folder here.
A computer on an older version makes the task wait with one feed line naming it, and it starts by itself once the computer is updated.
No tool name, description or parameter changes, and the action line is shorter, so the fixed context does not grow.

The ledger entry that comes with it:

INF-16186. A project with no origin runs on a computer the captain names (`project-runs-on`, `runs_on_ask`, `runs_on`): its history is sent there from this computer, and its merge lands in the project's folder here.
