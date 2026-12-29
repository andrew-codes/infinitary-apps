# A batch control is answered before its batch forms, and a failed start wakes

A start-now went behind the project's running pass, which can take minutes, and the action's own time limit ended the wait with nothing recorded.
The first mate read a failure and had no way to tell whether the start would still come.

Start-now, pause and resume are now saved and answered at once.
`project-batch-control` says so in its line, no longer says the batch forms "at once", and its read value names a start still under way (`starting`) and the last one that failed (`startFailed`).
Its saved title reads "asked for the next batch of X to start now", since the batch has not formed when it is written.

A start-now the first mate asked for that starts no batch wakes it once, as `batch-start-failed`, with the reason.

Altered sentence, in the action's line:

- Before: "Control a batched project's batches when asked: start-now forms the next batch at once from the whole line; pause holds new batches past the gap until resume or start-now; […]"
- After: "Control a batched project's batches when asked: start-now forms the next batch from the whole line without waiting for the gap; pause holds new batches past the gap until resume or start-now; […]"
- Added: "start-now, pause and resume are saved and answered at once, before the batch forms; a start that fails wakes you."

Their homes: the action's line (`batchLines`, `src/shared/batchActions.ts`) and the wake (`renderBatchStartFailed`, `src/core/orchestrator/noticeWakes.ts`).
The fixed context does not change: the line is served when the action is looked up.
