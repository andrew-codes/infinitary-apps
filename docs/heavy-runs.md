# Declared heavy runs

The accepted load design (INF-1621 piece 2) puts heavy programs in one admission line on the computer that runs them.
It does not put crewmates in a load queue or change task placement.
The caller runs work directly only when it knows before launch that the whole run needs little CPU and memory.
For heavy or possibly heavy work, the caller judges and declares the entire run's processor and memory needs before launch, independent of process count; the app neither estimates a request nor enforces a running process's use, except that on Linux with a user systemd every task program runs under the crew's memory ceiling ([helper.md](helper.md), "Task programs in groups of their own"), and on Windows every crew shell command does ([windows.md](windows.md), "Task programs under one memory ceiling").
`LoadLine` (`src/core/placed/loadLine.ts`) is the one writer of declarations, admission and saved group ownership on each computer.
It answers each run's claims through `LoadClaims` (`src/core/placed/loadClaims.ts`), which changes the line only through it.
The home owns its local line and each work computer owns its own line.
A task whose commands run in a container declares nothing:
the app counts the container's processors and memory once,
as it starts (`src/core/environments/containerRoom.ts`;
[worker-environments.md](worker-environments.md),
"In the app").
The container keeps its place for as long as it is open,
and the entry says it is a container (`LoadRun.container`).
Once admitted it is no command of the task (`runsNoCommand`),
so it never keeps the task from moving, resting or closing.

## Asking and running

