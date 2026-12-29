# A start Windows holds back

Task Scheduler can take the start of the work's task on a Windows PC, answer success and keep the task Queued, with nothing running (#2404).
`schtasks /Run` and `/Query` answer the same then as on a PC where the work runs.
Why Windows queues such a start is not known: the work's task sets no condition that waits for an idle PC, mains power or a network (`workTaskXml`).

## What says the work runs

A run that holds the work folder (`folderHolder`) is the only thing that says the work runs,
at a start and whenever its state is read (`runWorkTask`,
`workTaskState`,
`src/core/helper/windowsHeldTask.ts`).
A start is held back when the task's own numeric state stays 2, Queued, with no instance, through five readings a second apart, since every start is Queued for a moment (`windowsHeldStarts`).
It is read through Task Scheduler's scripting interface, never from the words `schtasks` prints, which follow the system's language, nor from event 325, which Windows logs for healthy starts too.
A task that reads running with no run in the folder yet is a slow start: it answers `starting` and is left alone.

## The keeper

Where the start is held back, the app leaves a keeper: a hidden Windows PowerShell started outside any task (`startOutsideTask`), one at a time for a label by a named mutex (`heldTaskScript`).
It starts the task's own command as this user while the task stays Queued,
starts it again after any end,
never the same program twice in a minute,
and outlives the window and the run that asked for it.
Its note, `held-task.json` in the work folder, is there while it and not Task Scheduler starts the work.
With the note it writes a value named for the label under this user's `Run` key,
so the work starts at their next sign-in while the task may still be Queued;
a run that finds the note leaves a keeper again,
since a sign-out ends the one before.
An Infinitary opened as an administrator starts no run this way, since the run would keep those rights:
its keeper takes no mutex,
so one from an Infinitary opened normally can start the work,
and it ends once it noted that the start is held or found a run.
The launcher that leaves a keeper is given up on after 30 seconds,
since a run that ends to be started again waits for it.

These leave a keeper to the start:

- setting the work up, Try again, Fix it and a resume, once the start reads held back (`startWorkTask`);
- a run that ends to be restarted or updated,
  before it ends,
  and `restartInBackground` before it asks the live run to stop (`startAgainAfter`):
  a start Windows holds back there would leave a PC that worked with no work;
- an update's watcher, once it put the earlier copy back (`windowsWatcherScript`).

## Back to the task

Once Windows runs the task again, the keeper takes its note and the sign-in value away and ends, and the run it started goes on.
The task's own run finds the folder busy and waits for that run's end instead of ending at once, so the task stays running rather than starting a second program every minute (`waitBesideHeldStart`).
It waits for any run that holds the folder, whether or not the keeper's note is still there.
When the folder is let go it ends, and the task's repeat starts the work within a minute.

A pause turns the task off and a removal deletes it; either ends the keeper and takes the sign-in value away, and the run is asked to stop as any run on Windows is.
The request is one file, taken away once read,
so only the run that holds the folder takes it;
one that waits beside it leaves it there and ends when the folder is let go (`watchWorkRunStop`).

## When it still does not start

The window reports the work `not-started`, and its notice and the home's row both say that Windows has not started it, with Try again and Fix it (`docs/view.md`, `docs/devices.md`).
The home never says so by time alone:
a Windows PC whose window found no run once its moment passed reads `not-running` there,
which says that the work has not started yet, with the same Fix it.
The home asks that window to check again when a restart or an update of that PC did not bring its work back.
No row of a Windows PC says macOS holds its work on the local network.
A PC joined by a command, with no window there, tells its own terminal; its home sees only that it is out of reach.

An update whose copy Windows never started, which the keeper's note says, goes back to the earlier copy and is not kept as a copy that does not start, so the home may send it again.

## The first mate's own run

The command the window starts (`docs/run.md`) has no keeper:
a start Windows holds back answers `never-ran`,
as a launchd job that never started does,
the waiting start is ended,
and the window runs its first mate itself.
`start-at-boot` says that Windows has not started it yet.

`windowsHeldTask.test.ts` holds each start against a Task Scheduler that answers success and stays Queued,
and `windowsHeldTask.windows.integration.test.ts` runs the scripts under Windows' own PowerShell.
