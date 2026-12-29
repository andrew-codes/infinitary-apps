# The graphics chip's use

On a Mac with an Apple chip a resource reading carries `graphics.busyFraction`,
the share of the graphics chip in use by its driver's own figure (`readGraphicsBusy`, `src/core/placed/macGraphics.ts`).
It is read just after the last process listing of a reading.
Each task's share, and `other`, also carries `graphicsFraction`,
the share of the chip its programs used between the two process readings, at most the whole of it.
A task's Use line names it, and a memory warning leaves it out.

Both are absent on every other computer, on an older one and where the chip does not answer, and a task's share also while one of its programs cannot be measured.
Absent is unknown, never 0, and costs the rest of the reading nothing.
Apple documents none of the driver's values, so each is read only when it has the type expected of it.
One of another type, or a connection that does not tell its program or its time, is a chip that does not answer.
A connection that has drawn nothing yet has an empty list, which is 0.

## The process that reads it

On an Apple chip a signal can overwrite the arguments of a call made through Koffi while they are being loaded,
such as the one macOS sends when a program the process started ends.
A system call given a wrong address ends the process that made it,
which no `catch` stops, and the app starts and ends programs all the time.
So one lasting process makes them (`src/core/placed/graphicsProcess.ts`, "Infinitary Graphics Use" in Activity Monitor),
on the home computer and on a computer that runs work,
and the app only asks it (`GraphicsReader`, `src/core/placed/graphicsReader.ts`).
That process starts no program, so none of its own ends in the middle of a call.
No reading starts a program while that process lives.

- A process that ends in the middle of a read costs that reading's graphics figures, and the next reading starts another.
  Since macOS records each crash and may show it to the person,
  the start after that comes at least a minute after the last,
  and each later one waits twice as long as the one before.
- A reading waits at most 250 ms for the answer, then goes on without it.
  A process silent for 10 seconds is ended.
- A Mac whose chip answers nothing, such as an Intel Mac, has the process ended, and started again only by the same waits.

The process starts with the first reading, so the first readings after the app starts may carry no graphics figures.
Only the resource sampler asks: every other reader of the process table goes without them.

What a run that fills the chip leads to is in `docs/heavy-runs.md`, "A run that fills the graphics chip".
