# A journey on the app's quarter hour

The app holds some answers only for the quarter hour they came in,
such as the line on a computer's Settings, Devices row that quotes a direction keeping new work off it for now (`docs/helper.md`, "Which computer a new task starts on").
A journey that reads such an answer fails when a quarter hour turns between its steps.

It launches the app with `movableClockEntry` as its `entry` and calls `startQuarterHour` first in its test (`tests/e2e/appClock.ts`).
The app's wall clock then moves on to the start of its next quarter hour and runs from there at its usual pace.
A test ends by its wall cap, at most 10 minutes after its start (`docs/e2e-contracts.md`, "Waits run on the load clock"), so no quarter hour turns before it does.
The entry sets the clock before the app's code loads, since parts of the app keep `Date.now` itself as they are built and never see one replaced after the launch.
