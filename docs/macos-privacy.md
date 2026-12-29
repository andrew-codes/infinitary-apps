# macOS's privacy questions and the crew's programs

macOS protects the folders where other apps keep their private data.
When a process the app started reads one, macOS asks a person "Infinitary would like to access data from other apps."
Documents, Desktop, Downloads, removable and network volumes and cloud files each have a question of their own.
It names Infinitary because Infinitary started the crewmate,
and the crewmate never sees the dialog:
its command waits until a person answers or stops it,
or,
on a Mac nobody is using,
until the app ends it ("A question nobody sees").
A crewmate's search of the whole disk or the home folder is what walks into those folders (INF-1217).

## Fewer searches

A crewmate names a folder instead of searching for it:

- A crewmate's `tasks` with `projects` true lists every project's key, name and folder on the computer where the first mate lives (`TaskQueryReach.projectFolder`, `src/core/tasks/taskQuery.ts`).
- A by-key `tasks` read names `computer`, the computer the task's crewmate ran on, and `evidence_folder`, its evidence folder there (`CrewToolHooks.taskQueryReach`), so a file on another computer is a gap to report rather than a search.
- The crewmate's evidence note says to search only folders it can name, never the whole disk or the home folder (`crewmateKeepingNote`, `src/core/pi/piResources.ts`).
  It sits in the crewmate's prompt, the same words for every task, while the task's messages name its own folders (`foldersNoteFor`).

Nothing blocks a crewmate that searches widely anyway; that search still raises the dialog.

## The dialog's reason

The app ships `NSAppDataUsageDescription` in `electron-builder.yml`, which the local app's config inherits, and `tests/release-contract.test.ts` holds its words.
They say a crewmate's search reached another app's files and that Don't Allow is usually fine.
The dialog shows the same words for every such question, so they cannot name the task; the task's own record does (below).

## What the log says

On macOS the app reads macOS's own privacy log while it runs,
on the home and on every Mac that runs work for it,
with `/usr/bin/log stream --style ndjson` and a predicate on tccd's `AUTHREQ_` lines (`src/core/privacy/privacyLog.ts`).
A live read needs no password on an administrator account; where it cannot start, nothing is watched.
One reader serves the question watch below and the microphone and camera watch, and is begun again when it ends, after 5 seconds, doubling to 5 minutes (`sharedPrivacyLog`).

One request's lines share a `msgID`:

- `AUTHREQ_CTX` names the permission, and `preflight=yes` when the program only asks whether it is held.
- `AUTHREQ_ATTRIBUTION` names the app macOS holds responsible and the program that reached the data.
  A program that reached it for itself has no responsible app.
- `AUTHREQ_PROMPTING` says macOS shows its question.
  While one question is on the screen the next waits; its context and prompting lines repeat, with no new attribution, when its turn comes.
- `AUTHREQ_RESULT` names the answer.
  It is written when a person answers, also long after the program ended.

A program that reaches a folder whose question already stands is held too, with no line that names the folder.
All it leaves is the check macOS makes first, whether the program has Full Disk Access.

The same check with nothing after it also comes from a program macOS refused silently, which goes on.
Only the program's own stack tells the two apart.

`tests/fixtures/privacy-log/folder-questions.ndjson` is such a log, from a disposable virtual Mac.

## The questions it knows

`MACOS_QUESTIONS` (`src/shared/macosQuestions.ts`) is the one list:
other apps' data,
Desktop,
Documents,
Downloads,
removable volumes,
network volumes and cloud files,
each with macOS's name for the permission and the catalog's name for the place.
Any other permission macOS shows a question for gets a general name, `any`.
The microphone and the camera are never listed: their program is ended instead (below).
Another question is one more entry there and its catalog message.

## The question watch

`QuestionWatch` (`src/core/privacy/questionWatch.ts`) is the same on the home and in a work computer's helper:

1. It keeps a request whose program this app started, or the app itself, by the rule the microphone and camera watch uses (`startedHere`).
2. A request with no answer after half a second (`ANSWER_WAIT_MS`) is a wait, the app's own read included; one whose prompting line comes first is a wait then.
   A request macOS answers from an earlier choice shows no question and is never told.
