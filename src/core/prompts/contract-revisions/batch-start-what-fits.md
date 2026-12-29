# Start now takes the changes that already fit

Each approved change is fitted onto the waiting batch as it is approved (INF-19268's approved plan, "Fit on approval"), so a start takes what fits by then.
One not tried yet waits for the next batch, and `project-batch-control` no longer says a start takes the whole line.

Altered sentence, in the action's line:

- Before: "[…] start-now forms the next batch from the whole line without waiting for the gap; […]"
- After: "[…] start-now forms the next batch from the changes in line that already fit without waiting for the gap; […]"

Its home: the action's line (`batchLines`, `src/shared/batchActions.ts`).
The fixed context does not change: the line is served when the action is looked up.
