# The freeze recorder

The freeze recorder notices when the app's main thread, which handles the captain's clicks and keys and runs the core, stops answering, and records where it was (INF-2061's plan, built as INF-2066).
Its code is `src/core/freeze/freezeRecorder.ts`,
its watchdog's is `src/core/freeze/watchdog.ts`,
and the threads the watchdog starts are `src/core/freeze/recordWriter.ts`,
`src/core/freeze/systemReader.ts`,
`src/core/freeze/nativeSample.ts` and `src/core/freeze/readyTime.ts`.

## When it runs

It runs in an alpha build and nowhere else, which is the captain's answer on INF-2061: "activate it only in alpha builds".
A run that sets `INFINITARY_FREEZE_RECORDER=1` turns it on too, so the freeze journey can read the record of an unpackaged build ("Before a change merges").
The latency check reads it while the captain types and scrolls on a record the captain's size (`docs/testing.md`, "The latency check").
A stable build and an ordinary development run never start it.

## How it notices a freeze

The main thread beats every 10 ms (`HEARTBEAT_MS`), each beat stamped on the process's monotonic clock (`process.hrtime`), which the main thread and the watchdog on its own worker thread read alike.
It writes each beat's stamp and its speed probe ("The record") to memory the two threads share, and posts the watchdog a message only for a beat that ends a silence near the line, carries a changed window state, or is the run's first.
That message carries `process.threadCpuUsage()`, the other readings of its own beat and of the beat before it, and the steps that ended between them ("The minute pass's steps"), so the watchdog notes the span before a stall from what the main thread took then, however long it rested before (INF-15537's plan, part quiet-heartbeat: a message every beat woke the watchdog a hundred times a second at rest).
The line is 50 ms without a heartbeat (`FREEZE_THRESHOLD_MS`, INF-2078's plan: the stall a person feels while typing or scrolling).
The watchdog looks 5 ms before the main thread's silence would reach it (`ASK_EARLY_MS`) and asks the main thread once for its call path,
through the inspector (`inspector.Session.connectToMainThread()`).
It looks again at the line, and only a silence that reaches it is a stall:
one that ends before it writes nothing, and its answer is dropped.
Asking early keeps the place of a stall that ends just past the line,
since the watchdog's own look comes up to a few milliseconds late on a busy computer:
asked at the line, 36 of an alpha's newest 500 stalls had ended first, 34 of them of 50 to 53 ms (INF-21502).
One question costs the main thread about a quarter of a millisecond.
It hands on the incident's start at the line without waiting for the answer:
a stall just past the line can end within milliseconds (INF-9755,
which found a third of call paths read after their stall had ended while two rewrites of the record went ahead of the request).
When the next heartbeat arrives, it completes the same incident with the processor time the main thread spent during it.
A stall's length is the gap between the stamps of the heartbeat before it and the one that ended it,
so nothing that happens after the watchdog notices the stall counts in it (INF-7493,
which found stalls just past the line recorded 8 to 16 ms too long with a record an alpha user's size and,
whatever its size,
many never recorded).
A gap the watchdog did not see reach the line,
such as one just past it,
is recorded complete when its ending heartbeat arrives,
with no start and the call path it had asked for by then, if any;
a long one can still hold a native sample ("The native sample").
Elapsed times use the monotonic clock; wall time labels the record only.
A gap through which the watchdog itself did not run for 50 ms past its next look's due time is the whole process or computer pausing,
such as for sleep,
and is not recorded;
its sleep until its next look never counts as such a pause.

The watchdog's thread does nothing that can hold it, because a stall that comes and goes while it is held gets no call path.
INF-17252 counted 12 stalls of 250 ms or more lost that way in an hour of an alpha's use,
10.4 seconds in all:
seven began while the watchdog's own write of the record waited on the disk,
and five while it wrote the record or started `sysctl` or `ps`,
which the record cannot tell apart.
So the watchdog starts a thread for each kind of work that can wait,
and only passes messages to it (INF-17299):
one writes the record and the pass record ("The record"),
one reads the system ("The system's memory"),
one reads whether a stalled main thread is ready to run ("The ready time"),
and on a Mac one takes the native sample ("The native sample").
None of them can hold another, so a stuck program start never delays a stall's line, nor a stuck write a sample.

The main thread answers where it is running, the next time V8 lets the inspector in: busy JavaScript answers within milliseconds, and a long built-in call or a wait on a file or another program answers once it returns.
The answer is a short script the main thread runs there (`readCallPath` in the watchdog), which asks V8 for the stack's frames through Node's `getCallSites` and reads each one's function, file, line and column, and nothing else.
It formats no error and leaves the stack limit and format the app set for its own errors untouched, so it names a stall held inside the app's own error formatting too.
It reads the innermost 200 frames, the most `getCallSites` gives.
The watchdog never enables the inspector's debugger.
A debugger pause, which the watchdog once used, read every frame's scopes on the main thread, every name a frame's code can reach, and in the app's bundled main process that held the stall it named about 90 ms longer at the median on hosted Linux (INF-4535).

## At startup

Only a program that starts a core arms the watchdog (`armFreezeRecorder`, `src/main/freezeArming.ts`), and waits until it has started and connected to the main thread (`armWatchdog`).
A run arms it at its entry (`src/main/index.ts`), before it loads the app's own code; a window arms it as it starts its own core (`src/main/app.ts`), before the core's code loads.
A window beside a run, or viewing another computer's first mate, starts no core and runs no recorder, so it arms none.
Reading a call path reads no script, so the code the app loads after arming costs the watchdog nothing.
An armed watchdog sets no timer and watches nothing until a recorder hands it its record, so one that no recorder takes never wakes its program (INF-15562: an untaken one looking every 20 ms woke an alpha's window about 90 times a second at rest).
The recorder takes the armed watchdog when the core starts it (`takeWatchdog`), so a stall from its first heartbeat is named.
A core started with nothing armed, such as one in plain Node, starts a watchdog without waiting, which connects while the recorder already watches.

Electron's creation of the app's first window is one long native call on a slow processor, which the app cannot divide.
So the app's start waits for a timer turn between the core's start and the window's creation (`src/main/app.ts`): the timers that came due while the core started run before the window is made, and the two are separate stalls (INF-2338).
An immediate would not do it: it runs in the same turn as the input that finished the start, with no timer between.
Inside the core's start,
each page of boot recovery's idle sweep waits for such a turn too,
and so does each page of the job ends the last run left (`JobEnds.recoverInTurns`,
`JOB_ENDS_PER_TURN` a page),
which are told oldest first with any end this run sees meanwhile after them;
the conversations they wake begin to open only once the last is told (`CrewWatch.holdJobDeliveries`),
so a crewmate hears all of its ends in one turn.
The quota's first reading, with the gate sweep and cards it moves, waits for the turn after the last page.
So the services started before them, each of those pages and that reading are separate stalls (`afterDueTimers`, INF-15995).
A timer alone would not do it there: a timer set less than a beat after the last heartbeat comes due before the next beat and runs first in the same turn, so each waits for that turn's immediates, which run once every due timer has, the beat included.
The conversations a start opens again,
for finished jobs' ends and for lanes with words waiting,
each begin their open and are taken,
with their next turn begun,
on a turn of the main thread of their own (`onConversationTurn` in `src/core/session/conversationTurns.ts`),
so many of them are many short stretches rather than one stall;
one that opens alone goes through in the turn it was asked in.
A computer coming back spreads its conversations the same way (`docs/helper/computer-back-turns.md`).

## When the core stops

The core's stop,
as the app quits,
stops the recorder and resolves only once each of its writers has ended:
the memory reading being written,
the tally's thread after its last write ("The per-version tally") and the watchdog's thread,
which ends only once the threads it started have.
So nothing the recorder started writes in the app's data folder after the core has stopped (INF-16197, which found a core's stop resolving while both threads still ran, and a check that removed the folder right after it meeting a late file).
A memory reading still being taken is dropped.
A thread the system holds in a file call holds the quit 2 seconds at most (`WRITERS_END_WAIT_MS`), which the stop and the process's end share, after up to 2 more for the tally's last write.

On a Mac the ready thread ("The ready time") uses koffi,
and a thread ended inside koffi aborts the whole process:
Node refuses the exceptions koffi raises on a thread that is ending,
and koffi answers that refusal by aborting (INF-20116,
which found a stop in the thread's first tenth of a second,
while it loads koffi,
end the process).
So the thread goes into koffi only through a gate in memory the threads share (`src/core/freeze/koffiGate.ts`),
and whoever ends it first closes the gate,
which lets it in no more,
and waits until it is out:

- The recorder's stop closes the gate, then terminates the watchdog.
- A watchdog that fails closes it from its own `exit` listener.
- A process that ends with the recorder running closes it from its `exit` listener.

The load takes a few milliseconds and a reading a few microseconds,
so none of them waits for long.
The stop and the process's end give up after the 2 seconds above.
The stop then leaves the thread and its watchdog running,
and a process that ends with the thread still in koffi can abort.
Any other code that uses koffi off a process's main thread needs such a gate too.

## The record

The record is `freezes.jsonl` in the app's data folder (`AppPaths.freezeRecordPath`), read and written only by a thread of its own that the watchdog starts (`src/core/freeze/recordWriter.ts`).
A write the disk holds delays only the lines after it,
which then share the next write,
and the main thread hears of a stall only once its line is written,
so the tally never counts a completed stall that the next start finds unfinished.
It keeps the newest 500 lines (`RECORD_MAX_LINES`) and drops older ones.
Legacy lines remain readable and unchanged.
New lines have an `incidentId` and a `status`: `started`, `completed` or `interrupted`.
The writer atomically replaces a start with its completion under the same identity, retaining one snapshot per incident within the existing line bound.
It keeps each kept line's identity beside it, so a rewrite finds an incident's line without parsing the others.
A rewrite hands the new file each line's own bytes, never the whole record as one text.
At the next recorder start it marks unfinished starts interrupted, recording when it observed the interruption, never inventing an end, duration, processor time or names.
An interrupted line remains interrupted on later starts.
A completed line holds when the stall began, the time between the heartbeat before it and the one that ended it as the main thread stamped them (`wallMs`), the main thread's own processor time in it (`cpuMs`) and one captured JavaScript location, innermost first, each frame with its function name, file name, line and column.
`captureRequestedAt` records when the watchdog asked for the call path and `capturedAt` when it received it, independently of the ending heartbeat.
The same started snapshot is updated as capture facts arrive, so interruption retains observed timing without inventing missing measurements.
Unfinished snapshots retain no JavaScript frames, as in the incident lifecycle's original contract; a native sample stays on them ("The native sample").
An old record, a stall seen only at its end, or a capture never requested or received leaves the corresponding time absent, never inferred.
Each line also notes what the main thread's last heartbeat before the stall said about the windows and its speed (INF-3896, which found the app running the same work 2 to 12 times slower than a timing run and could not tell why).
`window` is `focused` when one of the app's windows had focus, `visible` when one was shown and not minimized, `hidden` when all were hidden or minimized, and `none` with no window; the main thread reads it every tenth heartbeat (`WINDOW_READ_BEATS`), and a process with no windows, such as a computer that runs work, leaves it absent.
`speed` is how long a fixed piece of work, the speed probe (`SPEED_PROBE_ROUNDS`, about 6 microseconds on a Mac's fast core), took the main thread in nanoseconds: `beforeNs` in the heartbeat before the stall, `afterNs` in the heartbeat that ended it, and `fastestNs`, the fastest it ran in this run so far.
A before or after several times the fastest is the main thread running slowly, such as on an efficiency core or while the system throttles the app, rather than doing more work; the main thread's processor time alone cannot tell the two apart.
A start carries the window and the speed before; only a completion has the speed after.
Each line also notes sleep and paging, so a stall right after the computer wakes can be told from the app's own work (INF-4224, which could only infer that a 3-second stall followed the captain's Mac sleeping, and saw the app's resident memory at 539 MB just after it against 930 MB before).
`sleep` is the newest time the computer slept in this run, as the watchdog saw it: `wokeAt`, when its next look found the wall clock had run on past the monotonic clock, which stops while the computer sleeps, and `sleptMs`, by how much.
It is the newest sleep up to the line's writing, however long ago, so a reader compares `wokeAt` with `at`; a clock set by hand reads the same way.
`paging` holds the whole process's page faults between the heartbeat before the stall and the one that ended it, `majorFaults` for pages it waited on the disk for, from a file or swap, and `minorFaults` for the rest, with its resident memory at each (`rssBeforeBytes`, `rssAfterBytes`); resident memory growing across a stall is memory paged back in.
The main thread reads both at each heartbeat, though both are the whole process's, and sends them with the heartbeat that ends a stall; only a completion has `paging`.
Beside it, `waits` holds the whole process's file system reads and voluntary context switches across the same span, so a stall mostly off the processor can be told as a wait on the disk or on something else (INF-12444, which found 32.4 s of alpha.173's 79.5 s of stalls off the processor inside SQLite reads, and could not say what the main thread waited on).
`fileReads` is Node's `fsRead` and `voluntarySwitches` its `voluntaryContextSwitches`, read with the page faults; both count every thread, the watchdog's own included, and each system counts them its own way.
On Linux, `fileReads` are block reads from storage, so a read the file cache serves adds none, and `voluntarySwitches` are every time a thread gave up the processor to wait.
On macOS, `fileReads` count only file system bookkeeping read through the kernel's buffer cache, never a file's contents, so it stays near zero; `voluntarySwitches` count only waits in the kernel's file and pipe layer, such as a read from the disk or a pipe, never a lock, a timer or `Atomics.wait`.
On a Mac, then, many switches in a stall mostly off the processor is the main thread reading from the disk or a pipe, and few is a wait on something else; only a completion has `waits`, and an old line leaves it absent.
A completion also notes `gc` when the main thread collected garbage between the heartbeat before the stall and the one that ended it (INF-4506, which found task closes of 589 to 735 ms in the record that took under 100 ms on a copy of the same saved record, and could not tell whether collections filled the rest).
`ms` is the collections' whole time, `fullMs` the part in full collections (V8's mark-compact), and `count` how many ran.
The main thread reads them from V8's collection profile at each heartbeat and sends them with the heartbeat that ends a stall; their time is part of the stall's `wallMs` and `cpuMs`, never added to it.
A stall with no collection in it, and an old line, leave `gc` absent.
Each line,
started or completed,
also carries `system`,
the watchdog's newest reading of the whole computer's memory ("The system's memory"),
and `scheduling`:
the system's 1-,
5- and 15-minute load averages (`loadAvg`,
on macOS and Linux),
the core process's scheduling `priority` and `nice` (read via `/bin/ps` on macOS and `/proc/self/stat` on Linux,
on the thread that reads the system's memory),
the macOS QoS band matching that priority (`qos`),
and on completed stalls the fraction of the stall's wall time the main thread spent on CPU (`cpuShare`,
0 to 1).
A completed stall also carries `taskWrites`, the count of committed task writes between the heartbeat before the stall and the one that ended it.
`build` preserves the recording computer's existing source identity (version, source commit or unknown, and whether its source is mutable), not the investigating checkout's identity.
It reads that identity from the installed source index alone (`readSelfSourceIdentity`), never checking each indexed file, so reading it at a start reads two small files.
It records no arguments, values or text, and nothing sends it anywhere: Diagnostics sends nothing new.

A line's names can be marked `uncertain`:

- `waited`: the main thread spent under half the stall on its own processor, so it was waiting outside JavaScript, on another program or a file, and the names can be where it went after the wait.
- `late`: the names were read only after the stall had ended, so they name what ran next, or nothing when the main thread was idle.
  The main thread stamps its read on the heartbeats' clock, and a read at or after the stamp of the heartbeat that ended the stall is late, in whichever order the answer and that heartbeat reach the watchdog.

On a computer busy enough to take the processor away from the app, busy code can also fall under half and be marked `waited`; the mark then errs toward doubt, never toward trust.
The line's `ready` tells the two apart ("The ready time").

A stall spent inside one long built-in call, such as one JSON parse, is named at its caller, because the main thread answers only when JavaScript runs again, and the innermost name can be the code the caller ran next.
Every stack is a captured location, not a cause or a duration for any named function, even when processor use is high and capture precedes the ending heartbeat.
The absence of a `waited` or `late` mark establishes no cause.

## The ready time

A stall mostly off the processor is a wait for something,
such as the disk or another program,
or a main thread that could have run and had no processor (INF-17511,
which found such stalls growing with the computer's load and could not tell the two apart).
So a completed line carries `ready`:
`ms`, how long the main thread was ready to run and not running,
`overMs`, how much of the stall that was measured over,
and `samples`, from how many readings.
What is left of `overMs` after `ms` and the processor time is a wait for something else.

As the watchdog notices a stall it tells a thread of its own (`src/core/freeze/readyTime.ts`),
which reads the main thread every 5 ms (`READY_SAMPLE_MS`) until its next heartbeat and wakes for nothing at rest.
Each reading is the main thread's state,
ready or waiting,
and its processor time so far:
macOS answers both through `proc_pidinfo`,
in about 3 microseconds,
and Linux through the thread's `stat` and `schedstat` under `/proc`.
A thread that runs also reads as ready,
so the time it read as ready less its processor time is the time it had no processor.
Nothing of this runs on the main thread,
and the watchdog takes the newest answer from memory the threads share.

`ms` is an estimate:

- The readings begin once the stall is noticed, so the first 50 ms are in `wallMs` and not in `overMs`.
- The state between two readings is taken from the readings at its ends, half and half where they differ.
  A stall of one long wait is off by a few milliseconds, and one of hundreds of short waits, such as on small writes, by up to some tens.
- It says the main thread had no processor, not which program had it.

Where there is no such time, `ready` says why (`unavailable`), never zero:

- `system`: the system gives no such reading.
  Windows gives a thread's state only with every program's at once, too much to ask for every few milliseconds.
- `failed`: the system should answer and did not, such as a Linux kernel built without scheduler counts.
- `missed`: fewer than two readings fell inside the stall, as in one that ended just past the line or that the watchdog saw only at its end.

An old line has no `ready`,
and neither has an unfinished stall,
which has no processor time either.
The tally and the version's summary do not count it.

## The native sample

A stall that waits outside JavaScript answers for its call path only once the wait is over,
so its names are what the main thread did next (INF-16226,
which could not name a 48-second wait from the record).
So on a Mac,
when a stall has gone a second (`NATIVE_SAMPLE_AFTER_MS`) with no JavaScript frame read,
the main thread's native stack is sampled with macOS's own `/usr/bin/sample`,
a stack every 10 ms for a second (`src/core/freeze/nativeSample.ts`,
INF-16244).
Apple signs that program with the right to read another process's stacks, so it reads the signed, hardened app with no entitlement of the app's own and no question to the captain.
It is a program of its own, started with `hostEnv()` from a thread that does nothing else, the sampler's, so it needs nothing from the stuck thread or from the watchdog.
The watchdog does not start it, since starting a program can hold the thread that does ("How it notices a freeze").
The sampler's thread reads the main thread's newest heartbeat from the memory the threads share, and the watchdog puts what it read on the stall that heartbeat began, once it can.
It runs one sample at a time,
so a run of long stalls on a struggling computer never piles samplers on it;
a stall that reaches its second while another's sample is still being named waits its turn,
and has none if it ends first.

Each line,
started or completed,
then carries `nativeRequestedAt`,
when the sample was asked for,
and `native` once it is read:
`samples`,
how many stacks were taken,
and `frames`,
the most sampled call path,
innermost first,
each with its function's `name`,
its `library`,
how many of the stacks it was in and `offset`,
the bytes past the name's start.
The path ends where fewer than half the stacks agree, so a wait is named to its innermost call and busy native work to the last function most of its stacks share.
`nativeRequestedAt` with no `native` is a sample that failed,
was cut off by the app's end,
or whose stall ended before its last stack,
which stops the sampler there:
the stacks are done 1.5 to 3 seconds after the request,
so a stall of about 3 seconds or more is named,
and on a very busy computer one of about 4.
Finding the stacks' names comes after the last stack, so a sample can land after the stall's line was written: it then joins that line, and the tally keeps it without counting the stall again.
A sample that lands during the stall joins its start, so an app force-quit while stuck leaves its native stack behind, unless the write of the record was stuck until then too.

A library that ships without its functions' names,
as Electron's own does,
gives the nearest name it does have,
so an `offset` of thousands of bytes or more means that name is not the function,
only its neighbor;
a function with no name at all reads `???`,
its `offset` counted from its library's start.
The library and offset still place the frame for whoever has that version's symbols.
The frames in the system's libraries, which name what a wait is on, keep their real names.
Taking the stacks pauses the whole app for a moment each, during a stall that already held it.

Linux and Windows have no such program on every computer:
Linux ships none,
and the `ptrace_scope` setting many distributions turn on keeps a child from reading its parent's stacks;
Windows ships none.
There a long stall keeps the JavaScript names, the `waited` and `late` marks and the counts of `waits` alone.

## The minute pass's steps

Most recorded stalls began in the seconds right after the once-a-minute pass over open tasks, and their call paths were spread over hundreds of places, so the record could not say which step of the pass crossed the line (INF-4076).
The recorder now times each step and tags each stall with the step that was running (`src/core/freeze/passSteps.ts`, `PassSteps`).
A step is one pass the ticker runs (`src/core/orchestrator/ticker.ts`),
named as it registered,
such as `idle-ladder`,
`gate-sweep` or `check-watch`,
and five pieces of work that run in turns of their own:
`sweep-release`,
which lets the held board and presentation updates go,
`board-push`,
which builds the task board's push,
`board-send`,
which writes and sends that board on a later turn,
`presentation-refresh`,
each row's posture and place,
and `task-detail`,
each turn of a task record's read for a window or a phone (`TaskProtocol.detailRead`).
A pass that starts async work returns its promise to the ticker, which awaits nothing; only the steps follow it, to see when it settles.
With no recorder, which is every build but an alpha, a step only runs; with one, the step's result, its thrown error and a rejection left unhandled are the same as before.

Each stall's line, started or completed, carries `step` when the main thread was inside a step or a step's promised work was outstanding:

- `running`: the step whose synchronous work the main thread was in when the stall began, with `triggers` naming what set off a `presentation-refresh` or `board-push` run (such as the task event kind, `inbox`, `tick`, `crew-counts`, `presentation-republish`, or `presentation-invalidate:<source>` with who invalidated the presentation: `computer-loads`, `load-line`, `cards`, `projects` or `language`), annotated with `@<step>` when scheduled inside another timed step.
- `unsettled`: the steps whose promises had not settled yet.

The main thread tells the watchdog each time the running step or the unsettled set changes, as a message apart from the heartbeat, so the tag is what the main thread said just before it stopped.
Unsettled work says only that the stall fell while it was outstanding, not that it ran then: several steps' work can be outstanding at once.
A stall seen only at its end carries the step mark as it stood at the heartbeat before it, which names no step running, since a heartbeat runs between steps.

A completed stall's `step` also carries `ran`: every step that ended between the heartbeat before the stall and the one that ended it, added up by name, most time first, each with its runs, its own time (`ms`), its own processor time (`cpuMs`) and any `triggers` recorded on its runs.
A step's own time leaves out the steps run inside it, so a board push inside a turn's end counts once, under the board push.
The main thread keeps each run's own time until its next heartbeat and sends the runs with the heartbeat that ends a stall, so `ran` costs no message of its own and a stall's runs come from the main thread's own order.
Its sum against the stall's `wallMs` is the share of the stall the steps account for; the rest ran in no step (INF-7202 found two thirds of the stall time there, and stalls that looked like several short pieces run back to back).

The pass record is `minute-passes.jsonl` in the app's data folder (`AppPaths.passRecordPath`),
written only by the record's thread,
whose file calls for it are asynchronous,
so a stall's line never waits for the disk to take a pass or a trim.
It keeps at least the newest day of passes (`PASS_RECORD_MAX_LINES`):
the thread appends each pass and,
once the file is a tenth over,
copies the newest day into a new file and puts it in the old one's place.
It holds none of the record in memory and copies in pieces, because a day of passes measured 38 MB on one alpha user's computer and joining it into one text every minute ended the whole app while memory was short (INF-17458, `src/core/freeze/recordFile.ts`).
A crash in a trim leaves the record as it was; a crash in an append can leave part of that one line at the end with no newline after it, which the next run's first pass removes, so a reader takes only lines a newline ends.
Each line is one pass: when it began, the build identity, and every step run from its start to the next pass's start, board pushes and refreshes the crew set off included, each with when it started after the pass began (`startMs`), its synchronous time (`syncMs`), the main thread's own processor time in that (`cpuMs`), any `triggers` that set it off, and, for a step that returned a promise, when it settled after the step started (`workMs`), or `unsettled` when it had not by the next pass.
A pass's line is written when the next pass starts, so a run's last pass is never written.
A step that runs many times a minute is tallied: its runs within the pass are added up per name in the line's `tallied`, each with its runs, synchronous time, processor time and longest run (`maxSyncMs`), instead of listed one by one, and its promise is not followed.
Joining the two records by time shows which step was running at each stall and how long the same step took in minutes without one.

## A task's close

Three recorded stalls of 589 to 735 ms were task closes, and each capture landed under 100 ms into the stall, so the record named none of the slow part (INF-4506).
A task's close (`TaskClosing.closeTask`) runs each of its synchronous parts as a step through the same runner, so a stall in one is tagged with it and each part's time lands in the pass record beside the minute pass's steps:

- `close-stop`: announcing the task's reach, ending its jobs and live state, and starting the crewmate's stop.
- `close-approvals`: removing the task's place in the merge line.
- `close-record`: closing the record and purging its lane and queued wakes in one transaction.
- `close-cards`: retiring its cards, placing the outcome and releasing its kept notes.
- `close-asks`: asking for the first mate's answer check, which runs apart (`answer-check`, "Work outside the pass").
- `close-broadcast`: scheduling the cards' broadcast and asking the presentation pass for the crew counts.
- `close-children`: starting the delivery tasks' closes, such as its review's, which run beside the folder cleanup after it.
- `close-worktree`: starting the working copy's retirement, once the programs holding its folders have ended.
- `close-gates`: the sweep of the rows that waited on the task, on a turn of its own (`takeOwnTurn`), since the board update the close set off is often due by then.

A part the close awaits is timed only to its synchronous start, so the waits between parts, such as for the crewmate's stop, are in no step.
Before its first part a close reads the crewmate's sessions ahead,
a slice at a time (`TaskClosing.readAhead`; `docs/task-record.md`, "A finished task's time, kept"),
so `close-record` parses only what was written since.
A slice is a few milliseconds of parsing and runs in no step.
Then `close-ahead` runs the whole time read once, on a turn of its own, so `close-record` finds the task's events and cards already read.

The parts of a close that take a turn of their own (`close-ahead`, `close-gates`, `answer-check` and `presentation-refresh`) share one line (`src/core/ownTurns.ts`).
A timer and then an immediate each would not keep them apart: timers a busy computer made late fire in one turn, and so do the immediates they set.
Between two of the line's parts the loop runs the timers due by then, the heartbeat among them,
and a part whose turn has already run other work, such as a board push that came due, takes the next one.

## Work outside the pass

INF-7202 found that timed steps covered a third of the stall time outside a memory squeeze, and named the work no step timed.
The same runner times it (`StepRunner`, `CoreServices.step`), so its stalls are tagged and its time lands in the pass record:

- `turn-end`: a crewmate turn's end (`CrewTurns.turnComplete`), and `firstmate-turn-end`, the first mate's (`FirstmateAgent.closeTurn` and the intake's turn end).
  A crewmate turn's end saves its report, its handled guidance, its idle state and its session in one commit, since each commit runs every listener to a task change.
- `answer-check`: the first mate's look at how each of the captain's messages stands after a task's close or a card's answer (`FirstmateAgent.checkAnswersSoon`), once for every change within 120 ms.
  It waits past the board push the same change sets off and runs before the presentation pass,
  so the three hold the main thread apart;
  it and that pass each run on an event-loop turn of its own,
  for when a busy computer makes all three late;
  while the first mate's turn runs,
  that turn's end reads them instead.
  Then it delivers what it queued, such as the one retry for a message left without an answer, so that does not wait for the minute's tick.
- `message:<channel>`, tallied: every message on the app's connections, a window's, a phone's or another computer's, as the core's dispatcher starts answering it; a request queued behind others runs its handler later as `handler:<channel>`, tallied too.
- `watch-rounds`: the look at the run and check watches every 30 seconds between the minute's passes (`CrewWatch.pollRounds`; `docs/forge.md`, "The pace of the watches").
- `settle-facts` and `held-recheck`:
  the watches' work once a look's reads came back, the minute pass's or a `watch-rounds` look's,
  `held-recheck` also the card stack's look at its held cards after a record change (`CardService.recheckAfterChange`),
  and `evidence-record`,
  a check reading's record writes (`ChangeChecks.readWatched`),
  each reading's in an event-loop turn of its own.
- `card-broadcast`, `card-presentation` and `card-order`: the card stack's broadcast timer, its presentation check, and its order check after a task change (`StackOrder`).
- `devices-list`, tallied: the check whether a turn's task writes moved the Settings -> Devices list, with the list's build when they did (`Computers`).
- `crew-task-read`,
  tallied:
  a crewmate's `tasks` read (`CrewToolHooks.queryTasks`),
  each of its synchronous parts a run:
  its start,
  a key read's row,
  built once the task was read ahead (`docs/task-record.md`,
  "What a by-key read reads ahead"),
  each turn of a `timeline` field's read (`docs/task-record.md`,
  "The unified timeline"),
  a list's rows,
  built once the record's thread answers its page,
  and a review window page's rows,
  one row a run (INF-14038,
  which found crew reads holding 44.7 s of an alpha's stalls against 7.9 s in a lab replay of the same reads).
- `crew-conversation-read`, tallied: a crewmate's `conversation` read of a review window (`CrewToolHooks.readConversation`), one run that reads the page of the captain's rounds and marks a reader's card words.
- `load-reading`, `load-line` and `resource-feed`, tallied: keeping each reading of a work computer's declared runs (`ComputerLoads`), this computer's heavy-run line's watch, and the resource feed's rounds and pushes.
- `standby-rescan` and `standby-look-over`: the standby stream's rescan, and, tallied, what the main thread does with each part of what a look over the record found; the walk itself runs on the record's own thread (`docs/devices.md`, "Keeping a copy on another computer").
- `quota-reading` and `quota-snapshot`: keeping an allowance reading as it lands, and each snapshot's push to the rest of the app.
- `catalog-refresh` and `account-liveness`: the model lists' refresh and the daily sign-in sweep.

INF-10149 found half of an alpha run's stall time in no step and its most frequent board push traced only by elimination, which is why these timers run as steps and each presentation invalidation names its source.
Other timers, such as the personal workspace's poll and the resource feed's idle disk reading, run in no step, and a stall's `ran` shows how much time that leaves.

## Waiting to collect an ended program

Whoever starts a program also collects it from the system once it ends, and on a Mac that can wait.
The Mac tells the app that a program is ending before the program can be collected.
Node's libuv then asks for it with a `waitpid` that returns only once it can be.
In between, the ending program still has to finish, which took up to half a second on a busy Mac.
The asking happens on the thread that started the program, so when that is the main thread the whole app waits with it.
On Linux, libuv asks without waiting.

Such a stall's call path is `ChildProcess._handle.onexit` alone, and its `cpuMs` is a few milliseconds however long it was.
INF-19722 read the app's ending programs beside this record: through most or all of such a stall, one git was still ending.

So the programs the app runs many times a minute start on a thread of their own (`src/core/programThread.ts`).
It does nothing else, and the main thread hears each program's end as a message:

- every git the app runs and reads once it ended, except one whose caller asks for its process number as it starts (`onStart`);
- the readings of open files, processes and this computer's hardware and memory: `lsof`, `ps`, `top`, `pgrep`, `ioreg`, `sysctl` and `vm_stat`.

A slow collection there delays the answers of the other programs on that thread, never the window.
That thread also makes the system call that starts each program, which held the main thread about 0.8 ms for each git.
Since the main thread goes on meanwhile,
it can close a port while the new program still holds a copy of it;
the connection waits that out before it listens there again (`docs/connection.md`,
"When and where it listens").

Chromium collects the app's own helper processes the same way, on the app's main thread, whoever asked for their end.
Such a stall is a wait named `(anonymous)` in Electron's `browser_init`, where the helper's exit is told to the app.
So a helper that would end many times a minute is kept instead, such as the one task commands run in (`docs/axi-commands/kept-process.md`).

Two kinds of program still start on the main thread, so the wait stays possible there:

- One that talks both ways while it runs, or whose process number its caller needs at once.
  These are the model clients, crew background commands, hooks and links to other computers.
  The folder watch and the git that streams a project or a large file are here too.
- One that runs once in a while, such as a version check or an installer.

INF-19722 measured what that leaves, over 24 minutes on a busy Mac where the main thread still ran everything.
Of about 44,000 programs it could name, 42,000 were gits: 240 took 50 ms or more to finish ending, the slowest 502 ms.
About 90 were of the two kinds above, and the slowest of those took 24 ms, so none reached the recorder's 50 ms line.
About 2,800 more ended too fast to be named.

It then ran the code from before and after side by side for 11 minutes on that Mac, each starting 33 programs a second under a recorder of its own.
The old code froze 11 times, 1.2 seconds in all, and 8 of those were this wait, 475 ms at worst; the new code never froze.
Both readings leave out 46 seconds in which a test script had filled the Mac's process limit.

## The system's memory

INF-7202 found that 35% of an alpha run's stall time fell in 38 minutes when macOS cut the core's resident memory to a quarter of its footprint, with stalls eleven to eighteen times as frequent at the same workload, and nothing in the records said what the system's memory was doing then.
So a thread the watchdog starts reads the whole computer's memory every 5 seconds (`SYSTEM_READING_MS`) and again as each stall begins (`src/core/freeze/systemReader.ts`),
and each stall line and memory reading carries the newest one as `system`,
with when it was read (`readAt`):

- On macOS,
  one `sysctl` that thread starts with `hostEnv()`:
  `pressure`,
  the kernel's memory pressure level (`normal`,
  `warn` or `critical`),
  `availablePercent`,
  the share of memory it counts as available,
  `compressedBytes`,
  what the memory compressor holds,
  and `swapUsedBytes` and `swapTotalBytes`.
- On Linux, `/proc/meminfo` and `/proc/pressure/memory`: `availablePercent`, MemAvailable over MemTotal, the swap figures, and `pressureStall`, the share of the last ten seconds in which some (`someAvg10`) or all (`fullAvg10`) tasks waited on memory.
- On Windows, nothing; `system` is absent.

A field the system did not answer is absent, never zero.
A stall's start carries the reading before it; its completion carries the newest, usually the one read as it began, and a stall seen only at its end carries the newest before it ended.
The main thread hears each reading and gives the newest to the memory reading, so a memory line has `system` only once that thread has read one, never at a run's first reading.

## The memory reading

Beside the stalls, the recorder reads the main process's own memory at its start and every five minutes after (`MEMORY_READING_MS`, `src/core/freeze/memoryRecorder.ts`), INF-2392's plan after it found the main process holding 9 GB and could not tell from outside the app what held it.
The record is `memory.jsonl` in the app's data folder (`AppPaths.memoryRecordPath`), written by the main thread, one JSON line per reading.
It keeps the newest week of readings (`MEMORY_RECORD_MAX_LINES`) and drops older ones.
The reading needs no watchdog, so it runs even when the watchdog cannot start.
The footprint read has ten seconds to answer (`FOOTPRINT_WAIT_MS`); past that the line is written without a footprint and the next reading runs as usual, so one unanswered read never ends the record (INF-17458).

Each line holds, in bytes:

- `footprintBytes`: the process's physical footprint as the system counts it, compressed and swapped memory included (Electron's private footprint, macOS's `phys_footprint`, what Activity Monitor shows); absent where the host cannot read it, never zero.
- `rssBytes`: resident memory only, which leaves out what the system compressed or swapped.
- `heapTotalBytes` and `heapUsedBytes`: the JavaScript heap, and the live part of it.
- `heapPeakBytes`: the highest heap total since the reading before, from the size of the heap as each collection began, so a swing between two readings still shows; absent where the watchdog, which follows collections, does not run.
- `externalBytes` and `arrayBuffersBytes`: native memory JavaScript objects still hold, such as buffers, and the part of it in array buffers.
- `mallocedBytes`: memory V8 itself allocated outside its heap.

It also holds when it was read, the process id, the process's uptime in seconds, the recording build's source identity and the system's newest memory reading (`system`, "The system's memory").
On a Mac, one more line is taken at once when memory pressure turns critical, at the first critical reading after any other, and at most once every five minutes while pressure flaps (`heardSystem`).
That line alone holds `largestPrograms`:
the ten programs holding the most memory,
largest first,
each with its name as macOS lists it,
cut at 16 characters,
its footprint in bytes,
and the task it belongs to when it is a task's (`src/core/placed/largestPrograms.ts`).
It holds no command line or path, and is left out when macOS does not answer in time (`FOOTPRINT_WAIT_MS` again, at most).
The split (`memorySplit`) reads the JavaScript heap, the native memory JavaScript holds (`externalBytes`), and the native memory nothing in JavaScript holds: the footprint less the other two, unknown when the footprint is.
A growing third part points at native objects the app's code no longer reaches, and a growing second part at buffers it still does.
Beyond those program names it records no values or text, and nothing sends it anywhere.

## The per-version tally

Beside the record, the recorder keeps every stall each installed version had, over every run of it on this computer (INF-3044's plan, the captain's ask that the once-per-version summary "cover all freezses that happened from that app version").
The tally is `freeze-tally.json` in the app's data folder (`AppPaths.freezeTallyPath`, `src/core/freeze/freezeTally.ts`), kept and written only by a worker thread of its own, and the record's 500-line bound does not cut it short.
The main thread only posts each run, minute and stall to it: writing the whole tally on the main thread held it up to 120 ms once the tally reached 8 MB on an efficiency core (INF-10149).
For each version it holds the runs the recorder started, the time those runs were awake on the monotonic clock, which a sleeping computer stops, the completed stalls with their time between heartbeats and processor time in all, the unfinished ones, and every captured location with its count, time, processor time, garbage collection time (`gcMs`), longest stall, first and last seen and how many of its stalls were marked `waited` or `late`.
A location's `gcMs` sums its stalls' `gc` readings and is part of its `stallMs` and `cpuMs`, never added to them; a location kept before it was counted leaves it absent, since its earlier stalls' collections are unknown (INF-14038, which could not tell whether 25.5 s of an alpha's stalls with no captured frames were collections).
A location is the exact captured call path; a stall with no frames captured has a location of its own.
It also keeps the longest completed stall whole, or the newest unfinished one when none completed, as the summary's example.
Beside the locations it keeps the native stacks of the version's sampled stalls ("The native sample"),
each by its incident with when it began and how long it lasted:
at most 20 (`SAMPLED_STALLS_MAX`),
the unfinished ones first,
then the longest.
They are kept by stall and never by location,
since a location's JavaScript names were read after such a wait and one location can hold many different waits,
and the record's 500 lines can be gone in under two hours.
The tally's thread hands the disk each location's own bytes (`replaceRecord`, `src/core/freeze/recordFile.ts`),
because asking for one text of a tally's 13 million characters could end the app while memory was short.
The file still reads as one JSON value.
Each stall counts toward the version in its own build identity, so an unfinished stall recovered at the next start counts for the version that had it.
The tally's thread writes it every minute (`TALLY_WRITE_MS`) and when the recorder stops, which waits up to 2 seconds for that last write (`STOP_WAIT_MS`); a run that is force-quit loses the completed stalls of its last minute from the tally, while its unfinished stall is recovered from the record.

## The first mate's offer

Each completed or recovered interrupted incident is handed to the core and counted in the tally.
When the app first starts on a new version,
the record's thread first recovers the previous runs' unfinished stalls and says so (`{ recovered: true }`);
the recorder then takes every earlier version out of the tally and hands each that had a stall to the core as that version's summary (`onVersionsEnded`).
When one of the captain's projects lives at Infinitary's own source on GitHub (`INFINITARY_SOURCE`, matched by where the project lives, not its name), the first mate hears each summary as a `freeze-recorded` wake, at most once per installed app version through the durable inbox's once-identity.
The wake says how many runs and minutes awake the version had,
how many times the main thread stopped and about how many a minute,
their time and processor time in all and any that never finished,
then its locations, most time first,
each with its count, time, processor time, longest, first and last seen and uncertain marks,
and the longest stall's identity and capture timing.
A summary lists at most 200 locations (`SUMMARY_LOCATIONS_MAX`), those with the most time,
since a saved report that listed all 6,500 of one alpha's took 13.46 million characters (INF-17426).
For the others it keeps how many there were and their stalls, time and processor time (`otherLocations`),
which the wake gives, so nothing of the version's totals is lost.
When the version had sampled stalls, their native stacks follow the locations, one line each with the stall's length, start and incident; a version with none says nothing of them.
A list of locations or of native stacks too long for one message spills whole to a file (`capWithOverflow`), and the wake names it.
Different call paths, restart, acknowledgement or dismissal do not reset that identity; another installed version has its own allowance.
A version that ends while no such project is on the list is taken out of the tally and never summarized, and one kept for days sends nothing until the next version starts.
A wake saved before the tally (one stall, or one run's stalls with its longest) still renders with its old words.
Explicit captain questions are independent of this automatic allowance.
The captain's answer on INF-2061 asked for exactly this: "offer a fix task only if the canonical infinitary github repo is a project in the project list".
The wake gives the facts and leaves the judgment to the first mate: whether investigation is worthwhile, and if so a decision card offering a fix task whose first work is diagnosis.
It first asks the first mate to judge whether a standing direction already says what to do with the app's stalls: when one says to start diagnosis, the first mate starts that fix task with no card and cites the direction, and when an open task already investigates them, it hands that task the wake instead.
The host reads no direction's words; the first mate judges whether one covers the stalls.
A cause remains a hypothesis until measured in the affected context; a targeted repair requires causal before/after evidence with comparable workload and instrumentation.
A later fast lookup in a different process or snapshot neither identifies nor excludes the original cause.
The brief preserves incident/build identity, interval measurements and request/capture timing, explicitly naming missing evidence instead of inventing it.
With no such project the line stays in the record only.

### Replaying misleading attribution

The deterministic incident replay in `src/core/freeze/freezeRecorder.test.ts` renders the production wake from retained INF-2239/INF-2262 facts.
It retains the 324 ms interval, 298 ms processor reading and sampled function-name order; unavailable original fields are explicitly absent or marked not retained.
It checks the captured-location caveat and diagnosis-before-repair guidance without reconstructing the lost raw line or inferring native work as the cause.
It proves the facts and wording served, not a model's subsequent judgment, and uses no account.

## Before a change merges

The freeze journey (`tests/e2e/main-thread-freeze.spec.ts`, INF-2061's plan, built as INF-2068) runs the actual app with the recorder on, on a record the size and shape of the captain's own (`tests/e2e/captainSizedRecord.ts`), each count a reading of the captain's record.
INF-15578's reading of a copy of that record sets its size: 21,205 tasks and 909,810 events; 1,487 live tasks, 79 of them started, 76 of those with a crewmate's folder and a working copy; 3,202 tasks that live work holds through what it was filed from, waits on, builds on, carries on or retries; 11,547 links, 2,932 of them between rows the board shows; 7,240 references; 30 projects; 40 open cards in a push of about 1 MB; and a board of 4,187 rows whose goals hold 7.9 MB and whose delivery facts hold 8.4 MB, four of them a step that runs in the captain's terminal.
On a record of 7,847 tasks with 13 live, every place that reading timed ran 2 to 200 times faster than on the copy, so the journey met almost none of them as stalls.
Earlier readings add the rest: 33 open messages in 13 chains, INF-3896's closed goals, 6,449 answered cards with the offers that carry their words, the change stories, live validation and CI repair records the board's closed rows keep, the earlier work the open cards name, and a heaviest task record of 248 offers.
INF-4224's reading adds what makes each task heavier to read: the work shape a started task carries, delivery evidence on 6,030 tasks, 1,727 required-action offers and the 67 tasks the captain's required actions filed, and its column sizes add the words each task holds: every task's brief, the closed tasks' final reports and the words in the delivery evidence.
Only counts and sizes come from the captain's record; every word is made in the seed, and every row goes through the stores the app writes with.
Only the progress lines,
most of the events,
are written many at once instead,
as the rows the one writer would leave (`seedProgressLines`,
held to it by `tests/helpers/taskDelivery.test.ts`):
one at a time,
they took most of the journey's ten minutes on a slow hosted Linux machine.
The seed prints how long each of its parts took.

Before the app opens the record, the journey times the places the app repeats at rest on a copy of it, so the app opens the record as the seed left it, each the app's own code wired as `services.ts` wires it (`tests/e2e/recordPlaces.ts`): machine ties against one machine's 3,471 open files, a board build and push after one write, the first mate's context, the ready sweep, the closed-task pass a close sets off, and a minute pass.
Its task service keeps settings and project reads for one pass, as the app's does, since without them each task reads its project from the database again.
It runs each place five times and prints the middle and longest run's processor time with what the place did, so a place that grows shows on every run before it reaches its limit.
It fails when a place's middle run reaches that place's own limit (`PLACE_LIMIT_CPU_MS`), set from readings on several Linux check runners and never over the 250 ms line.

With the app open, the journey drives the work that repeats: first mate turns, the task board, typing, and five minute passes with the answer-delivery sweep.
Each first mate turn reads the open messages before it and those that may have moved after it.
It also starts a crewmate and waits for its first report, which comes after its first turn opened: every start-path stall the captain's record held ran in that stretch (INF-2297).
It then starts nine crewmates from one first mate turn while the window takes typing, and finds their nine tasks with one board read per try, so the journey's own reads stay out of the stalls it grades.
It then merges a local-only change whose story declares a required action, with the captain's click on its merge card: on the captain's record that close's step that files the action's task read every task and held the main thread 491 ms (INF-4224).
It reads the merged task's state and the action's task in the window and hands itself only what it checks: Chromium's DevTools layer parses whatever the journey reads from the window as JSON on the main thread, and a whole board of a long-running record held it about 270 ms on Linux, work the app never does for its window.
It fails, naming the call path, on any recorded stall of 250 ms or more of the main thread's own processor time (`cpuMs`).
It grades processor time, never wall time, so a busy test computer that stretches a stall does not fail it.
A slower processor does spend more processor time on the same work: GitHub's three-processor Mac spent about twice the project Mac's, and reached the line on about one batch run in three with no app change, so the full Mac check runs this journey on the project's Mac, and an outside pull request's run, which reaches none of the project's Macs, leaves it to the batch its merge click puts it in (`PROJECT_MAC_JOURNEYS`, `docs/testing.md`, "E2E scheduling and launch diagnostics").
Every run prints and annotates its busiest stall, so a change that brings the app nearer the line shows before it crosses it.
Its words, and a failure's, name the step the stall fell in, what set that step off and the speed probe around it, so a reader tells a slower test computer from more work.
It also prints how many stalls the recorder named and how long their call paths took to arrive once asked for.
That time counts the wait until the main thread next ran JavaScript as well as the read, so a long built-in call or a wait shows there as a long time the read itself did not cost.
The journey chooser selects it for every change that edits the recorder or the main process's own start and clock, and for other main-process changes only through its ordinary rules (`docs/testing.md`, "Journeys on the pull request", rule 11; INF-2486).
A pull request no longer starts journeys, so a crewmate whose change it selects runs it on request before the merge card (`docs/testing.md`, "Journeys on request"), and it runs on Linux in every alpha's check, or in the swept batch it reuses.

A blocked main thread can spend almost no processor time, so `pnpm check` enforces one wait rule in `scripts/main-thread-waits.ts`:

- In `src/main`, `src/core` and `src/shared`, `execSync`, `execFileSync` and `spawnSync` need a reason in `LISTED_WAITS` until the file stops waiting, and every `utilityProcess.fork` goes directly inside `stopsWithoutWaiting`.
- In `src/main` and `src/core`, a change may not raise the total of synchronous `node:fs` references, including callbacks, against its base.
  Use asynchronous I/O or a worker instead.
  The check counts the base's references in its code, so a split that moves references between files adds none, and a change may add a reference in one file while it removes one elsewhere.
  It keeps no per-file list: one written before main or another change in the same batch split a file read out of step once the two were combined (INF-16913).
  `node scripts/main-thread-waits.ts --list` prints each file's count.
  The TypeScript parser skips worker source in strings, not expressions inside templates.

The journey sees only the work it drives, and only stalls of 50 ms or more, the recorder's threshold.

## Not covered

It watches only the app's main thread, not a window's own drawing thread.
It says nothing of a crash; the crash file does (`docs/crash-file.md`).
A wait outside JavaScript names its native frames only on a Mac ("The native sample").
The memory reading reads only the main process, not a window's process, and only where the core runs with its task record; the app running work for another Mac with no window (`docs/helper.md`) takes none.
The packaged build's fuses turn off the inspector's command-line arguments, not an in-process session; the recorder has not yet been run under them.