3. It finds the program's task by what the app started, else by its working folder (`taskOfProgram`).
4. A program with a Full Disk Access check and no line of its own a second later (`HELD_AFTER_MS`) may be held behind another's question. macOS also refuses that check silently and the program goes on,
   so the watch reads the program's stack with macOS's `sample` (`heldInOpen`):
   it is a wait only when one thread stayed inside `open` for the whole second.
   It takes the standing question's name when only one stands, else the general one.
   A line of its own while its stack is read tells that it goes on, and an answer to a question meanwhile has the stack read again.
   While it waits, its stack is read again after 10 seconds, then after twice as long each time, up to 2 minutes, one read at a time, and its wait closes once it goes on.
5. A wait ends once:
   with macOS's answer,
   when its program ends,
   or when the log reader ends,
   after which no answer can be heard. macOS logs no program's end,
   so the watch looks every 2 seconds while something waits.
6. The question outlives its program.
   It counts as standing until macOS logs its answer.

### A question nobody sees

On a Mac nobody is using, nobody sees the question, so the computer that holds a crewmate's command ends it, also while the home is out of reach.
It ends one only when all of these hold, read again right before the end:

- macOS has not answered the question for 2 minutes (`UNSEEN_END_MS`),
  counted from the oldest question of the program's own that still stands,
  or,
  for a program held behind another's,
  from when it was held or an answer last came.
- Nobody uses that Mac: its reading of whether someone does (`someoneUsing`, the keyboard or mouse touched in the last five minutes, with the screen lit and unlocked) is anything but yes.
  A reading it cannot make counts as nobody there.
- The checks of **Stop the command** pass: the same task, the same birth stamp, and no answer yet.
- The program is shown to be held. macOS holds the program of a question in its list.
  One behind another's question,
  or one that asks for a permission outside the list and so may go on meanwhile,
  is ended only right after its stack shows it held;
  the stack is read at the times above,
  so its end can come up to two minutes later.

It ends that program alone, with `SIGKILL`, and grants nothing: the question stays on the screen, and Settings → Devices keeps naming that Mac.
Some programs are only shown, never ended:

- the app itself, and a program it runs for itself in a task's working copy, with every program that one starts:
  its git and the install of a new working copy.
  The programs' thread says which programs it runs,
  most gits among them (`programsRunning`,
  `src/core/programThread.ts`),
  and the others are marked where the app starts them (`processRoots.addOwnWork`).
  A program whose parents cannot be read counts as one of these while any of them runs (`onlyShown`).
- a program no task owns, such as a Pi crewmate's own `find`, or its `grep` outside its working copy.
- a crewmate's own model client (`processRoots.sessions()`), whose end would cut its session rather than one command.

Everything else a crewmate runs can be ended, also where the app starts it without naming the task:
a search in its working copy, a command run with a protected secret, and the saved start command of a page.
While someone uses that Mac, only the task's line stands.

The waits travel in that computer's load reading (`privacyWaits`), with the program's file name and never a path, and stay there for ten minutes after they end.

## The task's lines

The home writes them for every Mac (`PrivacyWaitNotices`, `src/core/placed/privacyWaitNotices.ts`).
A waiting line stands as the task's Now, on the desktop and on the phones.
Each waiting line gets one closing line: macOS's answer, that the program ended, or that Infinitary can no longer tell.
A task has one waiting line at a time.
A lost connection closes nothing, since the question may still stand there; the line closes at the first fresh reading that no longer has it.
A wait no open task owns gets its line in the general Activity.

A command the app ended closes its line with what was ended, where, and which question nobody answered.
It is named also when it had no waiting line, as when the home was out of reach or another question's line stood; that line leaves the task's Now as it is.
Its crewmate is woken (`question-ended`),
at most once in ten minutes for one program and question,
over a restart of the home too:
not to run it again as it is,
to read a folder it can name,
and,
only when the work needs that place,
to put up one card naming the Mac and the place.
The app puts up no card itself.
A home on an older version reads such an end as one it can no longer tell of, and wakes nobody.

## In the window

