# The crash file

When Infinitary's main process crashes, it leaves a crash file on that computer, so a crash can be explained after the fact.
The main process is the background one that holds the core, not a window.
INF-17458 is why: an alpha ran out of memory while it answered a paired window, and nothing left on disk said which answer it was making.

Nothing sends the file anywhere: `crashReporter` starts with `uploadToServer: false`, and a feedback report never carries one (`docs/feedback.md`).
A home move and a standby copy leave it behind, since neither carries the folder it lives in.

## Where it is and how many stay

The files are Electron's own minidumps, in the `Crashpad` folder inside the running app's Electron data folder (`userData`), about 1.5 MB each.
A fresh one is in `Crashpad/pending`, or `Crashpad/reports` on Windows, and Crashpad may move it to `Crashpad/completed` later.
An app that runs work with no window (`docs/helper.md`) keeps its own under its `chromium` folder.
Every build keeps them, stable and alpha, on every system.

The newest five stay (`CRASH_FILES_KEPT`, `src/main/crashFiles.ts`).
The app sweeps the folder at each start and whenever a file lands in it.
Windows refuses to delete a folder while a program watches one inside it, the program deleting it included.
A work run whose home removed its computer therefore ends the watch before it deletes its folder (`letGoOfFolder`, `src/core/helper/cli.ts`; `docs/helper.md`, "Removed").
`src/main/crashFile.windows.integration.test.ts` holds this on Windows.

On a Mac, a program the app starts inherits its crash handler, so a crewmate's own program that crashes, or a window's page, leaves a file in the same folder.
The sweep removes each of those, since it holds another program's memory and would push the main process's files out.

On Linux the file is written by a signal handler, so nothing may listen for the signals of a fault, such as SIGTRAP when the main thread runs out of memory and SIGABRT when a helper thread does: Node would replace that handler and leave no file (`src/main/faultSignals.ts`).

## What it holds

The app adds four named values (`src/main/crashFile.ts`):

- `answering`: the channel of the answer to another computer or phone the process was making, such as `inf:session:roster`, and absent when it was making none.
  It covers a home's answers to its devices and a work computer's answers to its home (`whileAnswering`, `src/core/connection/answerNote.ts`).
  A task's record is written over several turns of the main thread, and each of them names it; between two of them nothing does.
  A channel the other end made up is never noted, since its words would ride the file.
- `main-heap-used` and `main-heap-total`: the main thread's JavaScript heap in bytes, noted every five seconds and as each answer begins.
- `main-heap-read-at`: when those two were read.

When the main thread's heap runs out, Electron adds its own figures under `electron.v8-oom.`.
Those can be read in the middle of a collection and come out far too small, which is why the app keeps its own beside them.

The app never adds an answer's content.
A minidump does hold each thread's stack and registers, so a file **can still hold fragments of private memory**, such as part of a message that was on a stack.
Treat one as private: read it on the computer it is on, and never attach it to an issue.

## What a helper thread's crash leaves

When a worker thread's heap runs out, the whole process falls and the file is made as usual.
It holds the thread that failed and its native call stack, the main thread's heap figures above, and `answering` when the main thread was making an answer at that moment.
It does not hold Electron's `electron.v8-oom.` figures, how full the worker's own heap was, or which of the app's workers it was.
`answering` then says only what the main thread was doing, not what the worker was.

## Reading one

`crashNotes` (`src/main/crashFiles.ts`) reads the named values from a file's bytes.
The stacks need a minidump reader and Electron's symbols for the version that crashed.

`tests/e2e/crash-file.spec.ts` runs the built app out of memory, on its main thread during an answer and on a worker thread, and reads the files it leaves.
