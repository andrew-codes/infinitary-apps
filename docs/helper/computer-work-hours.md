# A computer's own work hours

A computer's own work hours (`docs/devices.md`, "Work hours") reach every start the app places, whatever the decision model and with the computer use off.
The app compares the clock with the saved hours itself, so the decision model that picks a computer is given no time and asked nothing about hours.

## A start

Before the computer question, a computer outside its hours is refused for that reason (`outside-hours`) and never offered.
An answer is kept only while the same computers are closed.
A task that hours alone keep off every computer waits for the first to open (`placementHoursWait`).
Start now still starts it at once, and no computer's hours move or pause it there (its hours watch's `startNow`).
Where the app moves it for a wait in line, that computer's hours hold for it again.

## Work already there when the hours end

The captain chose on INF-14670's plan: "Move at its turn's end; pause if no computer may take it" (`src/core/placed/hoursEnd.ts`).
On the shared tick, the sweep (`HoursEnd`) looks at every task the app placed on a computer outside its hours.
It leaves out one the captain named,
kept or moved there,
one started with Start now,
and one whose move for the hours was cancelled (Cancel move,
or `move_task` with `cancel`):
the last two carry `hours_watch.startNow` until the task closes or the app moves it for a wait in line,
which it never does after a cancelled move (`WaitMove.stays`).
A named or kept task that was paused comes back.

A task waits for a safe pause, the move's own (`ComputerMoveEligibility.pauseBlockers`), so no turn is cut and no running heavy run stops (`hoursEndStep`).
Then it moves to the first other computer inside its hours,
in reach,
whose rehearsal takes it (`docs/helper.md`,
"A move's rehearsal"),
through the move path with `ComputerMove.hours`,
at most once a local quarter hour (`hours_watch.moved`).
A computer whose rehearsal refuses is never asked, and a move ignores the destination's room, as a captain's move does.
Before the move lands, the app reads again that the task is not named or kept and that the computer it goes to is still inside its hours (`AppMoveCheck`).
With no such computer,
or while the task cannot move (`moveBlocker`),
it pauses where it is (`hours_watch.paused`):
the lane is held,
so messages wait,
and the first mate is told why if it steers it (`LaneHold` `hours`).
It comes back once its computer's hours open, and moves once another computer inside its hours can take it.
A move under way is left alone until it lands or ends; one that does not finish wakes the first mate with `computer-move-unfinished`, which says the app asks again at the next quarter hour.

A standing direction moves or pauses no work by itself once it runs, one about someone using the computer included.
It is read when a task starts, and when a heavy run waits too long in line, to choose where the task may go (`docs/heavy-runs.md`, "Waiting work that moves").
A record an earlier version paused for a direction's hours comes back at the first look at open hours, with no line.

Activity says which step was taken (`ComputerMove.hours.workHours`, `hours_watch.paused.workHours`):

- "Moves from Mac mini to MacBook Pro at its turn's end: the hours Mac mini takes work the app sends it have ended."
- "Paused on Mac mini until a computer's hours for work the app sends it open.
  Messages to it wait."
- "Continues on Mac mini: its hours for work the app sends it are open again."