Every desktop window shows a task's live question on its Info tab, read through `MacQuestions` (`src/core/devices/macQuestions.ts`).
**Stop the command** names the task and the wait, not a process number.
The Mac that holds the program checks that the same program still belongs to the task, has the same birth stamp and still has an unanswered question, then ends it without granting access.
For a task on another Mac the home sends it an order (`inf:computer:stop-waiting`); a Mac on an older version gets none and shows no question.
This stops a command, not the task, and does not save a macOS permission decision.
The question stays on that Mac's screen.
An earlier line in the record never lets a window stop a later command.

Settings → Devices names each Mac whose question still stands, also after its program ended.

In Settings → Devices, the first mate’s Mac checks Local Network access with a short Bonjour browse.
Only a policy denial names that Mac as needing permission in System Settings → Privacy & Security → Local Network.
For either question on the first mate's Mac, a window on another Mac offers **Open Screen Sharing** for the address it paired with.
For a Mac that runs work,
a window on a Mac offers it when the home holds an address Screen Sharing can use:
the one the Mac was added at over Remote Login,
else the one its live connection comes from (`screenSharingAddressOf`).
Where the home holds none there is no button.
A page names the computer by its id and never supplies an address.
The Mac it opens must already allow Screen Sharing.
On its own screen the person can answer macOS directly, so the window offers no button and refuses to open `vnc://` to itself.

What it does not cover:

- `log stream` needs an administrator account.
  On a standard account nothing is watched.
- A program held behind another's question in a call other than `open` is not told, nor is one whose stack cannot be read; the question itself still is.
- A question macOS showed before the app started: its lines are gone.
  A program held behind it is still told, with the general name.
- A program held behind another's question that was ended while the home stayed out of reach:
  its end leaves the reading after ten minutes,
  and the home,
  back later than that,
  says only that Infinitary can no longer tell.
- While a computer's line of heavy runs is stopped,
  as when its disk is full,
  its reading is not fresh:
  a question raised then gets its line on the task once the line runs again,
  and the task's Info shows it meanwhile.
- The log's format is Apple's and undocumented, so a macOS update can change it; the parser reads only the fields above and passes over any line it cannot read.

## A folder the first mate asks about

macOS also protects Documents, Desktop, Downloads, and removable and network volumes, and asks before the app's own process opens one.
That question holds the read until a person answers on that Mac's own screen, which a Mac used without one may never get (issue #1546).
The first mate's `locate_project` lists `~/Documents` among its roots, and project setup checks the folder a proposal names, so either can meet the question.

Those reads go through Node's thread pool, never the main thread, and their callers wait at most `FOLDER_READ_LIMIT_MS`, 4 seconds, for each step (`src/core/workspace/heldReads.ts`).
`locate_project` has two steps: listing its roots, then looking inside the candidates it picked.
A new conversation's reads of its working copy's own instructions and skills keep the same limit, and one of 10 seconds for each set of them (`docs/delivery-rigor.md`, "Why instruction first").
A folder still being read at the limit is left out of `locate_project`'s candidates and named in its answer; a held folder check refuses the proposal naming it.
On a Mac the answer says macOS is most likely asking on that Mac's own screen, and that someone there or on Screen Sharing can answer, or Full Disk Access answers it for every folder.
A path has one read at a time: a later ask joins the held read instead of holding another of the pool's four threads, and once macOS has its answer the next ask reads the folder again.

The question watch above sees these questions too.
No task owns the app's own read, so its line is in the general Activity and in Settings → Devices.

## A crewmate's program, the microphone and the camera

macOS gives a permission to a whole app and holds Infinitary responsible for every program it starts.
So once a person allows Infinitary the microphone for dictation and calls, or the camera for a card or a site in the crew's browser, any program a crewmate runs could open it with no question.
**The app acts after the microphone or camera has opened, never before: a program can take in sound or pictures until it is paused.**
It stops such a program as soon as macOS's log names it (`CaptureWatch`, `src/core/privacy/captureWatch.ts`), on the home and on every Mac that runs work for it.

