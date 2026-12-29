# Kept answers, begun marks and places off the main thread

The home writes and syncs a task's kept answers (`calls.jsonl`) and begun marks (`begun.jsonl`) in the thread pool, never on its main thread (`AppendLog.appendAway`, `src/core/storage/appendLog.ts`).
The write waits there as well as the sync, because on macOS a write that makes a file longer waits for any sync under way on that disk, another program's included, for up to seconds.
The home's place in the task's events (`state.json`) is written and synced there too (`PlacedLedger.keepPlace`, `src/core/storage/awayFile.ts`).

- **Read on a thread.**
  A restart loads every task placed on a computer as that computer is heard, and parsing their files on the main thread would hold it for up to a second.
  So a load reads `calls.jsonl` on a thread of its own (`AppendLogThread`), which hands back where each line sits without its answer.
  A conversation's open, its events and every callback wait for that read before they go on (`PlacedLedger.indexed`, `Placed.ledgerRead`).
  The task is not caught up until then (`PlacedSessions.ready`), so words waiting for it stay on its lane, unclaimed.
  A task with no conversation to open again has its lane go on once its own read has ended and the roster is read,
  whichever comes last,
  without waiting for the other tasks' (`PlacedSessions.releaseAhead`).
  A move can commit during the wait, so callbacks and events are judged again after it as at the door (`PlacedRequests.refusalOf`).
- **In order.**
  Each file's lines are written in the order they were asked.
  While a begun mark waits for the disk, the task's callbacks asked after it and its events sent after it wait too, so each starts in the order it came (`PlacedLedger.begin`, `allBegun`).
- **A rewrite takes its turn.**
  Clearing words from outside writes `calls.jsonl` again in place,
  so it runs among the answers' writes and none is written while it runs (`PlacedLedger.rewriteCalls`):
  one written between its last look at the file and its rename would be lost.
  The answers sit elsewhere in the file then, so the next callback has the log thread read it again,
  and callbacks and events that come during that read wait for it, so each still starts in the order it came (`PlacedLedger.indexed`).
  Events need none of those answers, so they never start that read themselves (`PlacedLedger.indexUnderWay`).
- **A place is written over the one before it.**
  One write, always of the same 64 bytes, covers the whole earlier place, so a stop leaves one or the other and never part of each.
  Making a new file and renaming it waits for a sync under way, as a write that makes a file longer does; writing over the file seldom does, so a crash seldom finds the older place.
  A place found older than what that computer has let go of is moved up to it (`place-the-home-lost.md`).
- **What is kept is on the disk first.**
  A place waits for the record's log to be synced (`docs/architecture.md`, "An answer waits for the disk"), since one that outlived a power cut its events did not would have them skipped for good.
  A callback's answer waits for it too: one kept without its change would call a lost change done.
- **Turns' ends share a save.**
  A batch goes on to its next event while a place is saved,
  and places that wait for their turn are saved as the newest one,
  so a long catch-up waits for the disk once or twice and not at every turn in it.
- **A place is saved before it is told.**
  The other computer lets go of each event it is told is kept, so a batch of events is answered only once the place it reached is on the disk (`PlacedRequests.events`, `PlacedLedger.keptOnDisk`).
  A place an earlier run left is synced again before it is told, since that run may have stopped with it only written.
  A place that could not be saved is not told as kept, so the events stay there and go again after a restart here.
  A place taken up from that computer's count stays marked as one (`counted`) until it is in the file too.
- **A folder set aside.**
  An answer or a place still waiting when its folder is set aside, or when its stay ends, goes where the folder went, never into what is kept at the old place next (`PlacedLedger.setAside`, `left`).
- **A quit.**
  The home's quit, and its move to another computer, waits until every answer and place is in its file (`PlacedSessions.answersWritten`).
- **A crash.**
  The home can crash after a callback's change and before its answer is in the file, as it can during the change itself.
  Asked again, that callback gets the begun mark's warning that the change may already be done.
