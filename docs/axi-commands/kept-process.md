# The kept command process

One process runs every task command, each in a thread of its own (`src/core/axi/axiProcess.ts`): a utility process in the app through `HostCapabilities.axiProcess`, a plain `fork` in tests.
The app keeps it because ending a process costs the window:
Chromium waits on the app's main thread until the system has collected a helper it is done with,
usually 9 ms and up to 267 ms on a busy Mac (INF-21502).
A process for each command cost that about 130 times a minute with a busy crew,
and 163 of those waits in one alpha's nine hours froze the window for 50 ms or more.
Ending a thread waits on nothing in the app.

`CommandProcess` (`src/core/axi/commandProcess.ts`) is the app's side.
It gives each command a number it never gives again, and every message about the command carries it (`src/core/axi/protocol.ts`).
The app keeps which task each number came for, so the process is told no task's name.
The rule:
whatever order overlapping commands start,
ask,
finish,
run late or lose their thread or process in,
each request a command makes reaches its own task's tools,
and each command hears one answer,
its own.

The app ends the process, and the next command starts another, when:

- it had nothing to run for five minutes (`IDLE_END_MS`);
- it left a command unanswered for a minute, since what held that one up may hold the next;
- it already runs 16 commands (`COMMANDS_AT_ONCE`), since a process keeps over half the memory its threads held at their most;
- the app quits.

A process with commands still running ends only after the last of them.
One that ends on its own answers each of its commands as stopped.

`commandThreads` (`src/core/axi/commandThreads.ts`) is the process's own side.
It passes messages between the app and the threads and loads no command, so a command that never yields holds up only its own thread.
A thread runs one command at a time, and at most two stay for the next ones (`IDLE_THREADS`), since loading the commands into a new one takes about 0.2 seconds of a processor and 45 MB.
The commands themselves are in `src/core/axi/runCommands.ts`, which only a thread loads.

`commandProcess.bounded.test.ts` runs both sides' real code through every order of two commands' events with up to two faults:
a thread or a process that ends, a command given up, or five quiet minutes;
and, where a process may run only one of them, with up to one.
`channel.test.ts` runs overlapping commands of two tasks through the real launcher and process, which goes on after them.
