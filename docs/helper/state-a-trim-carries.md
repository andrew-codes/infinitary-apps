# The state a trim carries

A computer that runs work saves each task's `state.json` without syncing it, since a sync per save would cost the outbox's thread its time while many crewmates stream (#740).
A power loss can therefore bring `state.json` back older than the last one saved, or empty, while a trim of the outbox that came after it lasts.
The events that trim took out, such as a turn's start or end, would then be in neither file, and the next run could end a finished turn again or give a prompt an earlier turn's number.

- **The state line.**
  Each rewrite of the outbox, which is synced and moved into place whole, carries the newest state saved as its first line, `{"state":{...}}` (`OutboxWriter`).
  A rewrite with no state saved since the thread started keeps the line it found.
  So whichever of the two files a power loss brings back, the events a trim took out are counted in a state that is on disk, and the line costs no sync of its own.
- **The next run** starts from the newer of `state.json` and that line:
  the later stay,
  then in one stay the higher event number,
  then the higher kept number,
  `state.json` on a tie (`PlacedTasks.recovered`).
  It then counts every event of the outbox past it, so it ends each turn once and gives no prompt an earlier turn's number.
- **The newest event's line.**
  A trim still keeps the newest event's line even when the home keeps it, so the newest event number is never lost with it.
- **Older helpers** read the state line as no event: their reads, their trims and the home move's hand-over of the outbox skip it, and their next rewrite drops it.
