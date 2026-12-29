# iPhone priority for an approved rebuild

When a batch rebuild keeps its approval and needs a fresh iPhone check, dispatch `phone.yml` on the rebuilt branch version with `priority: "urgent"`, regardless of the task's priority.
Keep the inputs that select the required check.
Windows requests still use the task's priority.

If that version already has a lower-priority request for the same selection, read its jobs before sending another request.
Send it again as `urgent` only while it is waiting and none of its phone jobs has started.
Keep the branch, version and all other inputs the same so the workflow replaces the older request.
If any phone job started or the jobs cannot be read, leave the request in place.
Reuse a passing request as usual.

The urgent iPhone queues still wait behind releases, merge batches, main repairs, `main`'s own checks and Mac journeys.
A small check still goes first within its priority, and a running job is never stopped to make room for a more urgent one.
This repo rule moves waiting phone work ahead of lower-priority phone checks without adding capacity, changing what the rebuild must check, or letting it rejoin before those checks pass.
