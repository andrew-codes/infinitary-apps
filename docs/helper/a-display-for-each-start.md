# A display for each start on Linux

Runs of the app often start together on a Linux computer with no screen, and each draws on an Xvfb of its own (`docs/helper.md`, "A display no X server holds").
A start judges, takes over or makes a display's lock only while it has that display's turn.
The turn is the `/tmp/.tX<number>-lock` file, which X servers take turns with too.
It tries the display's abstract socket only once the lock is its own.

Without the turn, two starts could both find an ended run's lock abandoned.
The second would then remove the lock the first had just made (INF-17443).
Trying a socket name binds it for a moment, so a start trying it with no lock could refuse it to another run's Xvfb.

A start waits for no turn and goes on to the next display.
One killed within its turn leaves that number skipped until `/tmp` is cleared.

`src/main/ownDisplay.bounded.test.ts` takes two starts through every order of their steps, either of them killed at any point.