`CAPTURE_DEVICES` (`src/shared/captureDevices.ts`) is the one list of what is watched: macOS's name for the permission, the wake's word and the Activity lines.
It holds the microphone and the camera; another device is one more entry there and its two catalog messages.

1. A request's context line names its service and whether it is a state check.
   `preflight=yes` only asks whether the permission is held,
   as browsers and `say` do when they start,
   and is passed over, with one exception:
   once the camera permission is held,
   macOS logs a camera opening only as a state check its own camera service makes about the program,
   written as the pictures start (`checkedAsItOpens`).
   Reading the camera permission and preparing the camera log state checks the program makes itself, and listing cameras logs none;
   those are left alone.
   `preflight=no` asks for the device. macOS logs a program's own question for access (`AVCaptureDevice.requestAccess`) the same way as an opening,
   so a program that only asks is stopped too.
   Until a person has answered macOS about the camera, such an ask can put macOS's question on the screen in Infinitary's name;
   the program is stopped, and the question may stay.
2. Its attribution line names the responsible process and the program:
   as `accessing` when a system service asks about it, as at an opening,
   and as `requesting` alone when the program asks macOS itself.
   The watch acts only when the responsible process is this app's own background process and the program is another one.
   Once the background process that started a program has ended,
   as at an update,
   macOS names the program itself as responsible,
   beside the app's file (`responsible_path`);
   the watch acts on that too,
   except for a program from the app's own bundle.
3. The program is paused (`SIGSTOP`) before anything else is read.
   A program whose file is in the app's own bundle is looked up first instead, so dictation and a card's camera never pause.
4. It is let go when it is the app's own:
   a helper the app started directly for no task,
   or anything under the task browser's Chrome,
   where a site gets a device only on a person's yes (`ProcessRoots.addOwnBrowser`).
   A program started with Chromium's switch for a made-up microphone and camera, `--use-fake-device-for-media-stream`, with or without a value, is let go too, as the captain chose:
   macOS logs a real request for it, but it takes in no sound or picture, and a crewmate's test of a voice feature would fail without it.
   A program that carries the switch on purpose is therefore not stopped.
   Where the process table cannot be read, the program's parents are read one at a time.
5. It is let go when macOS refused the request.
   One pause covers every device a program opens,
   so a program refused one device stays paused while another is judged,
   and goes on only once none of them is.
6. Otherwise its task is found by what the app started, else by its working folder, and the program is ended (`SIGKILL`), named or not.

The stop travels in that computer's load reading (`captureStops`) for ten minutes.
While a crewmate works or a screen shows the computers, the home reads it every two seconds.
At rest, a stop on the home asks for that reading at once,
and the home reads each other Mac's once a minute (`ComputerResourceFeed.readAtRest`).
The home writes one Activity line on the task and wakes its crewmate once (`CaptureStopNotices`, `src/core/placed/captureStopNotices.ts`).
A stop no open task owns gets its line in the general Activity.
A program started again in a loop is stopped every time and named once in ten minutes.

What it does not do:

- It does not prevent the opening.
  Only a signed helper of its own for the app's recording and for cards' pictures, so that macOS never gives the crew's programs the permission, would prevent the opening itself; it is not built.
- `log stream` needs an administrator account.
  On a standard account nothing is watched.
- A program that opens the device while the log reader is being begun again is not seen.
- A program that made itself its own responsible app is not seen: it needs its own permission, which macOS asks a person for.
- Only macOS has such a log; Windows and Linux are not watched.

## Stand-ins

A development run takes a stand-in for the log reader,
`INFINITARY_PRIVACY_LOG`;
every journey runs one that prints nothing unless the spec names its own (`tests/helpers/privacyLogStandIn.ts`),
in the launched app and,
through `tests/e2e/globalSetup.ts`,
in a work computer's helper a spec runs in its own process,
so no test reads this Mac's own privacy log.
The home and a computer that runs work choose their reader in one place (`privacyLogHere`), and the unit tests name a reader that prints nothing (`tests/helpers/vitestGlobalSetup.ts`).
`tests/e2e/macos-privacy.spec.ts` prints a real request's lines from inside a seeded task's working copy and reads the task's Now.
