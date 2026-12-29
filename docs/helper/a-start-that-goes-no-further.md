# A start that goes no further

From taking the work folder's lock to starting the crew job,
a work run's start is one stretch on the main thread.
A system call that never answers there stops every timer in the run,
and the guard beside it (`docs/run.md`, "When the system pauses it") starts only after that stretch,
so nothing else could say where the run is held.

- **Each step names itself first.**
  Each writes its name to the work folder's `work.log` before it runs,
  as `[start] <step>` with the time since the lock,
  up to `dialing-home` (`startSteps`, `src/core/helper/startSteps.ts`).
  In the log of a run that is still going but silent,
  a last line that is a step names the one that holds it.
- **An error is in the log too.**
  Once the command begins,
  `work.log` gets each error the app writes to stderr (`noteToLog`, `src/main/work.ts`),
  since Task Scheduler keeps nothing of stderr:
  one that ends the run,
  and one that nothing catches,
  which can leave the run going without its home.
  An error thrown before that goes to stderr alone (`docs/helper.md`, "What it is").
- **On Windows, a failed installer check keeps the stacks.**
  `docs/windows.md`, "A program that stopped answering", says where and how to read them.