The task's `infinitary-load-axi` command uses the existing task command channel ([AXI commands](axi-commands.md)).
A bare invocation reads only that task's declared runs, with each run's command and folder ("Cancelling a run").
`infinitary-load-axi run --processors <number> --memory-mib <number> -- <program> [arguments]` declares positive processor equivalents and memory in MiB, then waits for admission.
The launcher runs `resources/axi-bin/infinitary-load-run` in `/bin/bash` where there is one and otherwise in the bash on the search path, as on NixOS, and answers `NO_BASH` without starting anything when there is none.
The bare listing reads commands and folders through that wrapper in the same bash, and with no bash it answers with the app's listing alone, without commands and folders.
The launcher starts its waiting child in a native process group before asking, and the app verifies that group's live process identity.
Bash's job control moves that child into its group from both sides of the fork, and on macOS the child's side can lose the race and print `child setpgid (N to N): Operation not permitted` though the group was made (INF-10643).
So the child forks with its error output on `/dev/null` and the caller's on the first descriptor the caller left closed, and takes it back before it prints anything; the program gets the caller's descriptors as they were.
The caller's program and arguments stay in that shell, never crossing the task channel.
The wrapper cannot run inside a protected run with a secret (`docs/secrets.md`, "The crew's pre-check"): such a run starts outside the task's shell, so the wrapper finds no channel, and the crew's check refuses it as `task-command`; a heavy run that needs a secret runs without the wrapper.
After fresh admission the group leader becomes a small native supervisor, which creates the payload once in the same group with inherited input, output, error, environment, arguments and working directory.
The supervisor forwards termination and interrupt signals, waits for the payload and returns its exit status; it never stops a payload for load or a missing receipt.
It exports the inherited hold before payload creation; verified nesting execs in that same group without creating another supervisor or changing its startup charge.
A shell asynchronous payload would inherit ignored interrupt handling, so `scripts/load-supervisor.c` owns fork, signal forwarding and waiting instead.
The build compiles this helper for both Mac chips or the current Linux architecture, following the existing native git-launcher pattern, and ships it outside the archive in `load-bin`; Windows builds none ("On Windows").
Disposable native checks use the same compiled helper.
The waiting wrapper prints line facts on standard error, leaving the admitted program's standard output intact.
They include `waitedMinutes`, the whole minutes since the run joined the line; the wrapper prints the whole answer again only when the rest of it changes, and otherwise one `waitedMinutes` line at each fifth minute, so a long quiet wait still says how long it has waited.
When a run that waited starts, the wrapper prints one `state: running` line naming the whole minutes it waited, counted to its admission, before the program starts, so a crewmate reading the last line never takes a started run for one still waiting; a run admitted at its first claim prints no start line.
When a run's program has started and then ends, however it ends, the outer wrapper prints one last line on standard error after everything the program printed: the run's peak memory as the line measured it beside its declaration, such as `peak memory 3994 MiB measured of 2048 MiB declared (summed resident memory of the run's processes, highest of 41 readings, one every 2 seconds)`.
On a Mac the line reads what the run's programs hold instead, and says so: `(summed memory, graphics and compressed memory included, of the run's processes, …)` ("What a program holds").
The line keeps the most memory each running hold's programs held together from every reading that lists its group,
the same figure measured Use counts,
and how many readings measured it;
the figure is in memory only,
so after a restart a run counts from its first reading,
and its release entry and ended record say so (`countedSinceRestart`,
"The journal").
A run that ended before any reading measured it says `peak memory not measured`, naming its declaration, and never prints a made-up figure.
The wrapper asks with `peak --caller` and its own process number, the run's recorded caller (on Windows the number it named in its claims), the app answers it without a command process, as it answers claims ([AXI commands](axi-commands.md), "The command process"), and the line answers only the asking task's run.
A cancelled run's release keeps the cancel as its reason whichever request or pass sees its group end first.
When the cancel found the run's program still running, the answer's first line is `cancelled: true`, which the wrapper reads and does not print, whichever request or pass sees the group end first ("Cancelling a run").
A run whose group the line finds ended leaves the line in that request rather than at the next pass, so the line prints the figure its release entry writes ("The journal"); a group whose program left processes running is waited for up to `PEAK_WAIT_MS` (5 seconds), then answered with its peak so far, saying the peak may still rise, that the run stays in the line until those processes end, and that `cancel` stops them.
A run that left the line stays readable for `ENDED_KEPT_MS` (2 minutes); a failed request prints nothing, and a nested run prints none, since its outer run's end line covers it.
The line only reports:
it never resizes or refuses a declaration by its peak,
and a running run far past its ask,
or one that fills the graphics chip,
is told to its crewmate ("A run past its ask",
"A run that fills the graphics chip");
the served load words say a later declaration of the same work may use it.
Claim requests bypass the shell's kept-answer mechanism; the waiting wrapper is itself the shell job.
Waiting is cheap, so a long line leaves the processors it waits for (INF-8835): the app answers a claim itself, with no command process ([AXI commands](axi-commands.md), "The command process").
A run's first claim answers at once, so the wrapper shows where it waits.
The line keeps each later claim from a waiting run and answers it at once when that run starts or leaves; the wrapper asks again after the existing two-second cadence.
When the run only changes its place or reason, or `CLAIM_HOLD_MS` (30 seconds) passes, the claim answers in its turn (`src/core/placed/waitAnswers.ts`): such answers come one at a time, a tenth of a second apart, and closer in a line of more than 200 held claims, so the last waits about 20 seconds (`WAIT_ANSWER_SPREAD_MS`) and stays under the channel's one-minute bound.
A change in the line reaches every run behind it, and answered together, their wrappers would all ask again in the same moment, which is more connections than a busy app's queue holds, so other crew commands would be refused (INF-17309).
So the place a waiting wrapper prints can be up to about 20 seconds old in a long line; its start never waits for a turn.
A start is still told only from a fresh identity check made when the claim answers, never from the wait itself.
A claim no readable process table checked, answered with `reason: unavailable`, is not kept: it asks again on the cadence.
A checked caller waiting because the computer's readings are unavailable is kept like any other wait, so its wrapper hears its start from the reading that admits it, not a cadence later (INF-15592).
A claim verifies its caller from the sampler's newest process table when that table is fresh and lists the caller, and lists the process table itself only for a caller the sampler has not seen yet, such as a wrapper that just started.
A claim that reaches its one-minute deadline, or that the app stops answering because the task's key was revoked or the app quits, answers with the typed `CLAIM_UNAVAILABLE` outcome and the same reading cadence.
A transport timeout on a claim carries that outcome too; a first transport timeout has already waited out its bound, and later attempts reuse the last cadence received.
The wrapper keeps the same process group and declaration and asks again, without a limit on how long it can remain queued.
A claim whose connection was refused, reset or cut off before a whole answer came answers `CLAIM_UNREACHED`, and a run whose earlier claim was answered or timed out asks again on the same cadence, or every 2 seconds before it has one, saying once that it lost its connection (INF-17304).
Such a loss is usually short: macOS holds at most 128 connections waiting for a program to take them (`kern.ipc.somaxconn`) and resets the rest, so a moment when the app is busy and many commands ask it loses some of them.
The run keeps its place meanwhile, since its group lives on.
After 150 such claims in a row (`lostLimit` in the wrapper), about five minutes, the app has stayed away and the run ends, saying its program never started; any answer or a timeout, which shows something still listens on the port, starts the count again.
It counts claims rather than time, so a computer's sleep never ends a run.
A run whose very first claim loses its connection has waited for nothing yet, so it ends at once.

A waiting run outlives a computer that cannot start another process for a while, such as when the account's process limit is full (INF-19753).
Every step of the wait starts one: the claim's launcher, the launcher's request and the pause between claims.
Bash ends a script at the statement whose process the system refuses,
with status 128,
or 254 once bash 4 and later has tried again for 15 seconds,
so no line after it runs and only an exit trap still does.
From that trap (`ask_again` in the wrapper) a fresh bash takes the shell's place with `exec`,
which needs no new process and keeps the process number,
birth and group that hold the run's place,
waits out the cadence without starting a process,
and asks again.
When the launcher starts but its request is refused, it answers `CLAIM_UNSTARTED`, and the wrapper asks again on the same cadence.
The wrapper says once for each such spell that this computer cannot start another process, that the run keeps waiting and that its program has not started.
Nothing counts these claims, so a spell of any length only lengthens the wait, and `lostLimit` never sees one, since no request left.
The program still starts only on a fresh running answer: a start refused between that answer and the program, such as the read of the wrapper's parent on a Mac, asks for that answer again.
An exit trap would make bash hold a hangup or termination signal until its request ends,
and lose one that comes during the `exec`,
so the wrapper gives those two back their own effect and each still ends the waiting shell at once.
When the supervisor's turn comes to start the program and the system refuses, it says so once and tries again every 2 seconds until it can or a signal ends it.
On Windows the wrapper ends instead,
saying its program never started:
an `exec` there makes a new Windows process,
which the app reads as the run's end;
a `CLAIM_UNSTARTED` answer still asks again there.
The outer wrapper's own starts, before the run asks for its place, are not covered: refused there, the command ends at once with nothing in the line.

The wrapper waits inside the caller's shell command, so a shell that stops a command after a time limit counts the wait against it.
The served words tell a Claude or Pi crewmate to start a heavy run as a background command with the longest limit its shell allows (`CREWMATE_LOAD_LINE`).
Messages then reach it while the run waits and runs, and the run's end wakes it.
The words come before the start because a Claude crewmate reads nothing a run prints while that command holds its turn.
An Antigravity crewmate is told only to give the run the longest limit (`ANTIGRAVITY_LOAD_LINE`): the captain wants no harness change there, since one can get a person's account banned.
A Pi crewmate's background commands have no time limit.
A Claude crewmate's client counts a command's own limit from its start and stops the whole process tree when it passes, so every Claude coding session raises the longest limit a command may ask for to 3 days ([Claude client](claude-client.md), "The crewmate on Claude").
A run started in the foreground leaves the turn free after two minutes there and keeps the rest of that limit, on a client from 2.1.354.
A lost claim reply may finish on the host later, but neither that reply nor a remembered admission starts the program: the wrapper still requires its own fresh successful admission answer.
Admission recovery applies only before payload creation, never to a payload launch or another command's effects; invalid requests, revoked keys and owner refusals still end the waiting wrapper at once, a key whose file is gone among them, so a task's close, the app's quit and its next open after a crash each end it.
An app quit ends every waiting wrapper this way: the quit stops the crewmate's command, and each open gives the task channel new keys and a new port, so a run that waited keeps only its place ("A whole group's lifetime").
If a later process-table reading is unavailable, a previously verified caller with the same task, group and declaration keeps waiting in its existing place instead of treating the missing reading as proof it ended.
The reply grants no execution until a fresh reading verifies the caller, even if capacity has already admitted its saved hold; that reservation remains counted in the meantime, for at most `UNCOLLECTED_MS` (below).
Any other claim on an unavailable reading, a first claim, a changed declaration or a nested claim, answers a wait with no hold and the reading cadence: the reading proves nothing about the caller, so the wrapper asks again and nothing is held or started until a readable table checks it.
A process-table read can run out its time limit while the computer is busy, such as while simulators boot.
A caller absent from a readable table, and a changed declaration or an unverified nested claim on a readable one, still refuse.

The line saves an admission before the run's wrapper hears it, so a wrapper whose claims stop reaching the app, such as behind a task command channel that no longer answers, would keep its declaration counted for as long as its group lives (INF-9225).
A running hold that no verified claim collects within `UNCOLLECTED_MS` (two minutes) of its admission lapses: it goes back to waiting in its place and reserves nothing.
A lapsed run counts neither as running nor as ahead of any run, so the runs behind it are judged without it; it reads `reason: unavailable`, and the journal records the lapse.
Its wrapper's next verified claim brings it back into the line where it was, and a claim the line cannot check leaves it lapsed.
A hold whose wrapper may have been told to start never lapses: one a claim answered running, and one restored running after a restart, which a lost reply may have reached.
The lapse is in memory only, so after a restart a lapsed hold is an ordinary waiting run.

A nested wrapper carries `INFINITARY_LOAD_HOLD` and reuses the outer declaration only when the app verifies the same task and process group.
A nested demand larger than the outer declaration refuses before starting its program, naming both declarations and the processors and MiB the outer run must declare at least.
A command that takes its own place in the line, as some projects' checks do, therefore rides any outer declaration around it, so the wrapper starts one its project lists at once, with no hold ("A listed command").
A disconnected or revoked command cannot start a new program; a living, already admitted group keeps its memory growth reservation and any unconfirmed processor startup charge.
An app restart refuses the old command keys, but restores the reservations of living groups before admitting new work, and keeps the place of each run the restart ended, waiting or started ("A whole group's lifetime").

## Whose group it is

A run takes a place in the line only when its process group is the asking task's (`src/core/placed/groupOwners.ts`).
The app reads that from the process table and what it keeps itself,
never from the claim:
starting at the program the claim names and going up through its parents,
the nearest one that the app started for a task (`ProcessRoots`),
that is in a crewmate shell's group (`ShellGroups`,
kept until the task closes) or that is in a run already in the line says whose it is.
So a run whose kept shell has ended is still its task's, and so is one that a run's own program starts.
Any other group is refused, with nothing held and nothing started: another task's, one the person started, the app's own, and the system's first process, which leads group 1.
A run in a session that left the task's shell,
as tmux and setsid do,
reads the same as a program of the person's own once the program that started it has ended,
so it is refused too,
and the refusal says to start it from the task's own shell.
A run left behind with `&` or nohup is refused the same way once its shell has ended when the app never kept that shell:

- an Antigravity crewmate's on a Mac or Linux, since its program starts its shells itself and names none to the app;
- a Claude crewmate's whose shell did not tell the app its number,
  because it could not in time or because the person's own Claude setup names a `CLAUDE_CODE_SHELL_PREFIX` ([AXI commands](axi-commands.md),
  "Never the crew's").

While such a shell lives, its run is still found through the crewmate's program above it.
On Windows,
where Git Bash leaves no parents to go up through,
a run needs its shell's job,
so a Claude crewmate's run from such a shell is refused while the shell lives too,
and so is any run whose shell got a number whose earlier job still holds a program ("On Windows").
There the check comes before the app makes the claiming program lead a job.
The line saves on the hold that its group was shown to be its task's (`owned`), since after a restart nothing the app keeps leads to a group that lived through it.

A signal to group 1 is a signal to every program of the user, so no signal of the line ever goes there (`stopLoadGroup`), nor to a group holding the app or a program above it.
A saved hold on group 1 leaves the line as the app opens,
and one on a group holding the app or a program above it at the first process table:
with no signal,
with no place kept,
and with its reason in the journal ("The journal").
It keeps no ended run, since its task never waited for it or ran it, so the task's Timeline gets no time from it.
A hold saved by a version before `owned` counts as shown once its own wrapper's launch receipt was verified ("Launch receipts").
A launch the line read from the process table, as every Windows one is, shows nothing about whose program it is.
A hold with neither keeps its reservation until its group ends, since it may be a real run that outlived the update.
Until then the line refuses to cancel it, sends no quiet-run, over-ask or graphics notice about it and counts no program's use as its task's.
So on Windows a run that outlived the update to this version cannot be cancelled by its id until it ends.

## A listed command

A project lists the commands that take their own place in the line in its `.infinitary/settings.json`, as `ownPlaceCommands`: each the program and its leading arguments, such as `pnpm check:changed` ([Project files](project-files.md), "Settings").
Before the wrapper starts its waiting child, it asks the app with the hidden `own` verb, which the app answers itself, with no command process, as it answers claims.
The app reads the settings file at the top of the working copy around the wrapper's folder, the nearest folder holding `.git`, as checked out there, since the listed commands are that checkout's own scripts; no file, a faulty one, or no working copy lists none.
Each listed command comes back as its words joined by single spaces, and the wrapper compares them with the leading words of its program and arguments in its own shell, so the program still never crosses the task channel.
A program whose leading words match one starts at once in the caller's shell, with no claim, hold or end line, after one `state: started at once with no hold` line on standard error naming the listed command.
Waiting first would gain nothing: the command asks the line for its own needs once it starts, and a hold around it would only make it wait for the wrapper's declaration and then ride that one.
A program that matches none, a shell chain such as `bash -c`, and every program under an app that answers no list wait in the line as before.
A listed command whose own place-taking breaks therefore runs unheld; listing it is the project's word that it asks for itself.

## Launch receipts

After creating the payload, the supervisor starts a same-group receipt worker with no caller streams.
The receipt names only task-bound hold, supervisor PID and durable birth identity, plus payload PID and birth identity; the command, arguments and environment stay local.
LoadLine verifies live group membership and both identities, rejects exited payloads, and saves the launch identity before acknowledging it.
Receipt birth stamps use Linux start ticks or a targeted UTC Mac reading, independent of the payload shell's timezone; existing saved group birth fields keep their original format.
Repeated exact receipts are idempotent; a different payload, changed identity, ended hold, revoked grant or failed store cannot clear a startup charge.
The native supervisor retains an exited payload's PID until receipt pursuit stops, preventing reuse during that handoff.
An interrupted receipt operation returns `RECEIPT_UNAVAILABLE`, separate from `CLAIM_UNAVAILABLE`.
A receipt whose connection was refused,
reset or cut off returns `RECEIPT_UNREACHED`,
as a claim's returns `CLAIM_UNREACHED`,
and the worker asks again every 2 seconds,
since such a loss fails at once and brings no cadence (INF-17308).
Without its receipt a run's declared processors would count against the line until it ends, on top of its measured use.
After 150 lost receipts in a row (`lostLimit`,
the same as a waiting run's claims) the worker stops asking and the charge stays until the run ends;
a timeout or an interrupted answer starts the count again,
and a refused key or receipt ends the asking at once.
Only that receipt repeats after launch, never admission or payload creation.
The worker stops on payload exit and cancels its pending transport or cadence wait; an unverified short-lived payload leaves the startup charge while its group remains.
Both operations carry stable operation identities and clear the shell cap and shell ID, avoiding unrelated kept answers without changing command or transport bounds.
A timeout is an unknown outcome, not evidence that the host did nothing.
Windows starts no supervisor and sends no receipt; the line takes a run's launch from its own process table there instead ("On Windows").

## When the scheduler is off

Each computer that runs work has a switch, System resource scheduler, on its row in Settings → Devices ([Devices](devices.md), "While it works"), and the line waits runs their turn only while it is on.
It is off unless someone turned it on: many people found a line that held their crew's runs, on by default, confusing.
The first mate's computer keeps every computer's switch, its own included, in `load/scheduler.json` beside its saved holds (`SchedulerSwitches`, `src/core/placed/schedulerSwitches.ts`), and sends a work computer's in each `inf:computer:load` order as `scheduler`; a work computer whose home sends none keeps its line on.
With it off, the line admits every claim at its first claim, journals the admission with the basis `scheduler-off`, and runs no capacity, pressure, disk-floor or too-big check, so no run waits, no claim is refused as too big and no large-ask warning comes; the line's answer and a task's read say `scheduler: "off"`.
A run still keeps its id,
its cancel,
its peak line,
its release entry and its kept record,
so the task's Timeline still counts it as Checks,
and a quiet run's or a waiting run's wake never comes,
since none waits;
a run past its ask still wakes its crewmate,
which needs no waiting run.
The crew's memory warnings, the Mac's disk-floor pause of a whole computer's work, Linux and Windows crew memory ceilings and placement are not the line, and stay as they are.
Turning it off while runs wait there asks first, naming how many ([Devices](devices.md), "While it works"); each waiting run then starts at its next claim, and every running run keeps going.
The first mate's card for it says the same count, and its press answers the question (`device-scheduler`).
Turning it on is immediate: the runs already going count against the room, and the next claim waits its turn as before.
Neither ever stops, pauses or re-queues a running run.
A crewmate is served the line's instruction (`CREWMATE_LOAD_LINE`,
or `ANTIGRAVITY_LOAD_LINE` on Antigravity) and the load wrapper's words in the secrets line only where the switch is on,
read when its conversation starts;
the load command stays in every shell,
so a background job keeps its cancel line,
and its bare help says when that computer's scheduler is off.
A work computer whose Infinitary does not read the switch (`load-scheduler.md`) keeps its line on, so while its switch reads off the home grants its tasks no load command.

The update that brought the switch turned it off on every computer whose line held nothing then, and kept it on, recorded as set, on one that held a run (the captain's pick, "Off at the update, except a computer whose line holds runs then").
The first mate's computer decides its own at its first open of that version from its saved holds and restart places (`LoadLine.holdsRun`), and each work computer's from that computer's first answer to the updated home's load order, which says `holds` when that line holds a run or a restart place.
Until it decides, the home sends that computer no `scheduler`, so its line stays as it was.
A computer added later starts off.

## Capacity and pressure

Admission consumes the existing completed resource sample, not another CPU sampling loop.
A task's container asks for a reading while it waits and the line has none recent enough (`src/core/environments/containerRoom.ts`), since its task is not yet the crew work that keeps readings coming.
The observation's age starts before sampling and must remain within the existing freshness allowance.
Missing or stale readings admit nothing.
The shared `resourceCapacity` owner retains the existing placement margins: 80 percent of observed idle processor capacity, and available memory minus the greater of 512 MiB or 10 percent of installed memory.
With no admitted run, the first waiting request starts when its memory declaration is at most installed memory less that same memory margin, regardless of processor load or today's available memory (INF-1685 and INF-2165, direction A).
It still needs a fresh reading with a memory figure and normal pressure.
Where task programs run under the crew's memory ceiling, in groups of their own on Linux or in the crew job on Windows, the most is the lower of that and the crew's memory ceiling, which every task's programs share, and the room for a run beside others is never more than the ceiling less what the running runs hold, each the larger of its declaration and its use (`crewCeiling`, `src/core/crewGroups.ts`); a recorded override still passes it.
A claim that declares more memory than that, read from a fresh reading, can never start, so the line refuses it at once with words naming the most it may declare in MiB, unless a recorded override passes its task (INF-6381).
A waiting run that can never fit, such as one saved before this rule or claimed without a fresh reading, leaves the line at the next fresh reading, and its next claim is refused.
Further requests need 80 percent of whole-computer observed idle processors, minus the full processor declarations of admitted starts not yet covered by a qualifying aggregate interval.
There is no admitted-group CPU add-back or persistent maximum-of-declared-and-measured charge after coverage.
Each admission spends and durably saves its startup declaration before answering, including repeated claims, observation callbacks, timer passes and reconsideration.
The sampler supplies the actual aggregate CPU interval endpoints and sampler lifetime locally, independently of its process window and the callback's request-start time.
An interval must begin strictly after the host verifies launch; a larger sample number, a reused endpoint or a process-window duration is not sufficient.
A receipt verifies launch when the line saves it; on Windows the reading whose table first shows the program does, so the next reading, which begins where that one ended, does not cover it and the one after does.
Duplicate, out-of-order or retired-lifetime intervals cannot advance coverage or refresh capacity.
A new sampler lifetime requires new coverage; missing per-group CPU counters alone do not defeat trustworthy aggregate readings.
Until coverage the full startup declaration remains, even when aggregate use already includes some startup work.
A covered living group still counts as admitted for the no-admitted-run exception.
Later processor bursts may slow running work; admission neither predicts them nor stops existing work.
Memory counts each admitted run once (INF-2165).
The available-memory reading already lacks a running group's resident memory, so the line adds that measured resident memory back to the headroom and then reserves the larger of the run's declared and resident memory.
Resident memory comes from the same process-table reading and needs no processor window.
A run with no measured memory reserves its declaration with nothing added back.
This arithmetic keeps resident memory where the line reads what programs hold too, since resident memory is the figure the available-memory reading lacks.
Memory a run uses outside its own processes' resident memory,
such as a local model server running in another process group,
compressed memory or memory the graphics chip filled,
is in the reading but not in the group's measurement (INF-7518).
So the line remembers, when it first sees each run running with a readable process table, the memory counted as used outside every held group, and credits growth in that figure back to running runs, each up to its declaration less its resident memory.
Runs take that credit newest first, each only from growth since its own start that newer runs did not take, so no growth is credited twice; without a process table there is no credit.
Growth from programs outside the line can be taken for a run's declared memory, but never beyond the declarations of the runs running.
This memory starts again at a restart: a restored run's credit counts from its first reading after it.
On Windows, a WSL 2 machine's file cache sits in its `vmmemWSL` program's working set, which Windows' available memory counts as used, so a run working inside WSL would count its memory once in that figure and again in its declaration.
So while the line holds a run, the one memory figure (`memoryUsedBytes`) counts as available the part of that working set beyond what Linux inside uses, up to Linux's own available memory and never past installed memory; a run's real use then shows up as growth in Linux's used memory, which the growth credit above counts once.
A reading that has the machine's working set but not yet Linux's figures, such as the first one after the line fills, takes no baseline and gives no credit, so a baseline never keeps the machine's cache as used; growth before the first reading with Linux's figures is not credited.
This is admission accounting, not a prediction or a promise of physical isolation.
Waiting runs start by their task's priority, then the run whose task holds the least memory, then in arrival order (INF-10591, INF-11418): 0 urgent, 1 high, 2 normal, 3 low, as the task record keeps it ([Task graph](task-graph.md)).
An approved change's owed rebuild is the one exception:
while a kept merge approval on the task waits for a rebuild the batch line asked for ([Where the project lives](forge.md), "A change rebuilt on an open batch"),
the task's waiting runs rank after urgent runs and before high ones, whatever its own priority (INF-19640's approved plan),
because such a rebuild takes minutes to make and spent hours behind other runs.
The place starts when the crewmate is told to rebuild,
or when the change is left out with nothing ahead of it to wait for,
and ends when the repair is declared, one of unknown effect included, or the approval ends, and an urgent task keeps its own place.
`rebuildOwed` (`src/core/batches/crewTells.ts`) reads the told state from the batch record and `owesRebuild` (`src/core/orchestrator/owedRebuild.ts`) reads it for the version the approval covers;
`lineLevel` (`src/core/placed/loadOrder.ts`) turns it and the priority into the one rank every rule below reads.
A task holds,
for each of its running runs,
the larger of the run's declaration and the 90th percentile of the memory readings ("What a program holds") the line took since the run started,
and nothing for a run whose program exited (INF-11418,
the captain's "P90 of all memory usage reads so far").
A reading with no process table adds nothing; before a run's tenth reading its highest reading counts, and from then until its twentieth its second highest, so once it has ten readings no single high reading sets its holding; the readings live in memory, so after a restart a run counts its declaration until its first reading.
So among runs of one rank, a task with nothing running goes ahead of a task already running runs, and a task alone in the line still takes all the free room (INF-11418).
The line reads each task's priority and owed rebuild on every pass,
from the home's task record on the home and from the home's `inf:computer:load` order on a computer that runs work,
and a task it knows nothing about is normal (2).
A pass reads each task's priority,
owed rebuild and override at most once however many of its runs wait,
and the list of tasks moving off the computer once however many tasks wait (INF-17248),
and every held claim told of one change reads the same snapshot,
so a pass costs in proportion to the tasks in line,
not their runs times the claims held (INF-16412).
So a run of a more urgent task that joins later waits ahead of runs that joined before it,
and a task whose priority changes moves its waiting runs at the next pass;
the home reconsiders its own line and sends each computer's order again at once when a priority in a line changes or a rebuild there becomes owed or ends.
Priority orders only waiting runs: a running run is never stopped, paused or put back in line, whatever the priorities of the runs behind it.
The saved holds keep their shape and their arrival order; the order by priority and holding is worked out on each pass and never saved.
The first in line is the most urgent waiting run whose task holds the least, and of those the one that joined first, and it alone has the no-admitted-run exception below.
Runs pass it with one bounded exception (INF-9271, the captain's 5 minutes).
While the run first in line does not fit,
a later run of the same rank that fits the measured room beside the running runs may start ahead of it,
during the first `PASSING_WINDOW_MS` (5 minutes) after that run became first in line.
A less urgent run never passes it (INF-10591, the captain's "only runs of its own priority pass it, for 5 minutes as now"), and neither does a run whose task holds more than the first in line's task, counting the runs that pass starts (INF-11418).
After the window nothing passes until the first in line starts; a run that ranks before it, more urgent or of a task holding less, can still join ahead of it and become first.
A passing run never starts through the no-admitted-run exception, which belongs to the first in line.
A first in line that a run ranking before it puts back, by joining, by its task's priority rising or by holdings changing, keeps the window time it used, and its window goes on from there once it is first again.
The window lives in memory: after a restart every run that could have been first in line counts as past its window, so a restart never lengthens its wait.
A restored line knows declarations but not the measured memory or exited programs the line ranked by before,
so within each rank that is each task's first saved waiting run,
in arrival order,
up to and including the first of a task with nothing running,
which held nothing and so ranked ahead of every later run.
A computer that runs work reads priorities and owed rebuilds only from its home's order,
so until the first order after it starts every run there ranks as normal;
that first order applies the same restart rule again with the ranks it names,
picking among the saved runs even if they have started or left since,
so a run that only became first after the restart keeps its window.
A macOS warning or critical pressure reading suspends new admissions, passing ones included; normal pressure and fresh capacity allow the same line to advance.
A disk under the floor holds a task's new runs too ("A disk filling", "The line holds new runs on a low disk").
The resource-pressure Activity and first-mate wake carry the [file change service footprint](fseventsd.md) separately from what tasks hold when the Mac reports it.
Each memory warning is one thing with an ID: memory, the computer, and when the warning began on the home's clock (`memory-warning:<computer or home>:<began, ms>`).
A warning opens only on sustained pressure, the captain's numbers (INF-8213): a computer with no open warning opens one at a fresh warning or critical reading that comes at least 2 minutes after the first high reading of its stretch, or at a fresh critical reading at least 1 minute after the stretch's first critical one.
A stretch is the fresh warning and critical readings since the last fresh normal one; missing or stale readings neither end nor extend it.
The warning began at the stretch's first high reading, which gives its ID and the wake's since, and the wake says pressure has held since then; it is critical only when critical readings held their minute.
A stretch that has not opened lives in memory, so a restart starts it over.
On opening, the home writes one Activity line and queues one first-mate wake whose once-name is the ID (`src/core/placed/resourcePressure.ts`).
While it is open, later readings tell nothing: not a newly seen task, not new process use, not a newly recorded close report, not byte counts, not a flip to normal and back, not a restart.
The one exception is its first turn to critical: a fresh critical reading at least 1 minute after the first critical reading since the last normal one writes one more line and queues one more wake under the same ID (`<id>:critical`).
A warning ends when the computer reads normal after 30 minutes without a warning or critical reading, the captain's number; the check runs on each reading, and missing or stale readings never count as normal.
Its end queues one first-mate wake that asks for no card (`memory-warning-ended`, once-name `memory-clear:<computer or home>:<began, ms>`) and writes one Activity line without the warning tone.
A line is written only when its wake was queued, so a restart cannot repeat one.
Open warnings and their ends are read back from the inbox's once-names after a restart, and an open warning's quiet stretch starts again at the restart, since not knowing is not recovery.
The line names unresolved leftovers recorded at finished tasks' closes on that computer, when present, with current use explicitly unknown; otherwise it names the largest measured open-task share or the programs not linked to open tasks.
If macOS reports that fseventsd exceeds 1 GB, the line names that measured footprint in place of the generic unlinked-program attribution, while retaining any recorded leftovers or measured open-task share.
The wake keeps every measured task share separate from the recorded close outcomes.
It also carries what finished tasks left on that computer, when the list names anything (`docs/leftover-programs.md`, "What a close leaves").
Each task share carries its state when the task is open: `waiting-in-line` while a heavy run of it waits in that computer's line, else `working` while a heavy run of it runs there, its crewmate's turn runs or starts, or its work posture reads a turn or background job, else `idle` (`pressureTaskState`).
The wake carries the reading's tied machines with each one's task keys (`machines`; `docs/helper.md`, "A task's machines"), and tells the first mate that its one card names each task's holding, its memory and machines by kind and size, a machine two or more tasks tie as shared, and each task's state, and may offer, for an idle task, one press that asks that task with `steer_crewmate` to shut down what it holds, such as a simulator, emulator or virtual machine, until it needs it again.
The crewmate decides whether shutting down costs more than it frees; the app stops nothing, and a working or waiting task is never asked this way.
When a finished task's run still counts as running in a computer's line while another run waits there, the first mate hears it once for that run (`line-blocked`, `LineBlocked` in `src/core/placed/leftBehindNotices.ts`), with the same list; this reads the line facts the resource feed already carries and stops nothing.
It tells only once that computer's own list names the run, which it does only after the task's close has finished its own cleanup there; a list that cannot be read, or a computer without the list, tells nothing.
A computer's line wakes the first mate (`line-wait`,
`LineWait` in `src/core/placed/lineWait.ts`) only when it holds a choice:
a task with a run still waiting after 30 minutes on a fresh line reading that another computer can take,
that the captain did not keep there ("A keep") and that the app does not move by itself ("Waiting work that moves"),
or a run its low disk holds ("The line holds new runs on a low disk").
A line whose waiting tasks no computer with room can take, or whose every such task is kept, wakes nobody; a run holding the line too long is told by the job bound's note on its task (`job-bound`, `docs/report-sort.md`), and a running run that stays quiet by its own steer ("A quiet run").
The other computers that count take work, have a fresh empty line, have no reported pressure that blocks admission, and have fresh processor and memory room that fits the run's declaration.
After checking where each such task can move, the notice rereads the line and room, and offers each task that a computer with room still takes and whose move checks pass (`movable`), each with its oldest wait, its priority when not normal, its destinations and what its move would wait for beyond its turn and commands, which end once its waiting runs leave the line: its merge, its browser, its open independent review (`ComputerMoveEligibility.moveWouldWaitFor`).
Each destination carries `moveTo`, the value `move_task` takes for it: `this-mac` for this computer, otherwise its device id.
When the line last compared its first waiting run for room, the wake names that run's ask beside the room the line compared it against (`lineRoom`): the sampled room less what running runs reserve, or installed memory less the margin when nothing runs, never the sampled room alone, which can show many gigabytes the line does not have.
The wake names neither the runs going in the line nor the tasks the captain kept there; the first mate reads them with `crew_status` when it needs them.
One wake goes per computer's line, never one per run, and at most one per line in any 30 minutes.
A later wake goes only when a task, or a disk hold, that the line's last wake did not name can now be offered, or when the captain answered the line's card, so the next card's id offers every task again; a task leaving the line, or every task already named waiting on, wakes nobody.
The home remembers each line's last wake by its once name, which carries the card, the time and what it named (`line-wait:<computer>:<card>:<time>:<task ids>`), so a restart wakes nobody for what was already told.
The first mate keeps one card per computer's line,
by the id the notice names (`lineMoveCard`,
`line-move-home` for this computer),
revising it in place as later wakes for that line come,
rather than raising a card per wake;
only the captain's choice can request a move of a task on that card,
and the first mate names that card as `move_task`'s `from_card`.
A wake saved before one wake per line is served the same way, its run, running and kept lists left out, and one saved before `movable` offers its own run's destinations; one that offered nothing tells the first mate to show no card.

#### A keep

The notice's words tell the first mate to judge each movable task against the standing directions and offer that card only for the tasks no direction already places, and to leave off it, too, each task whose crewmate said its next steps need the computer it is on; the first mate judges both, and the app never reads a direction's words or a crewmate's report.
Leaving such a task off records no keep.
The app moves an Automatic task's waiting work by itself ("Waiting work that moves"),
so the first mate keeps one whose crewmate reported that its next steps need the computer it is on,
with `stay_from` `report`;
the keep names that report's event and its feed line says why.
A keep says that a task stays where its run waits:
the captain's choice on the line's card,
a standing direction the first mate judged to cover the work,
or a crewmate's report that its next steps need that computer.
The first mate records each such task with `move_task`'s `stay_from`,
naming that card or the direction's `d:` id (or a start of it),
which must apply to the task's project,
First mate only directions included,
as the computer question reads them (`directions.applying`).
The app writes the task's computer,
the card,
direction or report's event and the time on the task's record (`line_kept`,
`lineKeepSchema`) with one feed line,
which quotes the direction only when the task's crew reads it,
since crew read task timelines (`keepInLine`,
`src/core/orchestrator/lineKeep.ts`).
A later wait on that computer leaves a kept task off `movable` (`keptOn`); when every task that could move was kept, the line wakes nobody.
A keep holds until the task closes, and only on the computer it was made on, so a task that moved since is offered again where it waits next.
It never blocks a move: `move_task` with a computer still moves a kept task on the captain's ask, by a reply or another card.
The notice stops no work and changes no automatic placement.
A keep also holds the task against the app's own moves for a wait.

The app itself never kills, pauses, slows or moves a running program on a memory pressure change; on Linux the kernel slows task programs held at the crew's memory ceiling, on Windows the system refuses them memory past it, and the crewmate hears either ([helper.md](helper.md), "Task programs in groups of their own"; [windows.md](windows.md), "Task programs under one memory ceiling").
The disk floor below is independent of memory pressure.
With Computer cleanup enabled, on a memory warning or a finished-task line blockage, the first mate offers a read-only cleanup look on the reporting computer before spending the captain’s plan’s allowance, and starts it only on yes.
The runbook owns that procedure, not the pressure wake: disabling it withdraws the offer guidance and the skill for new looks, without cancelling running conversations or suppressing the pressure facts.
It starts off on a fresh install (`docs/runbooks.md`, "Built-ins"), so there a warning still writes its Activity line and wakes the first mate with the same facts, and the first mate has no cleanup look to offer.
It offers at most one card per warning ID and reuses an open offer or look there; after an answer, a new offer needs a new warning ID, and a warning's end takes down an offer nobody answered.
The no-project look follows the bundled `computer-cleanup` skill: measured ownership, one card of finished-task leftovers and unowned programs with stopping costs, and only explicit picks stopped after identity checks.
Its process readings know a program by its number, parent, start time, short name (on Linux, its program file) and working folder, and never ask for its arguments or environment, which can hold a token or key that nothing removes from the look's session once printed; `src/core/runbooks/cleanupProcessReads.integration.test.ts` runs every process read the two cleanup skills name against programs that hold tokens in their name, arguments and environment.
Open tasks and CI are named, never offered; unowned programs are never recommended.
Recorded close outcomes are leads, never proof of current liveness, ownership or memory use.
The registered soft hold `load-line` passes only through the existing recorded captain override; the command has no bypass flag.

### A disk filling

When a disk reading is ready, the resource sampler adds free and total space on the distinct volumes that hold the app's data, work and task folders.
While the crew and resource views are idle, the home asks for disk facts alone every five seconds, including on paired computers that support the disk-only order.
The disk watch reads each volume once per reading: the first listed folder on a volume is read on one thread the process keeps between readings, and every other folder its last reading placed on that volume reuses that reading with no process or thread.
A folder not yet placed on a volume goes to one discovery process per reading, a separate process the watch terminates after two seconds when a folder blocks it.
That stop returns at once and never waits for the process to exit, so a folder whose read never returns does not hold the app ([Architecture](architecture.md), "Desktop platform facts").
The folder that blocked waits for the 30-second recheck and goes last in it, and the folders listed after it go to discovery again at the next reading.
A folder a discovery process is stuck on goes to no other process until that process exits, and at most four processes stuck past their termination are kept before discovery waits for one to exit; a discovery that could not start leaves its folders to the next reading.
A missing folder is remembered as missing and,
like every folder another folder's reading stands for,
read again every 30 seconds:
on a second thread the process keeps between rechecks when every folder due has answered before,
so a computer at rest starts no process or thread for it,
and by a discovery process when any folder due never answered or blocked;
a recheck thread stuck past two seconds ends once its read returns and leaves its folder blocked,
so the next recheck sends it to a process.
A volume's first folder that vanishes, moves or stops answering has its volume's other folders read again at the next reading.
On a Mac, the floor pause below reads through the same reader, and a scan and a warning reading at the same moment share one reading.
A volume is filling when both the five-minute and one-minute rates would fill it within two hours and at least 1 GiB disappeared in five minutes.
A volume under 20 GiB is low even when it is steady.
A development or end-to-end run can stand in every volume's free space with `INFINITARY_DISK_FREE_GIB`, which every journey sets to 200 (`docs/e2e-contracts.md`); a packaged build always reads its disks.
A missing reading is unknown, not clear.
Rate and diagnosis history follow the mounted filesystem when a different work folder supplies its reading; an undelivered warning keeps its original cleanup location.
While filling or low and falling, the computer compares open regular files every 30 seconds and uses the same process owners as the memory reading.
It sends the task and root-relative file, program, size, growth and whether the writer also has it open to read.
A file several programs hold open to write gives a row only when every writer agrees on its owner, one task’s folder or none, and the row names the writer the floor pause below would choose, one that also reads the file first.
For an unowned writer, it sends only its program and growth.
When open files explain less than half the fall, the computer compares its open tasks' temporary, evidence and working-copy folders a minute apart, with a time limit per task.
The comparison uses allocated bytes where available; on Windows, logical folder growth is only a lead.
Windows uses the folder comparison without reading open files.
The home records one Activity warning and wakes the first mate once per episode, including across a restart.
If it confirms a new open task’s file writer later, the home sends one internal steer request under the same warning, without an Activity line or another card allowance.
After 30 minutes of clear disk readings it wakes the first mate once to withdraw an unanswered offer, without asking for a card.
A fresh CPU and memory reply without disk facts does not count as a disk reading or break the quiet stretch by itself; a failed, incomplete or interrupted disk stream still resets the stretch.
The first mate steers an available crewmate when its task owns the writer and shows a card only when no task owns it, the data is needed, or no crewmate can act.
For an unowned writer or a low disk with no identified writer, it offers the disk look while Computer cleanup is on.
The captain’s yes authorizes a read-only look on the reporting computer and affected volume, not removal.
The warning itself neither stops a program nor deletes a file.
Starting and placing work do not depend on disk readings; the heavy-run line runs one heavy run at a time on a low disk, below.

#### The line runs one heavy run at a time on a low disk

While the volume holding a task's work reads under the 10 GiB floor, the floor the pause below uses (`DISK_BRAKE_FLOOR_BYTES`, the captain's pick on the Dec 17 session audit), that computer's line starts one heavy run at a time on that volume: a waiting run whose task works there starts only while no heavy run is going there, so a small disk that never reads more still runs its work, one run after another (the captain's answer for a disk that stays under the floor).
Every running run counts, whichever task it belongs to, and so does each run the same pass starts (`DiskHold.pass` in `src/core/placed/lineDisk.ts`).
The task's work is its working copy, or its task folder when it has none listed; a run of a task the reading lists nowhere yet, such as one whose folders are still being placed, reads the volume holding the work area, else the task area, else the app's own data.
Each computer's line reads its own disks: the sampler hands every disk reading, full or disk-only, to its line (`diskObserved`, `lineDiskOf` in `src/core/placed/lineDisk.ts`), with the folders each volume holds (`placed` on the volume reader's round).
A disk reading older than a minute (`LINE_DISK_MAX_AGE_MS`), or none, holds nothing, so a computer whose disk cannot be read starts runs as before.
A held run keeps its place and holds back no run whose task works on another volume; once the run going on its disk ends, or its disk reads at or above the floor, it starts in its usual order, judged for room as any run.
A run already going is never stopped, paused or slowed by it, however low the disk reads.
The captain's recorded `load-line` override passes the disk hold as it passes the line, and a run it starts counts as the one going on its disk.
A held waiting run carries its disk's free bytes (`diskFreeBytes` on the run); the task record's Run row says it waits for disk space with that free space ("What the task shows"), and the waiting wrapper prints the free space in GiB (`diskFreeGiB`) and `disk`, words saying the line starts one heavy run at a time on that disk until it reads more, that runs going keep going, and that the first mate can offer a look for space to free (`loadDiskWords`).
The free space moves with every reading, so neither the wrapper's reprint nor `loadRunsKey` counts it; the start and end of the hold count.
The journal writes one `blocked` line with `diskFreeBytes` when a run's hold begins.
A run still held after 30 minutes reaches the first mate through its line's `line-wait` wake (`disk`: the task, its wait and the disk's free bytes), once until a wake for that line names no disk hold; the wake tells it to say the run waits for disk space and, while Computer cleanup is enabled, lets that wait alone carry one card offering the disk look on that computer unless an offer or look for disk space there is already open.
The `disk-filling` wake says the same hold: work starts and places as usual, and only new heavy runs of a task on a disk under the floor wait.

On a Mac, the computer checks open writers every 15 seconds while free space falls below the 10 GiB floor, even when a helper loses its link to the home.
It checks only while a task is active on it or a pause it made waits to be reconciled with the process table, since only an active task's writer is ever paused; with neither, it reads nothing for the check, and a task that starts gets a fresh two-minute window.
A Linux computer pauses nothing: a program there can refuse to list its open files, which leaves the scan for other writers of the file incomplete.
It follows each open file, by device and inode, and pauses its writers with `SIGSTOP` only when the file grows in length at every reading over at least two minutes.
The file’s allocated growth over that window must also be fast enough to use the space left within 30 minutes.
Its length is the largest any program holding it reports, and which programs hold it may change between readings.
Every program holding the file open to write must be the same open task’s throughout; a writer that is no task’s, or another task’s, clears the file’s history.
The pause takes each running writer of the file that started no other running writer of it, walking the process table’s parents.
Through `infinitary-load-axi` with the output redirected into a log, the wrapper’s shell, its supervisor and the payload’s shell hold the log too, but only the program below them, such as a follower relaying the log into itself, is paused.
The computer rereads the file’s holders before the pause and pauses nothing when a writer is missing from the process table, or a chosen writer is unnamed, stopped, reborn, the app or one of its parents, or a protected root itself.
A protected root, a Claude client, an Antigravity crewmate’s program or a page start’s shell, is never paused, but the commands it runs are paused like any task program.
An ambiguous inode, incomplete writer scan, steady tight disk, brief burst or unowned writer does not qualify.
The descriptor must match a file inside the owning task’s folders on the same mounted volume.
Only the task-relative path is sent home.
The local record keeps the birth stamp, process number, file and time, one record for each paused program.
The home records one task and Activity line and sends one `:floor` wake, without the process number.
The computer never continues a writer automatically, even when free space recovers.
The owning crewmate can verify its identity and explicitly continue or end it in a local shell.
After a pause, or an explicit continuation, another pause of the same file needs a fresh two-minute window.
An ordinary end request alone does not let a stopped process exit.
Closing the task checks the birth again, asks the writer to end, then continues it so it can exit.
The computer drops the pause record after the writer is gone and keeps the notice until the home acknowledges it.
The home acknowledges only notices it has recorded for the owning task.
A notice whose task is not yet known stays pending without delaying other notices in the same sample.

### A look for disk space

A move of the first mate that lacks disk space on either computer offers Look for space to free under its line while Computer cleanup is enabled (`docs/devices.md`, "The Ready list").
The press is the captain's yes to one read-only look on that computer on their plan's allowance, so the first mate asks nothing first: it starts one no-project look there with the bundled `disk-cleanup` skill, or steers a disk look already open there, with the free, needed and short figures in its brief.
The look reads names and sizes only, with no administrator rights: the app's own folders by part and task first, then the person's own temporary folder and Claude's scratch folder (`claude-<uid>` in `/tmp`, where the Claude client keeps a folder per session and never removes it), then the home folder from its largest folders down, skipping the places macOS guards and reporting them as not measured.
A finished task's folder in Claude's scratch folder is a finished task's leftover, offered and recommended.
It offers finished tasks' leftovers, recommended, and files a tool makes again, never recommended; anything else large with no established owner, the first mate's record, open tasks' files and personal files are named, never offered.
It deletes only the captain's explicit picks, after reading each owner's status again and checking the folder is the one it measured, and then measures the free space again against the short figure.

## A quiet run

A running run whose processes use almost no processor for 10 minutes while another run waits in its line wakes its task's crewmate once (INF-11418, the captain's "the stuck-run wake").
The line measures each running run's quiet stretch from its group's processor time in each process table: the stretch goes on while the group's processes together used at most `QUIET_CPU` (5 percent of one processor, `src/core/placed/quietStretch.ts`) on average since it began, and begins again at the reading where they used more.
A process new since the last table counts all the processor time it ever used, a run whose program exited has no stretch, and a group with a process whose processor time could not be read has none, since not knowing is not quiet.
A stretch begins only once the group has been seen working: its processes had used at least `WORKED_TOTAL_MS` (5 seconds) in all at the first table the line reads them in, as after a restart, or used more than `QUIET_CPU` between two tables.
A run that holds its place with a placeholder program while its work runs in another process group, as a listed command may ("A listed command"), never works in its own group and so is never quiet; nor is a run that used under 5 seconds before the line first read it and nothing since.
The stretch lives in memory, so a restart starts it again, and it rides the run as `quietMs`.
The home reads it from the resource feed (`QuietRun`, `src/core/placed/quietRun.ts`): once a fresh line reading shows a running run quiet for `QUIET_RUN_BOUND_MS` (10 minutes) and at least one run waiting there, the run's open or active task hears a `heavy-run-quiet` wake through its own lane, once per run, remembered across restarts by `heavy-run-quiet:<computer or home>:<hold>`.
It names the computer, the run's hold, its declaration, how long it has been quiet and has run, and how many runs wait, and tells the crewmate to cancel the run with its own command if its program is stuck, or leave it if it is still working.
It only informs: the line never ends, pauses or slows a run, and a run waiting on the network is told the same.

## What a program holds

On a Mac,
each row of the process table also carries the program's physical footprint,
the kernel's own figure that Activity Monitor shows as Memory (`addMacFootprints`,
`src/core/placed/macFootprints.ts`;
`proc_pid_rusage` through Koffi,
starting no program).
Resident memory leaves out compressed memory and memory the graphics chip filled,
shared buffers included:
1,024 MiB filled by the chip read 13 MiB resident and 1,030 MiB as footprint,
and one voice run that held 36 GB read 4.6 GB (INF-17878).
A program that ended or that the kernel refuses to describe, as another account's, keeps its resident figure.
One rule says what a group holds: each program's footprint where there is one, else its resident memory (`addProgram`, `src/core/placed/heldMemory.ts`; `memoryHeld`, `src/shared/resources.ts`).
Every reader that tells or ranks memory uses it: a run's peak, its end line and kept record, the 90th-percentile ranking, a task's Use line, the memory warning's shares and a tied machine's size.
Only the line's room arithmetic keeps resident memory ("Capacity and pressure").
Linux and Windows read resident memory alone.
A share that has the figure carries it as `heldBytes` beside `residentBytes`,
and a journal entry,
ended record or kept run whose peak is of footprints says `peakFootprint: true`,
so a peak from before,
or from another system,
is never compared with one as the same reading (`held-memory.md`).

## A run past its ask

A running run that uses at least twice what it declared wakes its task's crewmate,
whether or not another run waits,
whatever the memory pressure,
and with the scheduler on or off (INF-17878,
the captain's "Twice its ask:
small overruns too,
eight times the nudges" and "Memory,
graphics and processors,
like asking for 2 and using 8").
Memory counts once the run has held at least twice its ask for a whole minute (`OVER_MEMORY_MS`),
and processors once its processes averaged at least twice its ask,
and at least 2 more,
over five minutes (`OVER_CPU_WINDOW_MS`).
Each is told again at 2,
4 and 8 times that threshold,
so a 9,000 MiB ask is told at 17.6,
35.2,
70.3 and 140.6 GB;
a level is told once per run,
and a run that jumps past a level hears only the highest.
The rule is `src/core/placed/overAsk.ts`.
A memory level's minute adds up the time between readings that both held it,
one straight after the other:
one reading under it starts the minute again,
and a reading that could not measure the run,
or a gap longer than a reading stays fresh,
such as a sleep,
neither adds nor starts again.
The processor average starts at the newest reading at least five minutes old, and counts what the processes spent across a reading that could not be taken.
A run whose program has ended while processes it left live on still counts, since they hold the memory and the run's cancel stops them.
Both live in memory, so a restart starts the minute and the five minutes again.
The computer that owns the line measures it and carries it on the run as `overAsk` (`heavy-run-over-ask.md`): the level, what the run uses now, and for how long.
The home reads it from the resource feed (`OverAskNotice`,
`src/core/placed/overAskNotice.ts`) and sends the run's open or active task a `heavy-run-over-ask` wake through its own lane,
remembered across restarts by `heavy-run-over-ask:<computer or home>:<hold>:<memory or processors>:<level>`.
The wake names the computer,
the run's hold,
what it uses and what it declared,
and tells the crewmate to cancel the run and start it again with a limit of its own if it was not meant to grow,
or to leave it and declare more next time,
and to say which in its next report.
On a Mac it names `taskpolicy -m`, which ends a program that passes a memory limit, as the crewmate's own choice.
The app only informs: it never stops, pauses, limits or re-queues the run (INF-1621).
Memory outside the run's own process group, such as a simulator's, a container's or a separate model server's, is not counted.

A Claude crewmate that waits on a command in its shell reads nothing until the command ends or moves to the client's background.
A client from 2.1.354 moves it by itself after two minutes and keeps the run's time limit ([Claude client](claude-client.md),
"The crewmate on Claude"),
so this wake and the graphics one below wait for that move, at most two minutes.
On an older client the app first moves each shell command the turn waits on itself,
where it goes on and is announced when it ends (`backgroundCommands`);
one from 2.1.285 stops a run moved that way 30 minutes later.
It never moves a subagent, and a subagent's own command stays with it.
The client has three seconds to answer (`MOVE_ANSWER_MS`),
so on a computer that runs work a silent one never holds the task's later orders,
and the home waits five for that answer,
the way there and back included (`MOVE_COMMANDS_MS`).
When a command moved, the wake says so; when the client refuses, has nothing to move or does not answer in time, the wake goes as any other.
On a computer that runs work the home asks with the order `inf:session:background` first, only where that computer lists `background-commands`.

## A run that fills the graphics chip

A running run that keeps the graphics chip full on a computer someone uses wakes its task's crewmate once (INF-17878,
the captain's "Memory,
graphics and processors,
like asking for 2 and using 8"),
since the screen lags for the person there while the processors can sit idle.
A run counts once, for a whole minute (`FILLS_GRAPHICS_MS`),
the chip is at least 90% busy (`FULL_CHIP`),
someone uses the computer,
as Automatic reads it ([helper.md](helper.md)),
and the run's programs made up at least half of that use (`RUN_PART`).
The rule is `src/core/placed/graphicsStretch.ts`.
The minute adds up the time between readings that both found the chip full and someone there,
one straight after the other:
one reading without either starts it again,
and a reading that misses one of the facts,
or a gap longer than a reading stays fresh,
neither adds nor starts again.
The run's part is measured over that whole minute,
not at each reading,
since the driver counts a piece of work when it ends.
The minute lives in memory, so a restart starts it again.

Only a Mac with an Apple chip reads its graphics chip.
`src/core/placed/macGraphics.ts` asks the system's driver entries through Koffi in one lasting process of its own,
so a fault there costs a reading and never the app ([helper/graphics-use.md](helper/graphics-use.md)).
No reading starts a program:
the chip's own `Device Utilization %` on `AGXAccelerator`,
and each connection's `accumulatedGPUTime` with the process number of the program that opened it.
The time goes on each program's row of the resource sampler's own process table as `graphicsMs`.
A program a run asks to draw for it from outside its own process group,
such as a simulator or a separate model server,
is not counted as the run's.
An Intel Mac,
Windows,
Linux,
and a Mac whose chip does not answer read nothing,
which is unknown and never 0,
so no run there gets this wake.

The computer that owns the line measures the run and carries it on the run as `fillsGraphics` (`graphics-use.md`).
The home reads it from the resource feed (`GraphicsRunNotice`,
`src/core/placed/graphicsRunNotice.ts`) and sends the run's open or active task one `heavy-run-graphics` wake by the over-ask wake's road,
remembered across restarts by `heavy-run-graphics:<computer or home>:<hold>`.
The wake names the computer,
the run's hold,
how busy the chip was and how much of that was the run,
and tells the crewmate to stop the run where it loses little and set a check-back for a time the person is likely away,
or to keep going if they asked for it now,
and to say which in its next report.
The app only informs,
and a declaration names no graphics:
the line's order,
room and admission never read it,
since runs that share the chip only slow each other.

## A whole group's lifetime

A reservation belongs to the whole process group, not the requesting HTTP connection, model turn or group leader.
Every 2 seconds the line checks that each run's group still exists, without sending a terminating or scheduling signal.
On a Mac and Linux that check is a signal too, signal zero, so the line sends it only to a group shown to be its task's ("Whose group it is") and never to group 1:
`kill(-1, 0)` goes through every process on the computer, and froze the app for up to 15 seconds on a busy Mac.
A saved run without that proof leaves with the first process table that lists no living program in its group.
The app sends a run a terminating signal only through its task's own `cancel` ("Cancelling a run") or,
once the task has closed,
through the sweep of programs that still hold its folders ([Leftover programs](leftover-programs.md)).
A completed process-table reading also detects an ended group or a reused group identifier with a different birth stamp.
A reading that began before a hold's wrapper last asked proves nothing about that group, since the wrapper was alive when it asked: the sampler hands the line its table only after reading working folders and memory, so a wrapper can start, ask and be admitted in between, and such a table neither ends that hold nor marks its program exited (INF-12524).
The line releases a declaration only after the registered group ends.
A group whose every remaining process has exited has ended: those zombies run nothing, and they stay listed only while a parent outside the group that never collects their exit status lives on (#1139).
A descendant that survives its leader therefore keeps its hold and explicit task attribution, including after an app restart.
The group leader is the supervisor that ran the admitted program, so a readable process table without that leader, or with it exited, means the program has ended (INF-2570).
From then on the hold reserves nothing beyond what its surviving processes measurably use, which the reading already includes: no processor startup charge, no declared memory, and it no longer counts as an admitted run for the lone-run exception.
Such a run carries `processesLeft`, how many living processes the newest readable table listed in its group, so the bare command and the task's Run row say its program ended and how many processes it left (`load-processes-left.md`).
Until the first reading after a restart, a restored hold keeps its full declaration.

A waiting run whose caller has gone leaves the line (INF-2570).
At its first claim the line records the waiting wrapper's parent process and birth stamp, unless that parent is the system's first process.
When a readable table shows that parent ended, changed birth stamp, or the wrapper now has another parent, the line removes the waiting hold and refuses that wrapper's next claim, which ends it.
A running group keeps its hold whatever becomes of its caller, and a hold saved without a caller learns it from the next claim of a wrapper whose parent is still alive.

A waiting run that leaves because its group or its caller ended while the app ran keeps its place for `KEPT_PLACE_MS` (2 minutes), such as when a shell's time limit stopped its wrapper (INF-8949).
The next new claim from the same task with the same processors and memory within that time takes the kept place back: it rejoins ahead of every run that joined after it, keeps its first join time, so its wait counts on, and keeps its passing window's start if it was first in line.
A run that leaves for a task's move keeps its place until the move ends instead ("A task that moves"); one that can never fit or that its task cancelled keeps no place, and these 2-minute places live in memory.

A waiting run whose wrapper an app restart ended keeps its place until its task asks again (#2120).
That is a hold restored waiting at boot that no claim since has verified: the quit ended its wrapper ("Asking and running"), and when the line sees its group or caller end, it saves the place in `load/restart-places.json` beside `holds.json` (`RestartPlaces`, `src/core/placed/loadRestartPlaces.ts`).
`holds.json` keeps its shape, so older code still reads it and leaves the places file alone.
The task's next claim with the same processors and memory takes the place back, however long after: it rejoins ahead of every waiting run that joined after it, keeps its first join time, and keeps the passing window it had used, which a restart spends for a run that could have been first in line ("Capacity and pressure").
A claim that comes before the line sees the restored hold's group end, such as one in the first seconds after the app opens, waits at the back until then, and takes the place as the line sees that end.
While away a place reserves nothing, ranks ahead of nothing and shows in no listing; another declaration or another task never takes it.
It survives further restarts and goes when its task closes, or `RESTART_PLACE_MS` (a day) after the app last opened.
A computer that runs work hears of no closed task in its home's order, so there a place goes only after that day.
A restored hold whose wrapper outlived the restart and asked again is an ordinary waiting run, whose end keeps the 2-minute place.

A run that had started and ended while the app was away keeps its place the same way (INF-17495).
That is a hold restored running whose program no process table since the app opened has shown alive: when its group ends, the line saves its place with its first join time and a spent passing window, and its task's next claim with the same processors and memory takes it back.
A run that finishes by itself in that gap keeps a place too, since the line cannot tell it from one the app's end killed, and the app that would have told its crewmate the result was gone; the place reserves nothing, and only the task running the same declaration again uses it.
A restored run that the first process table shows running is an ordinary running run, whose end keeps no place.
A run whose program a process table saw end, or that its task cancelled, while the app ran keeps none either, even when an app's end is what ends the processes it left: the hold saves that as `over`, a cancel before it sends its signal.
The crew's load words say a restart ends a waiting run but keeps its place, so the crewmate runs the same command with the same declaration again.
`ProcessRoots` registers group ownership separately from process roots, so an unrelated process that reuses the departed leader's PID cannot inherit its task attribution.

The line persists only the task id,
request id,
declaration,
group id,
birth stamp,
waiting/running state,
when the run joined the line,
when it was admitted if known,
optional verified payload identity,
optional caller identity,
whether it was already over (`over`) and whether its group was shown to be its task's (`owned`,
"Whose group it is") in its own `load/holds.json`,
under the home or work data folder.
Beside it, `load/restart-places.json` keeps each place a restart ended: its task id, hold id, declaration, join time, the passing window it had used and when it goes.
The join time is that computer's own wall clock in milliseconds, so a run's wait survives a restart.
It is additive: a hold saved without one takes the time the line first reads it after an update, saved once, and older code ignores the field.
Only that join-time save is best-effort: when it fails, the restored holds still show and the time is saved with the line's next change, while a failure to save any change to the holds themselves still stops the line as before.
It writes before answering admission and refuses admissions when its saved state cannot be read or written.
After the line opens,
the holds,
the restart places and the ended runs ("A run that ended") are written off the main thread,
so a busy disk holds up only the claims,
cancels and end lines that wait for the save,
never the app (`LoadSaves`,
`src/core/placed/loadSaves.ts`,
INF-20326).
The line changes in memory at once, one round of writes runs at a time and takes each file's newest text, and a claim is told its run may start only once the saved holds list it as running.
Each round writes the restart places before the holds and the ended runs after them, so an end of the app between two writes loses no place.
A quit waits for the writes already given (`LoadLine.written`).

### When the holds cannot be kept

Only a background pass's failed save of the holds stops the line; a claim whose own save fails is refused alone, naming the cause.
Any other error in a pass, such as the home's task record failing after a save, is logged and the next pass goes on admitting (#1536).
While a save fails, every claim is refused with words naming the cause: no space left on the disk, the load folder cannot be written, or saving them failed.
Each background pass then saves the holds again,
and the first save that lands ends the stop and starts what fits,
so runs start with no restart once the disk has space or the folder is writable again.
A saved file that cannot be read at startup stops the line until a restart that reads it, with the cause "the saved holds file cannot be read"; the line never rewrites that file.
The journal writes one `stopped` line with the cause and the system's error, and one `resumed` line when a save lands.
A stopped line still answers its home with its runs as the disk last kept them and `stopped`, its cause and since when (`load-line-stopped.md`), and the home reads that line as unknown.
The home writes one Activity line for each stop, naming the computer and the cause, once across restarts of the home (`LineStoppedNotice`).
A failed declaration store leaves independent measured Use available and marks last-known declarations unavailable, never ended.
It stores no command, arguments, environment or credentials.
A hold without verified launch evidence, such as one older code saved, keeps its processor declaration until the group ends; on Windows a hold restored running takes its launch from the table as a new one does, from a program born after its saved admission ("On Windows").
Restored verified launches retain their startup charge until a current-lifetime interval covers the restart boundary; saved monotonic times are never compared across restarts.
Older code ignores the additive launch field and restores the full declaration conservatively.
Disposal ends observation, not running work, and leaves the saved reservations for restart reconciliation.

Processes that escape the group, including work a system service starts, cannot be contained or attributed by a process-group reservation.
The caller includes that work's needs in its declaration and keeps the wrapped run alive until it finishes.
This project's local virtual Macs borrow a virtual place through `borrow-virtual-mac` instead (`docs/testing.md`, "A virtual Mac as a runner").
Their phone and journey gates reuse `BORROWED_PLACE` and do not ask this load line; the virtual Mac appears here only as measured load.
Programs that never declare a run stay visible through measured resource use; on a Mac the app does not contain them.
On Linux with a user systemd that delegates memory, every program the app starts for a task, declared or not, runs in its task's group under the crew's memory ceiling, at a lower processor weight than the app ([helper.md](helper.md), "Task programs in groups of their own").
On Windows every crew shell command, declared or not, runs in the crew job under the same ceiling, and a run's job nests inside its shell's ([windows.md](windows.md), "Task programs under one memory ceiling").
On Linux, when memory and swap run out, the kernel's out-of-memory killer stops a task's program before the app, since every program the app starts for a task starts with a higher score, and the app's user services keep running after it ([helper.md](helper.md), "Which programs the system stops first").

## Cancelling a run

`infinitary-load-axi cancel <id>` stops one of the task's own runs, waiting or running, by the id the bare command lists.
The app finds the hold only among the asking task's runs: a hold of another task answers exactly as one that does not exist, so a task can never stop, or learn of, another task's run.
A run whose group was never shown to be the task's is refused, with no signal sent and its hold left as it was ("Whose group it is").
It reads the process table first and never signals a group whose leader carries another birth stamp than the saved one, a reused process number; a group whose leader has ended but whose other processes live on still takes the signals, since its number cannot have been reused while the group exists, and a group that already ended just leaves the line.
A group the table lists with exited processes alone has already ended and takes no signal (#1139).
The whole group takes a termination signal, and a kill if a process in it still lives after `CANCEL_GRACE_MS` (5 seconds).
Signals cannot tell a group of zombies alone from a living one: a Mac refuses any signal to it with EPERM, as it does for a group holding another user's process, and Linux answers signal zero for it as for a living group.
So a cancel whose signal is refused, or whose group still answers when a wait ends, reads the process table again, and a group with no living process there has ended.
Windows has no signals: the termination ends every program in the run's job with status 143 except its leader, the wrapper, and the kill ends the whole job.
A running run's wrapper then exits with the status it read for its program: 143 for a native Windows program, and 0 for one of Git Bash's own, such as a bash script or its `sleep`, since Git Bash reads such a program ended from outside as exiting 0.
So the outer wrapper learns the cancel from the line: when the cancel found the run's program still running, the peak answer says so, and on Windows an outer wrapper whose run read no signal then prints the ended line for the termination and exits 143, as a native program's run does.
A program there cannot catch the termination, so 143 is its status whatever Git Bash read; on a Mac or Linux a program may catch the signal and choose its own status, which the wrapper keeps.
A program that ended on its own before the cancel, leaving processes the cancel then ended, keeps its own status.
The termination spares the leader because Git Bash starts the wrapper from a stand-in program outside the job, which reports a wrapper ended from outside as exiting 0: ending it at once would leave the outer wrapper unable to say a waiting run was cancelled, since only a run whose program started asks for its peak.
A waiting wrapper has no program: one the termination catches between requests asks the line again, prints the refusal saying its task cancelled the run and its program never started, and exits with that refusal's status, so its outer wrapper prints no ended line; one caught during a request exits with that request's status 143, and its outer wrapper prints the ended line for a run that waited.
The cancelled run leaves the line and keeps no place in it, and the answer says whether its program had started and which signal ended it.
While its task is open this is the only path by which the app stops a run: the line itself never kills, pauses or slows running work.

The same `cancel` takes one of the task's own background jobs, by the eight-character id its shell answered when the command became a job; a run's id is a whole UUID, so the two never meet (`JOB_ID`, `src/core/jobs/jobManager.ts`).
A Pi crewmate's job receipt names the command when its shell has the load command, and a timed wait's steer about a still-running job names the job's id and the cancel; a Claude client's background work, which the job manager never runs, is named by neither.
The job manager, on the computer whose shell runs the job, finds it only among the asking task's jobs: another task's job, or one that already ended, answers as no job, so a task never stops or learns of another's.
The job's own process group takes a termination signal, and so does each group a program under the job's shell leads, read from the process table before the signal: a heavy run that took its own place, such as a gate that places itself, runs in a group of its own that the job's signal alone never reaches.
Whatever is left of those groups after `JOB_STOP_GRACE_MS` (5 seconds) is killed, except a group whose leader's number now carries another birth stamp.
On Windows the job's shell leads a Windows job of its own, which holds every program the shell starts, a heavy run's job inside it included, and the stop ends that whole job by force at once, found by the shell's number and birth (`killGroup`).
`taskkill /T` finds a tree by parents, and Git Bash's exec ends the program that started each script or program, so the programs a job's shell starts, a heavy run's wrapper and its programs among them, read as having no parent, and `taskkill` alone would leave them running, a heavy run holding its place in the line (#2088); `taskkill` ends only a shell that leads no job, and only while that shell still runs.
The task's end and the app's quit end each of the task's jobs the same way.
The answer comes once the stop is done: the stop reads the process table before its signal, waits until every process it listed in the job's groups (on Windows, in its job) has left the table, up to `JOB_STOP_KILL_MS` (2 seconds) after the kill, and says how many it found and names by number those still running, or that the table could not be read.
A heavy run ended this way leaves the line as its group ends.
The job's end still wakes its owner once, marked as its own stop (`stopped: owner`, `job-stopped-by-owner.md` across computers), and its wake says the crewmate stopped it.

The bare command prints the app's view of the task's runs and then, for each run, its command and folder.
For a running run whose program ended while processes it left still run, its help first names how many and the `cancel` that stops them, since the run keeps its place until they end.
Those two are read in the crewmate's own shell from the run's group leader (the waiting wrapper or the running supervisor), only for groups the app names as this task's, so the program and its arguments still never cross the task channel.
They read as unknown where the leader cannot be read.

A crewmate stopping a run by its command text (`pkill -f`) or by a process number read from a process list also stops other tasks' runs whose commands match, so the served load guidance names `cancel` as the only way to stop one.
When a hangup, interrupt, quit, termination or kill signal ends a run, from `cancel` or any other program, the outer wrapper prints one `ended:` line on standard error naming the signal and whether the run's program had started or the run was still waiting in line.
The admitted group sends its outer wrapper a USR1 signal just before its program starts, which is how the outer wrapper knows; it leaves nothing on disk, so a wrapper killed outright leaves nothing behind.
The program starts only once the outer wrapper answers with a WINCH signal (INF-10840).
Bash runs a trap in its `wait` builtin by jumping out of its bookkeeping of ended children, so a USR1 still pending as that wait reaps a quick run would lose the program's exit status, and the run would end 255 or 127 although its program passed; a busy computer that leaves the outer wrapper unscheduled between the signal and the program's end makes that happen.
The group waits for the answer in short foreground pauses rather than in `wait`, since bash 3.2 can crash when a trap ends a `wait` just as it begins.
An outer wrapper that ends, or gives no answer for about ten seconds, lets the program start without one, and WINCH is ignored by default, so an answer that comes after the program started changes nothing.
The same loss can meet a signal from outside:
`pkill -f` reaches the outer wrapper and the run together,
and on Linux the wrapper's `wait` can collect the ended run and jump out to its trap before it saves the status,
which happens when a busy computer leaves the wrapper unscheduled at that moment;
a second `wait` would then answer 255 (INF-17029).
Bash then still lists the ended run as running,
which is how the wrapper knows;
nothing can read that status any more,
so the run ends with the signal's own status,
such as 143,
and prints its `ended:` line,
even when its program caught the signal and ended itself at that same moment.
A program's own crash or broken pipe is its own exit status and prints nothing.

## A task that moves

While a task's move to another computer waits for its safe pause ([Running work for another Mac](helper.md), "A safe pause"), the line on the computer it leaves takes that task's waiting runs out and refuses its claims.
Nothing has started in a waiting run, so nothing is stopped: the hold leaves at the line's next pass, and the journal records the release and why.
Once that computer's line has the move, the wrapper's next claim, within its two-second cadence, is refused before any program starts, and the wrapper ends saying that nothing ran, that the run keeps its place in line until the move ends, and that the crewmate will be woken then and should run the same command again.
A run the line has saved as running but whose wrapper has not yet been told it may start leaves the same way, since its program has not started either.
A run whose wrapper was told to start, including one restored as running after a restart, keeps its place, and the move still waits for it to finish.
A claim while the process table is unreadable is refused too, also when the move arrives during that read, since a moving task's claim is never granted whatever the table says.
Cancelling the move lets the task's claims in again.
On the first mate's own computer the line also takes out the waiting runs of a task that closed or is closing and refuses its claims with words of their own:
nothing ran,
and the run keeps no place (`homeLineLeaves`,
`src/core/tasks/movingOffLine.ts`).
A move that waits for the task's own independent review leaves its runs in the line until the review closes, since the review may need the crewmate's next runs and each would otherwise wait on the other (`movingOffLine`, `src/core/tasks/movingOffLine.ts`); the move still waits for the turn and commands those runs belong to.
The home's own line reads the task's move from its record; a computer that runs work reads the home's list of tasks moving off it from the `moving` field of the `inf:computer:load` order, beside the overrides.
The home sends that order at once when a move is asked for or cancelled, beside any round already on its way, rather than at its next two-second round.
That computer's claims follow the new list from when its line answers the order.
A move or a cancel counts only once that line answered an order sent after it, one listing the task as moving or, while its review is open, leaving it out (`ComputerLoads.confirm`, `SourceConfirmations`), so a computer that is slow or does not answer never looks as if it had the change.
Until then the answer to the move or the cancel says that computer has not confirmed it yet, and the task's record keeps it unconfirmed, so a restart asks that line again.
A move is written unconfirmed before anything reads it, and it does not look for its safe pause before that answer, at a turn's end, a command's exit or the shared tick alike; its footer says it moves once that computer confirms it.
So a run the line granted just before it had the move is read as running, and the move waits for it.
A cancel keeps the task's messages waiting until that answer; its footer and its timeline say the cancel is asked, not done, and the timeline adds that computer's confirmation once it comes; then what waited reaches the crewmate, so a run it starts on hearing it is not refused.
An answer settles only the move or cancel it was asked for: a cancel's late answer after the move was asked again brings nothing, the cancel's own answer says the move asked again stands, and that move waits for its own answer.
The two-second rounds keep carrying the change until that computer answers.
A move off a computer out of reach does not wait for an answer, since it leaves that computer as it is ([Running work for another Mac](helper.md)); if that computer is back before the move crosses, the move takes everything there and waits for that computer's answer first.
Such a move is on no list that computer reads, so its cancel counts at once, unless it replaced a move or an unconfirmed cancel that computer may still list (`ComputerMove.listed`); any other move's cancel waits for that computer's answer even while it is out of reach, since it may already have the move, and counts once that computer is back and answers.
A computer without that field ignores it, and a move off it waits for its waiting runs as before.

A waiting run that leaves for a move keeps its place until the move ends, however long the move takes (INF-15034).
The line names it among its ended runs with `place`, the part of its passing window it had used if it was first in line (`load-moved-places.md`), and the home keeps that place on the task's record in `line_places`, beside the run's join time, as it keeps every ended run ("A run that ended").
When the move ends, the home marks each place due on the computer where the task now runs: the one it moved to once the move lands, or the one it left when the move failed before or after crossing, was cancelled, or ended because Infinitary stopped while the work crossed.
The home's own line takes its due places on its next pass; a computer that runs work takes them from the `places` field of the `inf:computer:load` order, which the home sends at once, and answers their ids in `placed`, after which the home removes them from the record.
A line that is given a place keeps it for `MOVED_PLACE_MS` (30 minutes): the task's next claim with the same processors and memory rejoins ahead of every run that joined after the first join, its wait counted from that join, and its passing window goes on where it stopped.
A claim of that task and size already waiting behind that join, one that came before its place, moves ahead at once.
An order sent again lists the same places, and the line gives none twice.
A place that arrives after its move already ended is due at once, and none is given while the task is moving again.
At each end of a move the crewmate is woken once, with the computer the task runs on now and the processors and memory of each run that kept its place; it then runs the same command again, and a run with other processors or memory joins at the back.
A computer without the `load-moved-places` change is sent no places, so a task that continues there rejoins its line at the back, and a place given to a line lives in memory, so a restart of that computer drops it.

## Waiting work that moves

The app itself moves an Automatic task whose heavy run has waited too long to a computer that may take it now,
as the captain chose on INF-16603's plan:
"Yes,
at its next safe pause,
unless you named or kept its computer" (`WaitingMoves`,
`src/core/placed/waitingMoves.ts`).
It reads the home's resource feed, looks the lines over at most every 15 seconds, and asks no card.

- **Which task.**
  Its run has waited 30 minutes or more (`LINE_WAIT_BOUND_MS`) in the line of the computer it runs on, whose System resource scheduler is on.
  Its place follows Automatic (`TaskPlacement.followsAutomatic`): no computer named for it, its parent or its project.
  It is not kept there ("A keep"), the captain did not move it there, and no move the app asked off that computer was cancelled (`WaitMove.stays`).
  Nothing would hold its move past its turn:
  no run of it going in the line,
  and no settling merge,
  open page or open independent review,
  since its waiting run would otherwise leave the line for a move that cannot start.
- **Where.**
  To a computer the line's notice would offer (`lineDestinations`):
  it takes work,
  is inside its work hours ([Devices](devices.md),
  "Work hours"),
  has a fresh empty line,
  no reported pressure that blocks admission,
  and fresh room for the most any of the task's waiting runs declares;
  and its move checks pass (`ComputerMoves.readMoveOptions`).
  That computer's own switch may be off, since its empty line then starts the run at once.
  Automatic then answers where the task may go with the question it asks at a start,
  that computer being busy and the others having room (`AutomaticPlacement.moveTarget`),
  so a standing direction or the task's own words keep it where it is as they would keep a new task from starting there.
  While a standing direction applies to the project,
  an answer that is unsure or failed moves nothing,
  unlike a start's,
  and is asked again after a quarter hour;
  with none applying the computer with the most room then takes it.
  With the `computer` decision use off nothing is asked, and the computer with the most room takes it.
- **Whose turn.**
  The most urgent task goes first, then the longest wait.
  Each move asked holds its declared room at its destination until its run joins the line there, or for `MOVED_PLACE_MS` after it lands, so several moves never pass that computer's room together.
- **How often.**
  At most once in 15 minutes for one task (`WAIT_MOVE_GAP_MS`), written on its record before the ask (`WorkShape.wait_move`), so a refused or lost ask counts too.
  A run that kept its place through a move carries the wait it brought,
  so on the computer it landed on its wait counts from when it was first seen in that line:
  the task moves again only after a new 30 minutes there,
  which begin again when its run is back from a second move that was refused.
  After a restart of the home that count starts again, which only makes it wait longer.
- **How.**
  The ask goes through the move path with `ComputerMove.waited`,
  the whole minutes waited,
  so everything under "A task that moves" holds:
  the run leaves the line keeping its place,
  and the task moves only once its crewmate's turn ends.
  Before it lands the same rule is read again (`WaitingMoves.landing`):
  a computer whose hours closed,
  whose line another run took or whose room went,
  or a task named or kept meanwhile,
  ends the move there and gives the run its place back;
  a computer with no current reading is asked for one first,
  since nothing else may be sampling it once the turn is over,
  and while it gives none the move waits and says so.
  Runs the app moved there before it do not count as another run,
  only by the room they take.
  Activity says it when the move is asked and when it is done, naming the wait and both computers, in every catalog language; the phone apps word the same saved facts.
  A move that does not finish wakes the first mate with `computer-move-unfinished`, which says the app may ask again, and a cancelled one leaves the task on that computer for every later wait.

The line's notice leaves these tasks to the app (`WaitingMoves.movesItself`), and reads where they may go by the same reach (`LineReach`).
Its card offers the rest, and a task the app tried and could not move:
no move check passed,
the answer was unsure or failed,
or the ask was refused, which the log says.

## On Windows

Windows has no process groups, so the app makes a named Windows job object stand in for each one (`WindowsJobs` in `src/core/placed/windowsProcesses.ts`).
The launcher runs under Git Bash, which numbers its programs itself, so it reads its Windows process number from `/proc/$$/winpid` and claims with that.
At the first claim the app makes the waiting wrapper lead a job of its own, named after the wrapper's number and birth stamp, and puts in it the programs the wrapper already started.
No program in the job may leave it, because Git Bash's programs leave every job that allows it, so a program the payload starts stays in it after its parent ends.
A program's group in the process table is the leader of the smallest job the app keeps that lists it, and 0 when none does.
A run started from a crewmate's shell leads a job made inside the shell's job, so the larger jobs that list a program are kept beside its group, and the command door's caller check counts a program in a crewmate shell's job as the crew's through any job made inside it (`docs/axi-commands.md`, "Never the crew's").
A job is alive while it lists a living program; after a restart the app reopens a saved hold's job by its name, and one it cannot open has ended.
Windows drops a job's name once no program holds a handle to the job, even while programs are still in it, so the app hands each program in a heavy run's job a handle to it that lets its holder only read the job, when the run joins the line, at each reading of the process table and when it reopens the job after a restart.
The handle can be inherited, so a program a holder starts while the app is not running takes one along unless the program starting it passes on only the handles it names; a run whose every holder ended while the app was not running, leaving only programs started without one, reads as ended after the restart while those programs run.
A crewmate's Pi shell starts detached, outside the job the app's process library puts its other children in, which would end every program in it when the app exits, so a run and a program a command left running outlive the app as they do on a Mac.
After admission the wrapper runs the payload as its child and exits with its status, with no native supervisor and no launch receipt.
It does not exec it: Git Bash's exec of one of its own programs, such as a script, ends the leader's Windows process, which the app reads as the run's end, so the leader lives exactly as long as the payload.
With no receipt, the line takes the launch from its own readings, so a run's startup charge ends as on Mac and Linux (#1979): at each reading with a process table, a running hold with no launch takes the earliest-born living program in its job other than its leader, born after the line last told its wrapper to start, or after its saved admission for a hold restored running after a restart (`tableLaunch` in `src/core/placed/loadRunCalls.ts`).
Each claim request the wrapper made was born before its answer, so none counts; a program Git Bash's exec started reads as having no parent, so its parent is not checked.
The line saves that program's identity as it saves a receipt's, and the first reading whose interval begins after that ends the charge ("Capacity and pressure").
A program that ends before any reading lists it leaves the charge until its group ends, and a claim repeated after a lost answer that a reading lists before its answer comes can stand for the launch.
Windows may give an ended leader's number to a new program while its job still holds one; the app then keeps that job as the number's group and makes no new job under it, so the new program leads none.
The process table, birth stamps (`win:` and the creation time in 100-nanosecond ticks), processor time and resident memory come from the system itself, never from a program the app starts.
Windows keeps a program's parent number after the parent ends and may give that number to a newer program, so a parent missing from the table or born after its child reads as no parent.
The leader is started by an exec that Git Bash makes a new Windows program, so it reads as having no parent; the wrapper names its caller instead, the outer wrapper's Windows number from `/proc/$PPID/winpid`, as `claim --caller`.
The app takes a named caller only for a leader with no parent it can read, records it with its birth stamp, and takes the waiting run out of the line when that program ends, as it does on Mac and Linux.

The memory reading (`readResourceMemory` in `src/main/host/resourceMemory.ts`) finds the WSL 2 machine by name in the same system process table, as the one program called `vmmemWSL`; none or more than one, such as another account's machine, gives no machine figures, and the older inbox WSL's shared `vmmem` is left as it was.
Only while this computer's line holds a run, waiting or running, does it read Linux's `MemTotal` and `MemAvailable` inside the machine: `wsl.exe --list --running --quiet`, then `wsl.exe --distribution <first listed> --exec cat /proc/meminfo`, each within one second, started with the sample so it adds no time.
It never calls `wsl.exe` while the line is empty, so an idle machine stops after WSL's own idle timeout as it would without the app, and it reads only a distribution that is already running, so it never starts WSL.
A failed or slow read, or a `MemTotal` not below installed memory (a WSL 1 distribution reads Windows' own memory), leaves Linux's figures out and the reading counts as before.

## The journal

Beside its saved holds the line appends one JSON line per event to `load/journal.jsonl`, with the wall-clock time, task id, hold and declaration.
Each line about a run whose task priority is not normal names it (`priority`), and one ranked by an owed rebuild says so (`rebuild`).
It records a run joining the line and how many runs wait ahead of it, each admission with the capacity it compared against and its basis (measured capacity, installed memory for a lone run, or a recorded override) and, for a run that passed the first in line, that run's hold, a blocked front with that capacity and which passing rule applied (`window` while smaller runs may pass, `closed` after `PASSING_WINDOW_MS`) or a null capacity and the pressure level, an admission that lapsed uncollected, a program that exited with its leftovers' resident memory and its peak so far, each release and why, a running run's release with its peak (`peakBytes` and `readings`, or `readings: 0` when no reading measured it), each refused claim and its words, and the line stopping and resuming ("When the holds cannot be kept").
A running run's exit and release entries add `countedSinceRestart: true` when the app restarted while it ran: its peak and readings then count only the readings since, so `readings: 0` there means the restart came after its last reading, not that nothing ever measured it.
A blocked front is written when the front, its reason or its passing rule changes, not on every two-second pass.
A run the disk holds is written once when its hold begins, with its disk's free bytes (`diskFreeBytes`).
The file keeps its newest lines within `JOURNAL_MAX_BYTES`; the oldest half drops.
Entries are written one after another in the order the line gave them,
off the main thread,
so a claim,
a cancel or a pass never waits for a busy disk (`src/core/placed/loadJournal.ts`,
INF-17611);
a quit waits for the entries already given,
and a crash can lose the ones still waiting to be written.
An entry the disk refuses, such as on a full disk, is lost alone: a part of it that was written is cut off again, so the entries after it stay whole.
The journal is a record for reading later: a failed write never changes admission, and the saved holds stay the truth.
It stores no command, arguments, environment, process identity or credentials.

## A run that ended

When a run leaves its line, the line keeps what the task's time needs of it in `load/ended.json` beside its saved holds, built by one function on every computer, the home's own included (`lineEndedOf` and `endedRunOf` in `src/core/placed/loadEnded.ts`), on Mac, Linux and Windows alike.
It keeps the task, the run's id, how it left, its declared processors and memory, its peak (`peakBytes`, `readings` and `countedSinceRestart`, as its release entry writes them, the last carried to the home's kept run too, `load-ended-restart.md`), and when it joined, was admitted and left on that computer's own clock; never its command, arguments, environment or process.
How it left is `released` when its group ended after its wrapper was told to start it, `cancelled` when its task cancelled it, `left` when it left before its wrapper was told to start it (its caller or group ended, or its task moved, while it waited or before its wrapper collected its admission), `lapsed` when it left while its admission had lapsed uncollected, and `refused` when it could never fit its computer.
An admission no wrapper collected never ran, so only a run whose wrapper was told to start keeps an admission time.
The file keeps at most `ENDED_KEPT_MAX` (1,000) runs, oldest dropping first, so a home that never keeps them, such as one on an older app, cannot grow it for good; its save is best-effort like the journal's.

Each answer to an order that names what the home kept (`endedKept`, empty or not) carries up to `ENDED_PER_ANSWER` (100) of them, oldest first, as lengths read when it answers: how long ago it ended, how long it waited, and how long it ran (`ended`, `load-ended-runs.md`).
The home places each on its own clock from when the answer arrived, so no two computers' clocks are compared (`keptLoadRunOf`, `src/core/tasks/keptLoadRuns.ts`), and keeps it on its task through the task record's writer (`TaskService.keepLoadRuns`) as a host note whose `ref` names the run and whose `data.heavyRun` holds the facts and the computer, null for the home's own.
That note is timeline evidence, never a row of Activity or a feed line, and `journal: true` keeps compaction from folding it.
A run its task already holds is not kept again, so a run answered twice, late or after a restart is kept once.
The next order names the runs the home kept, or whose task it does not have (`endedKept`), and that line drops them; a run the home failed to keep is named nowhere and comes again in the next answer.
The home's own line hands its ended runs to the same keeper on each two-second pass (`ComputerLoads.refresh`).
An older computer answers no `ended` list, so the home keeps nothing from it; an older home sends no `endedKept`, so the computer answers no runs to it and keeps them for a home that will keep them.
The task's Timeline reads each kept run's wait and run ([Task record](task-record.md), "Where a task's time went").

## What the task shows

The task record keeps measured Use unchanged and adds a separate Run row for its declared runs.
Waiting says which computer, why it is waiting, and the declared processor and memory amounts.
A run behind others says how many runs wait ahead of it, including later runs that are more urgent or whose task holds less; running runs are not counted.
A waiting run whose task is not normal says so first: urgent, high priority or low priority (`priority` on the run, present only when it is not 2); the waiting wrapper prints the same `priority` number to the crewmate, and the first mate's `line-wait` wake carries it on the task's offer.
A waiting run ranked by an owed rebuild says in place of its priority that it goes ahead because it rebuilds an approved change (`rebuild` on the run),
and the waiting wrapper prints why to the crewmate (`goesAhead`).
A waiting run says how long it has waited in whole minutes, or under a minute.
Every run carries its age (`ageMs`), the milliseconds since it joined, which the computer that owns the line computes from its own saved join time, so no two computers' clocks are compared.
A running hold also carries `runningMs`, the milliseconds since admission, when that time was saved, and `quietMs`, its quiet stretch ("A quiet run"), when its processor time is read.
The age, the quiet stretch, the free room of the run first in line and a held run's free disk move with every reading, so neither the feed's push on a task change nor the home's presentation counts a difference in them alone as runs that moved (`loadRunsKey`); the feed's two-second push still carries both to the task record.
The first mate's crew line names a task's run waiting in its computer's line from a fresh reading: which computer and when it joined (`line_wait`), so the row changes when the wait starts, moves to another computer or ends, never when only its place in line moves; `crew_status` adds how many runs wait ahead and the owner's latest time waited (`line`).
There the task's oldest job, the shell or client job that runs the waiting wrapper, reads `waiting in line` rather than `running` (`job`) while its run waits.
The crewmate's own reminders about that job are the steer at its check-back's time and the ask for a check-back 15 minutes after a turn ended with it running.
Both are in `docs/report-sort.md`, "A check-back on a running job".
They say its heavy run has not started, how long it has waited in which computer's line, how many runs wait ahead and what it starts once.
The join time is placed on the first mate's own clock from the owner's age and holds still while later estimates land within a minute of it, and a farther estimate replaces it; an age no date can place leaves `line_wait` out.
A waiting run its disk holds says it waits for disk space and how many GB that disk has free, in place of its other reason ("The line holds new runs on a low disk").
The run first in line, when it waits for room, says how many processors and how much memory are free, from the room the line last compared it with (`free` on the run); the waiting wrapper prints the same room to the crewmate.
A waiting run whose ask is more than half of what this computer gives one run with nothing else running (80 percent of its processors, or installed memory less the margin) gets a warning in its claim answer, which the waiting wrapper prints to the crewmate (`large` on the claim answer, worded by `loadLargeWords` in `src/core/placed/loadWords.ts`, INF-10863).
Such a run starts only when the line is nearly empty, and once its passing window ends nothing starts behind it, so the warning names its ask against that room and tells the crewmate it may cancel the run and ask again for less, at the end of the line.
It is a warning, not a cap: only the crewmate knows whether its program can use fewer workers, and the line admits the run as before.
Running shows the same declaration with its admitted state; it never calls that declaration measured use.
A running run whose program ended while processes it left live on says so and how many are left (`processesLeft`) in place of Running.
A lost connection preserves explicitly unavailable last-known run state instead of implying the run ended.
The row adds no control or task status.
Living declarations count as background work for the existing task witness, even after the requesting shell exits; a remote declaration must still have fresh contact.

The optional load facts ride the existing computer-resource view and its two-second feed.
The authenticated `inf:computer:load` order carries only already-recorded overrides,
the computer's System resource scheduler switch (`scheduler`,
"When the scheduler is off"),
the tasks moving off that computer ("A task that moves"),
the priority of each open or active task placed on that computer that is not normal (`priorities`,
by task id) and those of them that owe an approved change's rebuild (`rebuilds`),
so a task's first run there is ranked when it asks,
and the ended runs the home kept (`endedKept`,
"A run that ended");
it returns line facts and the runs that ended there,
never process identities or commands.
The home reads those priorities from the task record and the owed rebuilds from it and the projects' batch records, and sends the order again as soon as a write to either changes one of them.
A computer without this change reads past `priorities` and keeps arrival order; a home without it sends none, so every run there is normal.
A computer that does not know `rebuilds` reads past it and ranks those runs by priority alone.
The home reads standing overrides through `TaskService.passingOverridesForComputer`, seeking only non-null permission overrides and joining their execution computer and evidence head by task id, without composing task records.
Closed tasks remain eligible because a declared process group can survive its task closing; `overridePasses` retains the recorded hold and version scope.
Every computer that takes work runs the home's contract major, so the home asks each one for its load and grants it the load capability, except an older one whose switch reads off ("When the scheduler is off").
The iPhone and iPad app retains its existing surface and ignores these optional facts.

## Checks

`src/core/placed/loadLine.integration.test.ts` runs real native wrappers through the task channel with a recorded ordinary-use Mac reading and explicitly supplied pressure states.
It exercises queue order, a fitting run passing a blocked first in line only during its window, the room the first in line prints, the minutes a waiting wrapper prints, the warning a waiting wrapper with a large ask prints, a run too big for its computer refused at once, unchanged streams and exit status, pressure admission, unknown and stale readings, interrupted claim commands retaining their identity and hold, revoked waiters, surviving descendants, restart restoration, failed state writes, nested demands, an outer hold kept through a process-table reading older than its admission so its nested run rides it, recorded overrides, and an urgent run that joined later starting first with its wrapper naming its priority while no less urgent run passes it.
It also reads the reason an approved change's rebuild prints while it waits (`goesAhead`), which no other waiting run prints.
`src/core/placed/loadWrapper.integration.test.ts` runs the real wrapper and native supervisor behind a stand-in launcher:
the caller's error output and descriptors kept run after run,
the program starting only once the outer wrapper took the started signal,
a run ended by `pkill` with a hangup,
interrupt or termination signal while the outer wrapper gets no processor time (Linux only) ending with that signal's status and its `ended:` line,
and a program that catches one of them keeping its own status.
`src/core/placed/loadLostConnection.integration.test.ts` cuts the way between real native wrappers and the task channel: a waiting run keeps its hold and starts only once the app answers again, and one whose key went meanwhile ends; behind a stand-in launcher it runs the real wrapper through every order of a first wait or timeout and up to four more waits, lost connections and timeouts before a start or a refused key, and holds the limit of 150 lost claims in a row.
It also loses a started run's first receipt and checks that a later run is admitted once the repeated one is saved and an interval measured,
and runs the real receipt worker through every order of up to four lost connections,
timeouts and interrupted answers before a saved launch or a refused key,
with the same limit.
`src/core/placed/loadRefusedStart.integration.test.ts` has the system itself refuse processes to that wrapper, launcher and supervisor, through the process limit one shell sets for its own children:
every order of up to two waits,
lost connections,
timeouts and refused starts after a first wait or refusal,
one on Linux,
before a start or a refused key,
keeps one process number and starts the program once and only when told;
a row of refusals longer than the two spells seen does too;
a termination signal at each tenth of a second of a refusal's cadence, and one to the waiting shell alone while its claim is held, ends the run;
and a run whose program itself is refused ends on a signal before it starts, or, on Linux, where a running program's limit can be raised, starts it once when it can.
`src/core/axi/channel.test.ts` checks the launcher's transport-timeout and lost-connection classification and that an interrupted non-load action remains terminal rather than gaining retry permission.
`src/core/placed/loadEnded.test.ts` covers a run that ended: what the line keeps of each way it leaves, the lengths it answers on its own clock, the home placing them on its own, the file's bound, and a restart that cut a running run's count marked in its release entry, its record and the home's copy.
`src/core/tasks/keptLoadRuns.bounded.test.ts` checks on the real line, home receiver and task writer that every run that ends is kept on its task exactly once, in every order of answers, lost answers, lost orders and restarts up to its bound.
`tests/e2e/task-heavy-run-kept.spec.ts` walks it in the app: a run on the first mate's computer kept once with no command, read on the Timeline tab as Checks and Waiting in line and still there after a restart, and a run that ended on a joined computer before its app started, kept once that computer is in reach and gone from its saved list.
`src/core/placed/loadLine.test.ts` covers how long a run has waited, read at the home as its owner counted it, and its join time across a restart, an update and a failed save, an exited program's reservation dropping to its leftovers' use, a bounded check that a waiting or running run leaves the line once its group holds exited processes alone, in every leader and group state up to two other processes, with how many living processes a run whose program ended left and its words, a waiter whose caller ended leaving the line, a run admitted after a reading began staying through that reading with its nested claim riding it, the journal's entries and size, a Windows run's launch taken from the table on the #1979 reporter's 24-processor numbers and a later reading letting a run beside it start, a restored running run's from a program born after its admission, and a bounded check of which program the table gives as a Windows launch, in every leader state with up to two other programs.
`src/core/placed/loadLineDisk.test.ts` covers the disk hold on the real line: a bounded check over every free space just under, at and over the floor on two volumes, a task the reading lists nowhere, and with and without a recorded override, a run already going kept when its disk falls, held runs starting in their usual order once the disk reads more, a reading older than a minute holding nothing, and the Run row's words; the native-wrapper case in `loadLine.integration.test.ts` holds a real wrapper on a real sampler's reading of a real task folder at 6 GiB and starts it at 12 GiB, and `tests/e2e/task-load.spec.ts` shows the wait on the task record at 6 GiB.
`src/core/placed/loadJournal.bounded.test.ts` holds and refuses each step of the journal's writes in turn,
over a missing,
a short and a full journal,
and checks that every other entry is kept whole and in order,
and that a claim is answered while the disk holds the journal's write.
`src/core/placed/loadSaves.bounded.test.ts` holds and refuses the line's saves on the real line:
the app goes on and a claim hears nothing while the disk holds one,
a start is told only once it is saved in every order of 4 events,
and a restart's kept place is on the disk before the holds stop listing its run.
`src/core/placed/loadLineOrder.test.ts` covers the line's order: a run too big for its computer refused and released, the warning a waiting run asking over half of an empty computer gets and its words, the 5-minute passing window and its journal entry, its bound under a stream of small runs, runs starting by priority with a less urgent run never passing and a put-back first in line keeping its window time, a seeded property check of the ordering rules with generated priorities and priority changes, the run whose task holds the least starting first and passing the first in line only for a task holding no more, with a seeded property check of that order over generated arrivals of several runs per task, ends, readings, measured memory above declarations and clocks, what "ahead" counts, and a dropped wait's place.
`src/core/placed/loadLineRebuild.bounded.test.ts` checks an owed rebuild's rank on the real line:
every mix of priorities and owed rebuilds over three waiting tasks,
with the rebuilds owed,
declared and after a restart,
and every pair of a blocked first in line and a later run that fits,
inside and past the 5 minutes.
`src/core/orchestrator/owedRebuild.test.ts` covers when that rank starts and ends,
through the saved batch record,
the kept approval and a declared repair,
on the home's line and in the order another computer gets.
`tests/e2e/rebuild-first-in-line.spec.ts` starts five real runs one at a time in the running app and reads the order they start in and the record's words.
`src/core/placed/loadRestartPlaces.test.ts` covers a place an app restart ended: a run first in line keeps its spent passing window when it takes the place back, a claim before the app's first reading takes it as the line sees the old group end, the place survives further restarts and goes a day after the app last opened or when its task closes, and another declaration or another task never takes it.
`src/core/placed/loadLineRestart.bounded.test.ts` checks on the real line, in every sequence of 4 restarts, claims with the same or another declaration, newcomers, ends while the app runs and 3-minute waits, that the waiting runs read in first-join order with their first join times, and that with room for one more run the first of them starts, so a place away reserves nothing.
`src/core/placed/loadLineKilledRun.bounded.test.ts` checks on the real line, in every sequence of 4 of the app ending with every run or with only the waiting ones, a started run ending, leaving a process behind or being cancelled, its task asking again and a newcomer asking, that each run waits since its first join only when the app's end ended it; it also covers that run rejoining first in line, one whose leftover process outlives the restart, and an app that ends just after a cancel's signal.
`src/core/placed/loadRestart.integration.test.ts` runs real native wrappers through the task channel on a saved line: three runs wait, the channel and line close as at an app quit so the wrappers end, and after the line reopens and 3 minutes pass, the runs asking again in reverse order wait in their first order with their first join times; and a started run killed with the app rejoins ahead of a run that joined after it, while one that had finished before joins at the back.
`src/core/placed/groupOwners.bounded.test.ts` checks on the real line,
with stand-in signals,
that every program leading a process group in a recorded process table takes a place only for the task it runs for,
whichever task asks,
that a saved hold takes a signal only where its group was shown to be its task's,
in each state and before and after the first reading,
on Windows never for a launch the table shows,
that the line asks the system whether a saved run's group exists only under that same proof and never about group 1,
that a hold on the system's first process leaves as the app opens and keeps no ended run,
and that no such hold sends a quiet-run notice or credits its task with another program's use.
`src/core/core.lineOwners.integration.test.ts` starts the home and a computer that runs work and checks that each one's own line refuses a real program until its shells name it as the asking task's.
`src/core/placed/quietRun.test.ts` covers a running run's quiet stretch from recorded process tables, beginning again when its processes work and absent while their processor time cannot be read, and the crewmate's one wake with what the run holds and how many wait, only while another run waits, never for a closed task or a run its lane already heard.
`src/core/placed/loadLineScheduler.test.ts` covers a line whose scheduler is off: a claim with no reading, or larger than its computer, starting at its first claim with its id and a `scheduler-off` journal entry, the line's answer and a task's read saying so, the load command's help naming it, and the runs it started counting once it is turned on.
`src/core/placed/waitAnswers.bounded.test.ts` checks on the real line, in every sequence of 4 events among the first waiting run leaving, room for one run, memory pressure rising or easing, 50 ms and a whole hold passing, that a held claim hears a start or an exit at once and any other wait in its turn, and that in lines of 188 and 600 runs one change spreads the asks that follow.
`src/core/placed/loadLineScheduler.bounded.test.ts` checks on the real line, in every sequence of 4 events among a new run's claim, every waiting wrapper claiming again, turning the scheduler off or on, a running run ending and a reading under critical pressure, that each running run keeps running and that while it is off every run that claimed is running.
`src/core/placed/loadLineScheduler.integration.test.ts` runs the real wrapper through the task channel on a computer under critical pressure whose scheduler is off: a second run starts beside a held first one with its peak line and no wait, and a third is cancelled running by its id.
`tests/e2e/system-resource-scheduler.spec.ts` turns the switch on by keys in Settings -> Devices on a fresh launch where it reads off, finds its Activity line, and reads it on again after a relaunch.
`src/core/placed/schedulerSwitches.test.ts` covers the switches the home keeps: off on a fresh install, the update rule for the home and for each work computer by its first answer, a click kept across a restart, the load command granted on an older computer only while its switch is on, and an unreadable file keeping every line on and turning nothing.
`src/core/placed/computerLoads.test.ts` covers the priorities the home sends a computer,
those of its placed tasks not at normal,
the order sent again when one changes,
a low task's first run there never passing a normal first in line,
no new window after a restart once the home's order arrives,
a priority written to the task record reordering the home's own line at once,
and a work computer's line ranking by them while an order without them keeps arrival order,
an owed rebuild ranking there also after a restart,
and the scheduler switch the order carries,
absent until the computer's first answer decides it,
starting a claim there at once.
`src/core/placed/uncollectedAdmissions.test.ts` covers an admission no claim collected: it lapses at two minutes and the run behind it starts, and it rejoins in its place on its wrapper's verified claim; it checks every order of five events (a reading, a timer pass, a verified claim, a claim on an unreadable table, two minutes passing and a restart) on the real line against three rules: a run its wrapper may have been told to start stays running, an uncollected admission stops counting at a pass two minutes after it, and a lapsed run waits until its wrapper's verified claim.
`src/core/placed/loadCancel.test.ts` checks on the real line that only a run's own task can cancel or list it, every asking task against every hold, and that a cancelled waiting run keeps no place and its wrapper cannot join again, in every order of the sampler's pass and a held claim; it also covers the kill after the grace, a group that outlives the kill, a run that ends while its cancel reads the table, a reused process number, which is never signalled, and a bounded check that a cancel signals a group only while a process in it lives and the run leaves, in every leader and group state up to two other processes, with Mac and Linux signal answers, and a Mac refusal over another user's living process still refusing.
`src/core/placed/loadOwnPlace.integration.test.ts` runs the real wrapper through the task channel in a working copy whose settings file lists one of its scripts, and checks that the listed script starts at once from a folder inside it with no hold or journal entry, keeping its output and exit status, while an unlisted program and a project listing none still take a hold.
`src/core/placed/loadPeak.test.ts` checks on the real line that the peak a wrapper reads is the one its release entry writes, in every order of readings, the program's end, the request and the group's end, that a run no reading measured says so, that a cancelled run's release keeps the cancel as its reason when the request sees its group end first, and a bounded check that the answer says the task cancelled the run exactly when the cancel found its program running, for a program running or already ended at the cancel and every order of the group's end, the request, a sampler's pass and a second passing; `src/core/placed/loadPeak.integration.test.ts` runs real native wrappers through the task channel with real process readings and checks the end line after the program's output and its release entry.
`src/core/placed/loadCancel.integration.test.ts` runs real native wrappers through the task channel: each task's listing shows only its own runs with their commands and folders, another task's cancel is refused, its own cancel stops a waiting and a running run with the ended line each, and a real `pkill -f` prints the ended line; with a real keeper outside a run's group that never collects the processes it moves there, a run whose group holds only zombies when its program ends leaves the line with its peak, and a run whose program left a living process says so in its end line and listing and its cancel ends it.
`tests/windows/powershellAxiCheck.ts`, from the installed Windows check, reads each PowerShell's running payload through the command door's caller check as the crew's from its run's own job, and cancels a run in each PowerShell after listing it and expects exit status 143 with the ended line, then the line saying the peak was not measured beside its declaration, since the check feeds the line readings without a process table.
`src/core/placed/overAsk.bounded.test.ts` checks the rule of "A run past its ask" over every order of six stretches of memory readings and of seven processor readings,
a missing reading and a restart among them,
and on the real line that telling signals,
pauses and re-queues nothing;
`overAskNotice.test.ts` runs the voice run's own figures through the line and the notice,
and holds that the room a waiting run gets does not change with the footprint.
`src/core/placed/graphicsStretch.bounded.test.ts` checks the rule of "A run that fills the graphics chip" over every order of five stretches of readings,
an unknown fact and a restart among them,
and on the real line that telling signals,
pauses and re-queues nothing;
`graphicsUse.test.ts` runs the voice run through the line and the notice over a restart of the home,
holds that a waiting run's answer does not change with a full chip,
and holds a task's share and a panel's figure,
absent where the chip does not answer.
`src/core/placed/macGraphics.integration.test.ts` runs only on a Mac and reads the driver's entries,
through the process that reads them,
beside `ioreg`,
which prints them.
`src/core/placed/graphicsReader.integration.test.ts` ends that process in the middle of a read,
and hangs it there,
and holds that the process list still comes back without graphics figures;
`src/core/placed/graphicsReader.bounded.test.ts` checks the reader's rules over every order of six things the process can do.
`src/core/placed/heldMemory.test.ts` holds what a task's share, its words and a tied machine count.
`src/core/placed/processResources.test.ts` exercises declared-group attribution, PID reuse and explicit nested roots using recorded process metadata.
`src/core/placed/windowsProcesses.integration.test.ts` runs only on Windows,
in the Windows check's tests job:
it reads the real process table,
connection table and working folders,
keeps a job's programs after its leader ends,
runs a heavy run through the real launcher under Git Bash to its exit status,
and checks that the line takes a native and a Git Bash program's launch from the real table,
so a later reading lets a run beside it start.
`src/core/jobs/jobStop.integration.test.ts` runs a task's background job through the real job manager, task channel, load wrapper and line: on a Mac, its owner's `cancel` stops the job and the heavy run it placed in a group of its own, and says none of the processes it found still runs; on Windows, in the Windows check's tests job, a job whose heavy run in Git Bash starts two disposable sleepers is stopped by its id, by its task's end and by the app's quit, and Windows' own process list shows none of its programs left and the run out of the line.
It also checks that the line refuses a program the task did not start,
on Windows making no job for it,
and takes a task's own run:
on a Mac and Linux one its ended shell left behind,
which its task can cancel,
and on Windows one from a Claude crewmate's shell.
`src/core/placed/loadCancel.windows.integration.test.ts` runs only on Windows, in the Windows check's tests job: a run of a native program and one of a Git Bash script running two `sleep`s, each through the real launcher under Git Bash, task channel and line, cancelled by its id as a crewmate cancels it, exits 143 with one ended line before its peak line and the script's later work never runs, and a Git Bash script that ends on its own keeps its status with no ended line.
`src/core/placed/windowsJobRestart.integration.test.ts` runs only on Windows, in the Windows check's tests job: a separate Node program leads a run's job through the real `WindowsJobs` as the line does and exits, and the job is reopened by its name while its program runs, and after its leader ended leaving a program it started once that Node program had exited.
This project's own local phone gate and journey runs declare their runs through this command (`docs/testing.md`, "A local heavy run's place").
