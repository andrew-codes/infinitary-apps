# A place the home lost

The home keeps its place in the events of each task on another computer (`state.json`), and that computer lets go of every event the home says is kept.
A place that is lost here after that leaves a gap neither side can fill, so the two agree on it as follows.

- **A save that failed.**
  The home says an event is kept only once its place is on the disk (`PlacedRequests.taken`).
  After a save that failed, such as on a full disk, those events stay on that computer, and the next turn's end that is saved covers them too.
  A home that starts again before then takes them again, so every turn since the last saved place is heard once more, and its usage is counted once more, toward a cost limit too.
- **A power cut.**
  The record's log is synced first, then the place is written and synced, and only then is that computer told, so a power cut takes no event it has let go of, and leaves no place ahead of the record.
  A home from before that rule saved its place unsynced, and a drive can lose what it said it kept, so the place found can still be an older one, or none.
  That computer's roster row names the newest event it has let go of (`kept`,
  `roster-kept.md`),
  and a home whose place is before it moves its place there,
  so it is caught up and the task's next message goes (`PlacedSessions.passLetGo`).
  Without that, the home would wait for events nobody holds any more, and every message to the task would wait with it.
- **What was let go of unheard.**
  A turn the home still followed whose end was among those events ends here as one whose end did not arrive.
  While a turn runs there or that computer still has events to send, every report given after the last turn's end in the place found here is given again, since the last may be that turn's.
  With no place left, or none that can be read, that is every report of the stay, those of ended turns included.
  With neither, every such report was an ended turn's and is given to none: given again, it would open a turn whose end never comes, and the next message would wait behind it.
- **The count of tool completions.**
  A power cut can lose the newest of that count too, so the first completion taken after a start is its stream's next whatever the home had counted (`Placed.resumeObservations`).
- **An older computer.**
  One without `roster-kept.md` names none, so there a place lost to a power cut waits until that computer is updated.
