# A stay's holder

The home keeps where each task's stay stands beside its number (`task_execution.stay_state`,
`stay_taker`;
`StayHold`,
`src/shared/workStay.ts`):
open,
ending once a move,
a close or a discard has taken it,
or ended once the task closed.
Only an open stay accepts work.
`TaskService.stays` (`StayHolder`,
`src/core/tasks/stayHolder.ts`) is the one place every door asks,
through one function (`atDoor`,
`src/shared/stayDoors.ts`):
opening or resuming a conversation,
a turn or a steer from the lane,
an account,
model or effort switch,
an order to the working copy (`WorkDevices.ask`),
a heavy run's claim in this computer's line,
and a close.

- **Every actor has a row.**
  One declared table names each actor that passes a door,
  its door,
  and what it does while the stay is ending (`STAY_ACTORS`):
  it queues behind what took the stay and goes on once the stay is open again,
  or it is refused and changes nothing.
  A door's callers name their row, so the typecheck refuses a caller with no row.
  The refusal is typed (`StayRefused`) and its words say what holds the stay and when to ask again;
  an ended stay refuses every actor until a new start of the task opens it again,
  except orders to its working copy (`afterEnd`),
  which are the close's own that save its work home and remove the copy,
  then or at that computer's next contact.
  An open asks its door again just before it registers its crewmate (`CrewSessions.openResumed`),
  since it may have waited for its turn of the main thread and a move sees no crewmate until then;
  one a move overtook there queues or is refused as at the door.
  A queued actor waits in the holder's queue for the task (`KeyedTurns`), and a turn or steer waits saved on the lane, which the lane hold reads from the same door.
- **What takes it.**
  A move takes the open stay at its safe pause,
  just before the conversation is let go,
  and gives a new open stay at its commit (`TaskPlacement.commitComputerMove`),
  or the same stay back when it ends before the commit (`giveStayBack`);
  a restart that finds a move that is not crossing or undoing gives a stay it took back.
  A close also waits for a landed move's steps after its commit, until the task reopened where it landed and the copy it left is retired; every other actor goes on at the commit.
  A close or a discard takes it as it begins,
  waiting first behind a move that holds it,
  and gives it back when the close did not close (`TaskClosing.closeTask`);
  a cancel or a failure that closes the record waits behind a move the same way (`CrewStops.stopOrCancel`,
  `TaskClosing.closeRecord`),
  and so does the close of an attempt a stronger-model retry replaces (`TaskIntake.commission`),
  which waits before the retry is recorded,
  so no sweep starts it meanwhile.
  What tells of a cancel or a failure,
  the first mate's notice included,
  goes out once the record is closed,
  since a close purges every wake queued about its task (`TaskClosing.closeRecord`,
  `closed`).
  Every close of a task's record ends its stay in the same write (`RecordCloses.close`, `endStay`).
  A close lives only in the process that runs it,
  so at launch a stay a close or a discard still holds ends when its task is closed and opens again otherwise (`TaskPlacement.recoverInterruptedCloses`).
  What holds the stay passes only the doors its row marks for it,
  so the move's own working copy orders pass (`StayHolder.asHolder`,
  `holder`),
  and after its commit a close waits even when what the move started,
  such as the crewmate's first turn there,
  asks it;
  a switch,
  a reopen or a turn its steps reach,
  such as through a listener,
  meets the door as any other caller does.
- **An older computer.**
  The doors are the home's,
  so a computer on a build without them keeps its own guards:
  the move still refuses a line claim there while it waits on its work,
  and that computer's line confirmations stay as they are.
