# A crewmate hears when its task's priority changes

INF-17214, a part of DOP-520's approved plan: a started task's crewmate was never told that its priority changed, so work it had asked for at the old one, such as a check still waiting its turn, stayed at the old one.
A priority changed with `update_task` now reaches the task's crewmate as one new crewmate wake, `task-priority-changed` (`src/core/orchestrator/priorityNotice.ts`), read between its turns.
Its words are that file's own: the old and the new level, that what still waits its turn may be asked for again at the new one, and that the notice ends no wait and changes no instruction.
They name no check system, runner or project.
Several changes before it is read are one notice, and a change back sends none.
The Firstmate is told one thing new, in `update_task`'s answer when a notice waits: "The app tells its crewmate the new priority."
The turn that reads only the notice leaves the task's check-back, gate and idle episode as they were, and its closing words are no report.
The prompt and the tools are unchanged, so the fixed context does not grow.
