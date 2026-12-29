# Automatic on a Mac short on memory

A Mac short on memory takes one Automatic start at a time below critical pressure (`docs/routing.md`, "One task at a time on a Mac short on memory").
`AutomaticPlacement` tells the evaluator who is at work there.

- **Who counts.**
  Every crewmate's turn starting or running counts on the physical computer it runs on (`TaskService.workingDevices`), a task the person sent to a named computer included.
  An Automatic start counts from its choice, by the room it sets aside.
  A start on the runtime default sets none aside, so placement holds it by task until that start has run (`startRan`).
- **Which computer it is.**
  Placement keeps the physical identity each computer last answered with.
  A computer at work that this task does not compare, such as one whose Can take work is off, is read for it too, since it may be another user of the same Mac.
  One in reach that has not said counts for every Mac; one out of reach that never said is left out.
- **Start now.**
  The captain's Start now takes a computer with room outside its work hours before a Mac short on memory inside them.
- **The wait.**
  When some computer's one task is taken, a waiting task says that one task starts at a time while macOS is short on memory (`ONE_TASK_ROOM_WAIT`), a wait for room.
  A task the decision model picked such a Mac for says so too, unless a direction decided the pick, whose wait quotes that direction.
- **What the start says.**
  The saved snapshot carries `oneTask`, and Task Details and Activity say why the start went ahead (`placementReasonSaid`).

`src/core/placed/automaticPlacementOneTask.test.ts` holds who counts, and `tests/e2e/automatic-placement.spec.ts` the starts and their words in the app.
