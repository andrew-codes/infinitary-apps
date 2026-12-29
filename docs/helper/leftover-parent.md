# Who a leftover's parent is

On Linux a program whose starter ended gets a new parent: the nearest process above it that asked to adopt such programs, otherwise the system's first process.
For a program under the person's own systemd,
that is the person's service manager,
which also runs Infinitary,
so a crewmate that ended a leftover's parent ended the app and every other crewmate's work (outside request #2397).
A group of its own does not change a program's parent.

So each program the app starts through `asTaskProgram` starts under a keeper (`scripts/task-keeper.c`,
`infinitary-keeper` in the app's `load-bin`),
three small processes that each adopt what is left below them:

```
the app
└ front    the process the app started: leads the program's group, ends as the program ends
  └ outer  waits for inner and takes over when inner is killed
    └ inner    the parent of the program and of every leftover
```

- **While the program runs.**
  A signal to its group reaches the program by itself.
  A program the app starts outside a group of its own, a coding client, gets a signal sent to front once, passed on.
  Killing front kills the program, as killing the program did.
- **When the program ends.**
  Front ends at once with the same exit code or signal and waits for no leftover; outer and inner stay while a leftover runs, and end after the last.
  They hold neither the program's folder nor its output, and their command line reads `infinitary-keeper`, so `pgrep -f` and `pkill -f` never find a command that has ended.
- **Asked to stop.**
  A keeper that gets a stop signal ends its leftovers and never the program itself.
  Those still there five seconds later end by force; a program the stop did not reach runs on.
- **Killed outright.**
  The one that is left ends the leftovers at once, before another kill could reach what stands above, and keeps none past the program's end; the program itself runs on.
  Outer and inner lead a process group each, so killing the group of a leftover's parent ends only one of them.
  Only kills that end every keeper before the last one has acted, front included while the program runs, give a leftover the service manager as its parent again.
- **The app's own stops.**
  A job's stop, a task's close and a quit signal the program's group as before, which the keeper is not in.
  A crewmate's stop of its own job also ends each group a leftover of that job leads, since the keeper keeps such a leftover under the job.

It limits a mistake, not an intent: a crewmate can still end the app or the service manager by number, since its commands run in no sandbox (`src/core/pi/bashTool.ts`).
At startup the app runs the keeper once; where it cannot run, or the system refuses a call it needs, the app logs `[task-keeper] off: <why>` and task programs start without it.
A registered stop's own command (`runStop`) does not start under one.
On a Mac a leftover's parent is launchd, which a crewmate's shell may not signal, and Windows gives it no new parent, so no keeper stands there.
