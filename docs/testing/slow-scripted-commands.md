# A scripted crewmate's slow command

A scripted app call, such as a report or a card, reads its command's own answer however slow the computer was.
When the shell moves the command to the background, its receipt is no answer.
The stand-in asks no script about it, and the call carries what the command printed once its end arrives (`slowCommandStep` and `asScripted` in `tests/e2e/scriptedView.ts`).

The app tells a running turn of that end on its tick, and a crewmate between turns at once, in a new turn.
So the stand-in goes by the tick the journey launched with:

- On the app's usual tick it ends the turn without a word, and the script goes on in the turn the end starts.
- Under `SHORT_TICK` (`tests/e2e/launch.ts`) it keeps the turn open, for a few waits at most.
- It never keeps a review's turn open, since that turn hears nothing until it ends.

A message that starts another turn before the end arrives is the script's to answer as ever.
Words it answered with are not said again in the turn the end starts.

A plain report made in a turn that already ended wakes nobody.
A journey that reads the wake such a report sends launches with `SHORT_TICK`, as `unheard-reports.spec.ts` does.

To see a journey under a slow command, add a `sleep` before the wrapper runs in `resources/axi-bin/infinitary-task-axi` on a `tmp/` branch, then request the journey there.
