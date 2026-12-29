# Task retention: compaction, export, and the session footprint

Task-system phase P5 (design record `fm-homes/mini-default/data/fm3000-task-system-design-s1/report.md`, sections 5, 9.1 and 12).
The record is durable: a task row, its timeline and its session JSONL are never deleted by success (captain decision D2, amending D-13), and the D-13 purge in Settings is the one control that deletes the record.
Words from outside are the one exception inside a kept session: a note takes their place after their days, or when the captain deletes them or removes Google or an X row ("Words from outside").
This document is what keeps that durable record honest at scale: what is bounded, what leaves the box on request, which of a closed task's files go on their own, and what is measured but not pruned.

## What is bounded

- **The board push** (`inf:tasks`) is the live set - open, active, closed within seven days, plus the parents of shown rows - and the pinned tasks, whatever their age, never other history.
  The pinned rows are the few the captain chose, read through a partial index (`tasks_pinned`), so they stay bounded by the captain's own pins.
  A row's `delivery` leaves out the change stories, the live validation record and the check repair record, which grow with each version of a change (`deliveryViewOf`, `src/core/tasks/deliveryView.ts`).
  No view draws them from a row: a task's record reads its validation from `liveValidation` on its own read, `inf:tasks:detail`, and a change's story rides its merge card.
  After its first push the core pushes `inf:tasks:delta` instead, at any board size: the difference between the board it just brought up to date and the one it last pushed, on the same `seq`.
  No size keeps the board whole: a whole board of 30 rows is about 30 KiB on every write, which a view over a slow link waits behind, and the delta of one changed row is a few KiB (#356).
  The delta is a diff of two snapshots (`diffTaskBoards`), never a replay of the writer's bookkeeping, so a derived change with no write of its own (a blocker closing, a card leaving the stack) crosses like any other, and `applyTaskBoardDelta(prev, diff(prev, next))` equals `next` by construction (`src/shared/tasks.test.ts`, 200 seeded pairs; `taskProtocol.push.test.ts` over the real writer).
  A row the change did not reach is the same object on both boards (`docs/task-record.md`, the row cache), and the diff knows it by identity without serializing it, so the diff too costs the rows rebuilt and not the board.
  A client whose board does not carry the delta's `baseSeq` has missed a push and resyncs from `inf:tasks:board`; the read executor does exactly that (`deltaFromPush` in `src/shared/reads.ts`), and so does the phone (`PhoneBoard.applying`).
  The window's project list counts against the board the window already holds, folding the same pushes, and reads the board only when it holds none or missed a push (`firstmateReadApi` in `src/renderer/src/plugins/reads/appExecutor.ts`).
  The first push, and the first push after rows vanish (a purge, a failed spawn's discard), are snapshots: a delta needs a base.
- **A view's first board read** leaves out the week's closed rows (`inf:tasks:board` with `{ closed: false }`, `boardWithoutClosed` in `src/shared/boardWithoutClosed.ts`).
  It keeps open and active work, pinned rows, the tasks of open cards, the closed parts of live parents, any closed row some group other than Done lists, and the parents of every kept row.
  It names the Done rows it left out per project in `closedLeftOut`, so the Tasks panel, the project pills and the phone count them before reading them, and a delta that brings or removes one takes it off that list.
  A view reads the whole board once a reader needs closed rows: a Done group opened, a search typed, the task board shown, a task key that names closed work, or a personal panel.
  On a record with a week of 1,500 closed tasks and 150 live ones the first read falls from about 1.74 MB to about 0.25 MB.
  A home that predates the read refuses its argument; the window then reads the whole board, and the phone sends it only to a home on major 16 or later or one that lists `board-without-closed`.
- **Ordinary timeline history** targets `TIMELINE_CAP` (500) events.
  The write that pushes a timeline past the target folds its oldest ordinary events into one `compacted` event toward `TIMELINE_KEEP` (400) rows, inside the same transaction.
  Only the kinds of line that grow with a task's work fold: `created`, `note`, `progress`, `ci`, `review`, `failed`, `replied` and `compacted` (`FOLDING_KINDS` in `src/core/storage/keptLines.ts`).
  Every other kind stays with its full payload, provenance and specification receipts among them, so an evidence-heavy timeline may exceed the target (`docs/provenance-capture.md`).
  Of the kinds that fold, every line the app reads back later stays too:
  - a `created` line that says why the task was filed or the start policy it was filed with;
  - a line holding a key of `KEPT_KEYS`, such as a held merge card's `reworkHeld`, where a closed task's work was `saved`, or a review's `reviewVerdict`;
  - the newest line of each key of `NEWEST_KEYS`,
    whose older lines nothing reads:
    a report a failed turn kept,
    a conversation's fold,
    a working copy's start,
    a failed turn,
    and the newest gate verdict on a call while it is a stop the captain's yes can lift;
  - a line that stopped or started the task, which holds the captain's stop (`docs/report-sort.md`, "The next-move check").

  The time breakdown (`src/core/tasks/taskTimeRead.ts`) also reads lines that may fold:
  check readings, and the failed turns before the newest.
  So on a long task it can leave out old waits for checks and earlier waits on a plan's limit.

  Once those lines pass the target, every other line is folded in the write that adds it.
  A line left foldable then reads as never written, though the same read works on every shorter task (#1110): a held merge card wrote its note again on each recheck without end (#1784).
  So a reader names its fact: the store's keyed reads, `hasNoteWith` among them, take only a key that stays.
  `node scripts/timeline-readers.ts`,
  run by `pnpm check`,
  fails on a function that takes any other key from a timeline's lines;
  `LASTING_KEYS` there names what keeps a line that needs no entry of its own.
  It follows the data through a variable or a destructuring, but not into another function.
  It reads the keys a function names, not the kind of line it means, so a listed key read off a kind that folds passes.
  The note that saved where the task's work came from, and every note naming the automation run it came from, are exempt too (`savedOriginOf`, `savedRunOf`): written near the start, they would fold first, and a long task of an automation's run would then serve no rule, so its report's notes would be refused and the run's history would lose it (`docs/automation.md`, "A rule's notes").
  A `briefed` receipt keeps the reports it copied as references to those `report` events, which are exempt too, so it still reads back whole (`docs/task-record.md`).
  Compaction does nothing when folding would not reduce the row count.
  The partial `task_events_compaction` index omits every kind that never folds,
  replay journals,
  lines of `KEPT_KEYS` and origin notes,
  so trimming seeks ordinary candidates without re-reading retained payloads;
  events another task reads remain exempt through `task_event_concerns`.
  The index and readers share their eligibility predicate, and reopening saved data installs the optional index without changing its format.
  Count and boundary reads reuse completed statements through the per-database `prepared` owner rather than compiling fresh row constructors on every write; each execution still reads the current rows.
  A fold that meets an earlier `compacted` row absorbs its counts, so the head of ordinary history says how much it stands for: `data` carries `folded`, `firstAt`, `lastAt` and a per-kind count.
  Counts are folded, never content summarized (design section 2.4 rejected beads' "memory decay").
  The `compacted` row is stamped at the fold boundary and takes whole milliseconds of compactable history with it, so it sorts before everything it replaced.
  Feed lines are unaffected: `feed = 0`, and the events that were folded had already been shown.
- **Observe's list** (`docs/dev-observe.md`) parses a closed task's kept session once per `(path, mtime, size)` and stats it on every later poll, so the two-second list cost is bounded by live work, not by the number of sessions ever kept.

## Export (JSONL)

`pnpm export:tasks --out tasks.jsonl` writes the record - projects, tasks, timeline events, links, captain asks - as one JSONL file: a header line (`format: infinitary-tasks/1`, counts; an export with Firstmate 3000's `fm3000-tasks/1` still imports) and one line per row in the stores' own field vocabulary, keys in one canonical order (`src/core/tasks/taskExport.ts`).
Nothing derived rides along (no flags, views or feed lines) and nothing from outside the record does either: session JSONL stays where it is, knowledge (`docs/knowledge.md`) is not exported, kept working files ("Keeping working files longer") are not exported, and worktree and session paths are exported as the machine-local strings they are.
Timeline event ids are storage-local and left out.

`pnpm export:tasks --import tasks.jsonl --user-data <dir>` reloads an export through the one writer (`TaskService.archive.importRecords`): one transaction, every row verbatim, refused before anything is written when a task id or key is already taken, a project key belongs to another id, or a row references a task that is neither in the file nor in the database.
A project that already exists (Scratch, always) keeps its row; its sequence rises to what the imported rows used and its birth becomes the earlier of the two.
The board resets, so a client takes a fresh snapshot.
Run an import with the app closed.
The round trip - export, reload into an empty userData, export again to the same lines - is the acceptance test (`taskExport.test.ts`, `tests/export-tasks.test.ts`).

No product surface: like the corpus export and the miss deriver, this is a dev command over the app's own data.
The export is tables only, so it is not behind the Observe gate; it never touches transcripts.

Card evidence (`card_observations`, `docs/card-evidence.md`) is card-owned, not a timeline event: compaction never folds it and a task's close deletes none of it.
The Settings purge removes it with the task's cards, and with the task-less cards its decision and operation rows linked.
A pack written by `pnpm export:corpus --human-supervision` is a separate local copy that no purge reaches.

## A closed task's leftover files

Each task has a folder of its own, `crewmates/<taskId>/` (`src/core/paths.ts`).
The app keeps eight parts of it for itself, named by `APP_KEPT_PARTS` in `src/core/tasks/taskLeftovers.ts`.
They are `sessions/` (D2), `cards/`, `card-bodies/`, `source-cards/`, `placed/`, `captures/`, `leftovers.json` and `environment.json`.
`cards/` holds the host's copies of every picture and recording a card showed, made when the card went up.
`leftovers.json` says what its close could not stop (`docs/leftover-programs.md`), and `environment.json` is the record of a container that still stands (`docs/worker-environments.md`).
Everything else there is the crewmate's: its evidence folder and whatever scratch it left beside it, such as project copies, scripts and logs.
A temporary folder the app provisioned is not part of that week: it goes when the task closes, as the next section says.

A week after a task closes (done or dropped), the app removes those leftover files (the captain's FI3-1199 answer).
A person who keeps working files longer moves them apart at that moment instead ("Keeping working files longer" below).
A closed task's files stay while a live task builds on it (its `basis`), was filed from it (`discovered-from`), waits on it (`blocks`), carries its work on (`replaced-by`) or retries it on a stronger model (its `retry-of` reference, or the `escalated` row an older move wrote), directly or through any number of earlier tasks, including closed intermediates.
An open task that has not started protects the entire upstream chain too, so a successor can read every earlier task's evidence where it is instead of copying accumulated histories forward.
Once no live task reaches it, the week counts from the task's own close; the hold does not restart the clock.
Open and active tasks are never touched, and neither is anything outside the folder: the record, cards, answers, attachments, the kept ref and knowledge stay.

The same pass also removes the skills the task's sessions staged inside `sessions/`: every folder under `sessions/staged/` and the shared staging folders earlier versions left at its top (`removeStaging` in `src/core/session/stagingFolders.ts`).
They are no part of the conversation's record D2 keeps, only copies and links of skills for a session that has ended, so they go whatever the person chose to keep, and links in them are removed, never followed (#1997).
A task on another computer loses them on both sides: the home's copy at the pass even while that computer is out of reach or its files wait for the chosen time, and that computer's own with its `inf:session:clean-files`, a `keep` or none.
The first pass after start-up reads every close a week old, so it also clears what earlier versions left.
A task held by live work keeps them until the pass that clears its other leftovers.

The Antigravity program's own folder in `sessions/` goes sooner, at the close ("The Antigravity program's own conversations" below).

`ClosedTaskFiles` runs one pass at start-up, once an hour on the shared ticker, each time a task closes, and when a work computer comes back into reach.
A close can free the tasks it held, and the hourly pass lets a continuously running app cross the week without another close.
For closes that come due, one recursive statement follows upstream holds from the live set and returns only the paths to those candidates (`TaskStore.retentionHolds`): each held task's links, basis and stronger-model retry, each reference resolved by id or else by case-insensitive key, as `get` and `byKey` resolve them.
It composes no task record, so its cost follows the number of held tasks and their links, never the size of their records; it seeks each held task's older `escalated` rows through their own index (`task_events_escalated`), since left to itself SQLite walks every `escalated` row in the record for each held task.
The pass reads it in the read-only record process (`RecordReader.retentionHolds`),
since the walk from every live task takes 26 to 47 ms of processor time on a record of 25,000 tasks (INF-18707);
a host with no record process,
or a read that fails there,
reads it on the main thread.
A write that breaks a kept path while that read runs leaves the pass keeping none, so the next pass checks every held task afresh.
The pass keeps these paths until a write to their source, a removal or a reset.
A close rechecks only candidates without a surviving path from a live root, including through closed intermediates; a new holder can still protect them.
An unrelated close with no candidates runs no hold query.
An explicit sweep, including the hourly pass, checks afresh.
The first pass reads every close a week old; a later one reads only the closes that turned a week old since the last pass, the tasks that pass found held and this one does not, those it could not clear, and those waiting for a computer that is in reach again, so a close never reads the whole record (INF-3032).
A pass moves each leftover part, in one rename apiece, into one folder under `worktree-trash/`, writes one quiet timeline note saying what went and how many bytes (`removedFiles` and `bytes` in its data), and deletes that folder in the background below the UI (`WorkspaceService.deleteInBackground`).
A folder a build or a package manager left read-only in it,
as Go leaves its module cache,
is made writable and deleted with the rest (`removeUnlocking` in `src/core/removePastRefusals.ts`);
only folders change,
since a package store may share a file by hard link.
What still refuses, such as a folder another account owns, stays in the trash, the log says why, and each start's trash sweep tries it again.
A delete a quit cut short finishes in that sweep too, and a part a quit left unmoved goes in the next pass.
A link is moved or removed as a link and never followed, and a task folder that is itself a link is left alone.
For a task on another computer, the home checks the same close age and live-task links, closes its conversation there, and asks `inf:session:clean-files` to remove the leftovers in `work/tasks/<task>/` through `PlacedTasks`.
The computer keeps the same app-owned parts plus `state.json`, `orders.jsonl`, `outbox.jsonl` and the fallback `work/` folder; working copies remain their own writer's responsibility.
The cleanup order refuses an open conversation, moves leftovers to that computer's trash without following links, deletes them, and remembers its answer under the order id for that close.
Only an acknowledged answer clears the task for this run, and the home records the removed names and bytes in a quiet timeline note.
A task whose computer is out of reach waits for that computer, unasked, unread and with no warning, until a pass finds it in reach again, such as the pass its contact starts (INF-4685).
A failed cleanup on a computer in reach is tried again at the next pass; a computer older than protocol 4.2 needs updating before it answers the cleanup order.
The crewmate's instructions explain the week and the live-chain protection,
and tell successors to read earlier evidence in place and name its task and original path rather than copying evidence folders (the `evidence` guide,
`src/core/prompts/crewGuides.ts`).
An unreadable file or one on another computer is a gap to report, not a reason to duplicate the history.
The existing card and validation-proof file rules still require copying an individual file into the successor's own allowed folder when it actually publishes that file; this does not authorize copying whole evidence folders.
What a later reader needs belongs in the report or on a card; instructions also ask for one copy of each download and no kept database copies.
Bulk downloads, unpacked copies, throwaway environments and test-run output go in the temporary folder when the crewmate chooses the destination (`crewmateKeepingNote`).

## A task's temporary folder

Each task the app starts a crewmate for gets `crewmates/<taskId>/temp/`, beside `evidence/`, on the computer the task runs on (`crewmateTempDir`, `placedTaskFolders`).
The app creates that folder and writes an ownership marker beside it,
`.infinitary-temp` (a folder Firstmate 3000 provisioned keeps its `.fm3000-temp`,
which still counts),
before the crewmate is told the path,
which its first message names beside its evidence and card body folders (`foldersNoteFor`).
A folder named `temp` that already holds files, and has no marker, is not adopted: it stays on the week-long leftover policy above.
The marker is not inside the folder, so emptying the folder does not drop the contract.

The folder is for bulk working material whose destination the crewmate chooses: downloads and unpacked copies, throwaway test environments, and bulk output from test runs.
The app does not point every process's temporary directory there, and it does not change a project's own test conventions.
It points only a Claude crewmate's own client scratch there (`CLAUDE_CODE_TMPDIR`, `SessionSpec.scratch`), on the computer that runs the task, so the scratch the client never removes goes with the folder at the close (`docs/claude-client.md`, "A crewmate's shell").
Selected proof still goes in evidence.
Deliverables go in the project, the chosen output location, the report, or a verified card copy.

A tool answer too long for the crewmate's model to read whole is saved in its `answers/` folder inside it, and the answer names the file (`docs/claude-client.md`, "Complete task reads through the tool-result cap").
Files another task hands this one, and files its crewmate copies from another of the captain's computers (`docs/files.md`), arrive in its `handover/` folder inside it (`docs/helper.md`, "Handed files"), and the files this task hands on are kept in `crewmates/<taskId>/handover-out/` on this computer, outside this folder.
Those stay past the close, so a steer after it still hands them, and go with the task's other leftover files on the week-long policy above.
The folder stays while the task is working, idle, paused, or waiting for review or a merge; only caches their tools mark as rebuildable go sooner ("A resting task's files" below).
A failure that leaves the task resumable does not remove it.
When the task is done or dropped, including a merge, a discard, an answered task, or a cancellation or failure that closes the record, removal starts after the task's writers have stopped.
There is no seven-day wait, and a live task built on this one does not hold the folder: anything a successor needs has to be in evidence before the close.
A person who keeps working files longer gets the folder moved apart at the close instead ("Keeping working files longer" below); a successor still reads evidence, never that copy.
A cancellation or a terminal failure can remove the folder without a last chance to copy files out; the instructions say so.

Removal renames the folder into `worktree-trash/`, made writable first when it is itself read-only, and deletes it in the background, the same way leftover files go.
A link is not followed.
If the task folder cannot be verified, the temporary folder is itself a link, a volume is still mounted, or the rename fails, the folder stays, the timeline says why, and a later pass tries again.
Each reason is said once, and compaction keeps its note ("What is bounded").
Every pass after a start or a close tries each kept folder again.
So it looks for that reason among the task's notes alone and never decodes the rest of its history (`TaskService.hasNoteWith`, INF-5047).
The app never force-detaches a volume.
The week-long leftover pass also leaves a provisioned folder that still holds a volume, so it does not fall through to a recursive delete.
Both passes walk and delete through `src/core/plainFs.ts`, so an app's `.asar` file, such as one under `node_modules/electron`, is the file it is: Electron's own file reads show it as a folder on a device of its own, which reads as a mounted volume and stops an in-process delete.
A successful removal notes the byte count; a pending removal does not claim the space is free.

On another computer the home asks `inf:session:clean-temp` only after that computer's conversation is closed, and only when it speaks protocol 7.1 or later.
An acknowledged removal or an absent folder clears the task.
A pending answer is asked again; the computer does not treat a pending answer as finished.
An out-of-reach computer, or one that needs an update, is not reported as cleaned, and the next contact or hourly pass tries again.

`TaskTempFiles` runs a pass at start-up, once an hour, each time a task closes, and when a work computer comes back into reach.
Its first pass reads every closed task; a later one reads only the closes since the last pass and the tasks it could not clear.
The Settings purge still removes the whole folder with the record.
It lets every crewmate go first and waits up to `PURGE_SETTLE_MS` (10 seconds) for their sessions to close, since a closing session still writes its record's last lines into its task's `sessions/`; the folder of a session still closing then goes as it stands and again once the session closes, so a session that never closes leaves no more than it writes after that (`src/core/orchestrator/purgedFolders.ts`).
The purge holds each task whose session it let go of in the settings table (`purged-task-folders`, `PurgedFolderHolds`) until a removal after that session's close.
So what a session still closing when the app quits wrote after the removal goes at the next start: each start removes the folder of every held task that has no record, lets go of a held task that still has one, and keeps holding a folder that refuses for the start after.
A start removes no folder the purge did not hold, whatever record it lacks.
A folder that refuses removal leaves every other task, every row and the rest of the purge to finish, and the purge then answers that refusal.
What stands beside the file or folder that refuses goes too (`removePastRefusals`), and a folder left read-only in a task's folder, working copy or kept files goes with them.
The links of the cards it removed end before it waits on the deletes below (`docs/card-links.md`), so a quit during that wait never keeps one from ending.
The purge also waits for what moved to `worktree-trash/`, its own tasks' working copies and what an earlier delete left there included, and answers what refused there (`WorkspaceService.emptyTrash`).
A task on another computer is deleted there after the purge answers, so a refusal there is only in that computer's log.
The purge answers only once its deletes have ended, so none takes what is written there next.
A task's own folder, where nothing is written again, may end a moment later.
`src/core/orchestrator/purgedFolders.bounded.test.ts` runs every way two sessions can close against that wait, never included, and each against every moment the app can quit at before a start;
`src/core/dispatcher.purge.test.ts` runs a purge past every set of folders that can refuse removal,
from a task's and the first mate's own to knowledge,
the panels' files and the kept working files,
and past every way a task's folder,
working copy,
kept files and earlier leftovers can hold a folder read-only or another account's,
and `src/core/core.boot.test.ts` a start after a quit left a held folder.
The same purge removes the first mate's own transcripts:
`firstmate/sessions/`,
`firstmate/claude/` (the Claude seat's copies and sidecars),
`firstmate/antigravity/` and a retired `supervision/sessions/` directory if one remains.
One of these that refuses removal is answered as a task's folder is, once everything else has gone (`FirstmateSeat.forget`).
It deletes every message sent until those are gone, with its record, wherever the message was on its way to the first mate, so none reaches the conversation that starts next (`FirstmateAgent.reset`).
Nothing else of the old conversation reaches the next one either:
a command it left running answers no one, now or at the next start (`CommandWaits.forgetAll`),
a turn the purge cuts adds no line to the digest of recent turns,
and the line about a turn its time limit cut goes unsaid.
`src/core/orchestrator/firstmateOwnTurns.bounded.test.ts` runs the purge against every place such a message can be,
and `src/core/orchestrator/commandWaits.test.ts` against every point of a command's run.
The Claude client's own copies under `~/.claude/projects/`, and under `projects/` in each Claude account's own folder, stay; the client sweeps those after 30 days (`docs/claude-client.md`).
`src/core/tasks/closedTaskFiles.test.ts` holds the rule over a scratch userData.

## A resting task's files

An open task keeps its working copy and temporary folder until it closes, so what a build left there would otherwise take disk for as long as the task waits.
`RestingTaskFiles` (`src/core/tasks/restingTaskFiles.ts`) frees two kinds of file that lose nothing,
on the home and on each computer that runs work,
from one rule both build (`homeTaskFiles.ts`,
`src/core/helper/conversations.ts`).

- **Marked caches go.**
  A folder counts only by its own tool's mark,
  never by its name or age (`src/core/workspace/markedCaches.ts`):
  a `CACHEDIR.TAG` with the standard first line,
  which SwiftPM,
  Cargo,
  Gradle and others write;
  on a Mac,
  the attribute Xcode's build system sets on the folders its own clean may delete;
  and `node_modules/.cache`.
  Inside a checkout the folder must also hold no tracked file and none `git status` would show.
  A folder that holds a linked working copy or a mounted volume stays, and so does a marked Python environment, which nothing makes again by itself.
  Each goes into `worktree-trash/` in one rename and is deleted in the background, so a task that wakes finds it whole or gone.
- **Unchanged files share space again** (`src/core/workspace/sharedFiles.ts`, Macs only, since only they keep a clean checkout per project in `worktree-seeds/`).
  A branch switch, a rebase or a second checkout writes whole files that a clone would have shared.
  Each file of 16 KB or more whose bytes equal a clean file of the same name trades places, in one step, with a clone of it that carries its permissions, times and attributes.
  The file that left its path waits in the task's own `set-aside/` folder,
  beside `temp/`,
  with a note of where it belongs,
  and goes only when no program holds it and its bytes and permissions are still the original's.
  Every 200 files, and once at the end, the pass settles what waits there: an original a program holds, by an open or a mapped file, goes back, and so does one that was changed.
  If the version at the path was changed too, both stay, the other under a name of its own beside it.
  What can do neither yet, such as a clone a program holds or a file whose folder is gone, stays there for the next pass, and the app settles what a quit left there as it starts.
  A trade changes no byte but makes the details git saved of the file stale,
  and the app's own reads never save fresh ones (`docs/forge.md`,
  "A read never blocks a commit"),
  so what moves a copy to another commit uses a git command that reads such a file rather than one that refuses it,
  as `git reset --keep` does (`WorkspaceService.createTaskWorktree`).

A task is at rest two hours after its last turn, with no turn, background job or client work running and no program holding either folder; a check that cannot be made counts as held.
The pass runs every ten minutes over every open task,
and reads each one's rest at that task's turn:
one that worked again meanwhile rests from then,
and one a program holds is passed over until the next pass.
A task it freed is due again only once it has worked since.
A working copy the app did not make, such as a project's own folder, is never touched.
Everything no tool marks stays whatever its size: installed packages, downloads, models, test results, and builds without a mark.

The rule for changes:
whatever order programs open,
write,
save,
remove and close a file and change its permissions in while it is shared,
and wherever the app quits and starts again,
each write and each permission that would be in the file without the sharing is at its path,
or beside it when both versions were changed.
Both are changed when one program opened the file before it was shared, and another, or the same one again, reached it by its path after.
`src/core/workspace/sharedFiles.bounded.test.ts` runs every order of a small set of these on the real code, where a program opens the file once at most and changes it once:

- one program that opens, writes and closes the file, or changes its permissions or attributes;
- two programs that each open and write, or one that does while another saves, removes or changes the permissions of the file;
- one program that opens and writes, with one quit or two, or that changes the permissions, with one quit.

No order there has a close, a save or a removal meet a quit, or a program open the file again.
Only this account's programs can be read, so a write by another account's program, or one an open file is handed to while the list is read, stays outside the rule.
So does an attribute set by the file's path in the instant of the trade, or after it when the original then goes back.

## Keeping working files longer

Settings → General → Keep a closed task's working files chooses how long a closed task's working files stay, counted from its close: a week (the default, the rule above), 30 days, 90 days, a year, or until the person removes them (INF-8658's approved plan; `src/shared/keptFiles.ts`).
The choice is saved in the settings table (`kept-files-length`) and read at each decision, so a change applies at the next pass.

While the choice is longer than a week and its time has not ended, the two moments that delete a closed task's files on the first mate's computer move them instead, one rename per part, into `kept-files/<task key>/` inside the app's data (`KeptWorkingFiles` in `src/core/tasks/keptWorkingFiles.ts` decides when):
- the temporary folder at the close, kept as `temp`;
- evidence and the crewmate's other leftovers, after the week and any live hold.
  The folder and each task's folder in it are owner-only.
  Each task's folder holds a note, `ABOUT THESE FILES.txt`, saying whose files they are, that they are not the task's record, and until when they stay.
  The timeline says what moved and until when, in one quiet note per moment (`keptFiles` or `tempKept` in its data, with `keptUntil`).
  When a pass comes after the chosen time already ended, such as after the app was off, the files go as above.

Three things are never kept:
- the app's own parts of the task folder (`APP_KEPT_PARTS`), which never move;
- what the app derives there: the completions journal and its SQLite sidecars, the task browser's `browser.json`, `stops.json`, and the captain's words the merge question last read, `captain-words.json` with its `captain-words.json.next` (`NEVER_KEPT_PARTS`), which go at that moment as today;
- words from outside:
  each hand-over file the outside-data ledger names is deleted and leaves the ledger,
  and `temp/answers/` goes,
  at the moment the folder would have gone;
  the pass over words from outside replaces those in the output of the Claude client's background commands,
  which is kept ("Words from outside" below).

`KeptFilesStore` (`src/core/tasks/keptFilesStore.ts`) keeps the folder on every computer, the same code on the first mate's computer and on each computer that runs work;
only a hand-over writes it beside that,
as it moves one computer's folder into another's (`bringKeptFiles`; "Kept files a hand-over brings" below).
It keeps `kept-files/index.json`, each kept task's close, bytes and when the home's clock first kept them, so the Settings row and the expiry pass read one file; each task's `.kept.json` holds the same entry, so an unreadable index is rebuilt from them.
A pass at start-up and once an hour runs on the first mate's own folder the same `inf:computer:kept-files` order it sends each computer that runs work (below): it deletes each task's kept folder once its close plus the chosen length has passed, through `worktree-trash/` as leftovers go, and notes on its timeline what went (`keptRemoved`).
Remove is that order with the Remove's time, so it deletes each task's kept folder the same way.
A task's folder that refuses removal leaves the rest of it and the other tasks' to go (`removePastRefusals`), and stays listed for the next pass.
Remove,
and a shorter time that ends some kept files,
wait for their deletes in the trash,
and once every other computer in reach has had the order too say the first refusal in one sentence that names its computer (`refusedWords` in `src/core/tasks/homeTaskFiles.ts`);
the hourly pass logs it.
Remove fails with that sentence.
A shorter time is saved whatever its deletes did,
so it answers the new view with the sentence beside it (`refused`, left out for a view from before that change, which reads the answer strictly: `src/core/connection/keptFilesCompatibility.ts`),
and leaves its line and operation like any applied change (`docs/orchestrator-contract.md`).
A task closed again keeps its earlier kept files under its newest close.

The Settings row shows what is kept now, by computer once another computer keeps any, Open folder in the first mate's own window, and Remove, which deletes every kept file on every computer after one question.
Choosing a shorter time that ends some kept files says how many tasks' files go and asks once; the kept question's Keep them is focused, so Enter never deletes.
The purge deletes every kept file with the record as Remove does, answering a refusal at its end, and Reset's question names kept files and their size.
Kept files are not part of the record: the export leaves them out, and nothing reads them as a task's evidence.

Removing what a move set aside leaves any kept files an earlier version set aside with a work folder (`docs/devices.md`, "What a move set aside").

### On a computer that runs work

A task on another computer keeps its files apart there, at the same moments, when that computer lists `kept-files-there` (`src/shared/contract-changes/kept-files-there.md`).
Its `inf:session:clean-temp` at the close and its `inf:session:clean-files` after the week carry a `keep`: the task's key, title and close, when the chosen time ends, the home's clock, the person's last Remove and the hand-over files the outside-data ledger names.
That computer then moves what the order would delete into its own `kept-files/<task key>/` in its work folder, owner-only, beside the same note, through the same `KeptFilesStore` (`docs/helper.md`, "Kept working files").
The same three things are never kept there: the task folder's own parts, what the app derives (with that computer's background job rows, `jobs.json`), and words from outside, which go first; the home's ledger forgets the files the order named once the computer answers that the temporary folder was kept.
The timeline says what moved and until when, as for a task here, with the computer's id in the note's data.

The home's clock alone ends kept files there (`KeptFilesElsewhere` in `src/core/tasks/keptFilesElsewhere.ts`).
At start-up, once an hour, at each renewed contact, after a new choice and after Remove, it sends each computer in reach that lists the change `inf:computer:kept-files`: delete each task's kept files whose close plus the chosen length has passed, and every one kept before the last Remove.
The home records that Remove, and a purge, in the settings table (`kept-files-removed-at`), so a computer out of reach at the time deletes them at its next contact.
The computer answers what it keeps and what went,
once its deletes end,
and why the first that refused stayed (`refused`,
`src/shared/contract-changes/kept-files-refused.md`),
which Remove and a shorter time say in the same sentence;
the home notes each removal on the task's timeline (`keptRemoved`) and keeps each computer's last answer for the Settings row,
which then names each computer with its size and tasks.
It saves those answers in the settings table (`kept-files-there`), so after a restart a computer not yet heard from still counts in the row and in what a shorter choice says goes before it asks.
While the home's list of devices is unreadable it drops no saved answer, since that list holds no device yet loses none.
The counts a shorter choice asks with include the files kept on other computers as their last answers said.

A computer without the change gets no `keep` and keeps no files apart.
For its tasks the home sends no `inf:session:clean-files` before the close plus the chosen length, so evidence and leftovers wait in place there, and a shorter choice frees the order at the next pass; its `inf:session:clean-temp` still goes at the close, because that folder may hold long tool answers and files the ledger names, which go at the close whatever the setting.
Once that computer lists the change, the next pass sends the orders it held with a `keep`.

### Kept files a hand-over brings

When a first mate arrives on a computer that ran work,
takes over there or joins that work,
the hand-over moves everything in that computer's `work/kept-files/` into the first mate's own `kept-files/`,
listed with the close and the kept time it had (`bringKeptFiles`,
`src/core/tasks/keptFilesFolder.ts`;
`docs/devices.md`,
"The work already there").
The chosen time and Remove then end each task's files as they would have there.
Files that computer kept for a task the first mate keeps some for too come as an entry of their own,
`<task key>-2`:
as one entry,
a Remove that reached only the older files would delete the newer ones with them.
The first mate's index names them before the first folder moves and that computer's goes last,
so a hand-over cut short is finished under the same names,
and one taken back puts both folders back as they were.
`src/core/tasks/bringKeptFiles.bounded.test.ts` runs every pair of small holdings against that,
with each side's index whole,
missing,
cut short or beside a half-written next one,
a folder of the person's own whose name differs only in case,
and every step it can be cut at.

A hand-over by an earlier version set these files aside with the rest of the work, in `moved-away/<move>/work/kept-files/`, which no row lists.
The first mate living there brings them in the same way at its next start,
in the background (`bringKeptAside`,
`src/core/homeMove/handOverRepair.ts`);
one that can still be undone keeps its own until it settles.
It then deletes the used index and every folder left empty there,
so an old copy the person already removed,
which held these files alone,
does not come back under Old copies from a move.
No pass over words from outside read them while they were aside,
so each of their tasks is read again on the next one ("Words from outside" below).

## The session footprint (measured, not pruned)

Session JSONL is the one unbounded store, by choice.
The captain's words (D2): "the sessions are very valuable. i think later we would explore some scrubbing / pruning process that reduces the storage need, but we shouldn't remove the entire session JSONL altogether."
The measurement below deletes and rewrites nothing.

### The measurement

`pnpm measure:sessions [--user-data <dir>] [--out footprint.json] [--older-than-days N]` (`scripts/measure-session-footprint.ts`) walks every session file the app keeps - `crewmates/<taskId>/sessions/`, `firstmate/sessions/`, `firstmate/claude/`, `supervision/sessions/` - joins each crewmate directory to its task row (status, close time; the database is opened read-only, so it runs beside a live app), and attributes every byte of every line to one class.
The first mate total combines its Pi sessions with its app-owned Claude transcript copies and `.served.jsonl` sidecars; Claude's own original files are outside this walk.
The classifier reads both writers' lines: Pi's message and compaction entries, and the Claude client's `user`, `assistant` and `attachment` lines with its queued prompts.
It reads a `queued_command` attachment as a steer and an `isMeta` user line as the client's own, the way `src/core/storage/sessionReader.ts` does.
A served sidecar is the app's own bookkeeping and counts as `framing`.

The byte classes are:

| Class | What it is | In a scrub |
|---|---|---|
| `userText` | the brief, steers, `[fm-op]` wakes, the captain's words, and the Claude client's copies of a queued prompt | kept |
| `assistantText` | reports, answers, narration | kept |
| `toolCalls` | tool names and arguments, and the Claude client's copy of the arguments it sent (`wireToolInputs`) | kept (they say what was done) |
| `thinking` | assistant thinking blocks, their signatures included (a Claude model's thinking arrives sealed in the signature) | candidate |
| `toolResults` | file reads, command output, search hits | candidate |
| `toolResultCopies` | the Claude client's own copy of each tool result (`toolUseResult`), written beside the one the model read: output, file contents, pictures | candidate |
| `images` | base64 image data, in user turns and tool results | candidate |
| `attachments` | what the Claude client attached to a turn besides the conversation: its prompt and tool snapshots, reminders, listings, file snippets and its own `isMeta` lines | kept |
| `compaction` | summaries Pi or the Claude client wrote when it compacted context | kept |
| `framing` | session/model entries, ids, timestamps, token usage, JSON structure | kept |

The captain's own accepted pictures are kept apart from this table: each has a message-owned copy under `<userData>/attachments/` (`docs/composer.md`, "Files"), referenced by its inbox row, its thread and the ask row of the tasks it came with, with no automatic expiry and no pruning here.

The report totals by session kind, by task status, and names the candidate set: closed crewmate sessions older than the window (30 days by default), their bytes, and the split between what a pass would drop and what it must keep.
Counts and bytes only - the tool never prints transcript content.
Fixture-tested (`tests/measure-session-footprint.test.ts`) in Pi's format and the Claude client's, including a session the client recorded; a MacBook-exported userData runs identically.

Sessions are never pruned automatically.
The one automatic rewrite is words from outside (next section), which replaces passages and deletes no file.
A scrub of closed crewmate sessions, if the captain asks for one, rewrites tool results and the Claude client's copies of them, images and thinking in place and never deletes a session file.

## Crew status report files

`crew_status` with a task's id answers with that task's last report,
and a report past the excerpt limit (`MESSAGE_EXCERPT_LIMIT`,
10,000 characters) is cut there with a pointer to its whole text in `overflow/`.
The file is named by the report's own words,
`crew-status-report-<32 hexadecimal characters>.txt`,
so a report has one file however often it is read (`crewStatusReport` in `src/core/crewReportFiles.ts`).
The crew's lines, `crew_status` with no id, and the first mate's context show no report, so neither writes a file.

Earlier versions gave each reading a file of its own under eight random characters, and most of those readings showed the report to nobody.
Once a run, ten minutes after the start, `CrewReportFiles` judges these older files on a thread of its own: it removes each one whose name nothing kept holds, and keeps the rest.
It looks for the names in every table of the database,
in the first mate's conversations (`firstmate/sessions/`,
`firstmate/claude/` and a retired `supervision/sessions/`),
in the Claude client's own transcripts of them with the outputs it saved beside them,
and in every crewmate's `sessions/`.
Anything it cannot read, other than a file that is gone, ends the pass with nothing removed, and the next run tries again.
The database is read first, since a waiting message moves from it into a conversation and no conversation is ever pruned.
It never goes by a conversation's age: moving Infinitary to another computer dates every file anew.
The pass rests as long as it works, so it uses at most half of one processor core, and one a quit ends starts over in the next run.
A finished pass keeps its start time in the settings table (`crew-reports-judged-at`),
and later runs judge only files written after it,
so the files it kept never have the conversations read for them again.
The Settings purge removes these files with the rest of the folder (next section).
`src/core/crewReportFiles.test.ts` runs the pass over every set of places that can hold a name.

## Long texts in the overflow folder

A text past its limit is cut where it is shown to an agent, with a pointer to its whole copy in `overflow/` (`capWithOverflow` and `overflowFilePath` in `src/core/overflow.ts`):
reports,
command output,
pasted text,
message excerpts,
plan cards and the answers a message about one click on several calls has no room for (`sharedAnswers.ts`),
except words from outside kept only for some days and answers for an unsafe data reader or a crewmate whose task runs on another computer,
which could not open the file.
A saved conversation can name such a file at any age, so nothing but the crew status report pass above removes one outside a purge.
Words from outside in one are replaced in place once due ("Words from outside" below).

The Settings purge removes every file there (`removeOverflowFiles`), whatever wrote it, since it removes every task, message and conversation that names one.
It lists them right after the first mate's reset, which drops every message sent until then, so a message sent later keeps its pasted text.
A file that refuses removal leaves the rest to go, and the purge answers that refusal at its end, as for a task's folder.
A purged task's command can still be running, so `JobManager.killForOwner` drops all its output from then on, and it writes no file again.
The purge also ends it:
a background job takes a termination signal,
as at any close,
and a command still inside its limit,
which Pi's abort does not reach,
is ended as a stop by id ends a job (`JobManager.stopOwned`):
the programs it started in groups of their own too,
and whatever ignores the signal for `JOB_STOP_GRACE_MS` is killed.
A close ends only background jobs this way,
since a close the crewmate's own report asks for comes from such a command,
and the close's sweep of the programs holding the task's folders ends what lingers.
A job the captain asked to keep writes in its own kept folder, never here (`docs/leftover-programs.md`, "A job the captain asked to keep").

On a computer that runs work, a command's long output goes to `command-output/` in its task's own folder (`JobRowStore.outputDir`, which `PlacedTasks` answers).
It goes with that folder when the home purges the task, at once or when the computer is next in reach, and with the task's other leftovers a week after a close.
It is never kept apart with working files kept longer than a week.
A folder that stays because its unmerged work has nowhere to go at home keeps its output too (`docs/helper.md`, "Leftovers").
Earlier versions wrote it to `infinitary-overflow` in the system's temporary folder,
under names that say no task,
so each start of the work there removes what they left (`removeEarlierCommandOutput`).

`src/core/dispatcher.purge.test.ts` runs the purge over the kinds of file,
and `src/core/jobs/jobManager.test.ts` every kind of command that can outlive its task.
`src/core/placed/placedJobs.test.ts` runs a purge over a task on another computer, with a command still running there.

## The Antigravity program's own conversations

An Antigravity crewmate's program keeps its conversations in a folder of its own in the task's record,
`sessions/antigravity/` (`crewStore`,
`src/core/antigravity/antigravityHomes.ts`):
a SQLite database for each,
with text files and pictures beside it.
The databases hold every word the crewmate read,
in a format Google does not publish,
and an edited row leaves its old words in the file.
So nothing edits or reads them,
and words from outside leave them only with the whole folder (`removeStore`).
The app's own record of the conversation, `sessions/<id>.jsonl`, always stays.

- A closed task's goes at the close,
  once the task's programs have ended,
  with the sign-in it holds or links to:
  a closed task resumes no conversation.
  The temporary folder's pass below removes it,
  and its first pass after start-up does so for every closed task,
  which clears what earlier versions left.
  A computer that runs work removes its own at `inf:session:clean-temp`,
  and that of every task closed there as its work starts.
  It goes whatever the person keeps of a closed task's working files.
- An open task's goes when words from outside in it are due,
  by their days or by a delete ("Words from outside" below).
  The conversation is let go of between turns first,
  and the folder moves into `worktree-trash/` in one rename,
  so a quit leaves it as it was or gone.
  The task's next turn starts a new conversation,
  which hears that the earlier one could not be reopened,
  its brief, and where the app's own record of it is (`crewmateRestartText`).
- Those that nothing opens go at the next start (`removeLeftStores`,
  `src/core/homeMove/setAsideTasks.ts`):
  every task folder a move or a join set aside,
  an open task's too,
  and `firstmate/antigravity`,
  from when the first mate could run on Antigravity,
  where it stands and where a move set it aside.
  The first mate's app removes those on its own computer,
  and a work run does on a computer where no first mate lives, such as the one a first mate left.
  A task that an undone move puts back starts a new conversation.

A folder that is itself a link is left alone,
and a link inside one goes as a link,
so an account's own folder and sign-in are never reached.
A folder that cannot go yet,
such as one a program still holds open on Windows,
is tried again at the next pass or start.

Whether an open task's folder holds due words is read from around it (`storeDue`):
it does when the ledger says due words reached the conversation since it last had none (`OutsideReads.mayBeInStore`),
or when some were found due in the conversation's text.
An output saved apart from the conversation says nothing of it,
since one a command still writes can stay due after the folder went.
The ledger keeps when the earliest words of each kind the folder may hold were read,
each due by its own kind's days or delete,
and forgets them once the folder went,
so reads that come due one after another take only the first folder,
never the conversation begun since.
Earlier versions replaced the text around a folder and settled its hours,
so the first pass names each open task whose text holds a deleted note once more (`oweStores`).

The record's copy from a computer that runs work leaves the folder out,
since its databases change in place and a copy from where each file ends is no conversation (`PlacedTasks.copy`).
The home's `inf:session:delete-outside` says in `store` whether its ledger names due words there,
and the answer's `storeWent` has the home let go of its session,
so the next words open the new conversation through an ordinary open that tells the crewmate what it was doing.
The home's ledger then forgets that folder,
even when the rest of the clean-up is still to finish there (`PlacedOutsideVisit`).
A computer without that (`antigravity-store-goes.md`) still sends its folder home:
while the home's copy of a task holds one,
that task waits for the computer's update.
The folder in the copy a task left on a computer it moved off (`LeftCopy`) stays until that copy is removed.

`src/core/integrations/programStore.test.ts` holds this for an open task,
`src/core/tasks/taskTemp.test.ts` and `src/core/helper/conversations.bindHere.test.ts` for a closed one,
`src/core/homeMove/outsideWordsSetAside.test.ts` for what nothing opens,
and `src/core/placed/placedOutside.reopen.test.ts` across the connection.
`src/core/integrations/programStore.bounded.test.ts` holds,
over every order of up to three steps of reading Google or X content,
working,
waiting,
deleting and restarting,
that no store keeps a due word and none goes without one.

## Words from outside

What an integration hands an agent from a kind that fences its words, Google's Gmail, Calendar, Drive, Docs and Sheets today (`google-data`, [Integrations](integrations.md#data-from-outside)), stays in saved conversations only for the days that kind declares (`IntegrationBinding.kept`).
Google keeps 30, the same as the Claude client's own sweep (`GOOGLE_DATA_KEPT`, the captain's INF-952 answer).
Once they pass, a note, `[Google content deleted]`, takes the place of each passage (`[Gmail and Calendar content deleted]` in a passage an earlier version replaced), and the conversation stays (the captain's INF-952 answer: "Yes, replace the passage and keep the conversation").
Delete Google content, in Settings → Integrations' Data section, does the same at once for Google's words read so far, and only Google's (`inf:retention:delete-outside` with the kind's label), and the captain can ask the first mate to delete one kind's, Google's or X's, or every kind's (`delete-outside` with its `kind`, or none for every kind); a home without the `x-integration` change offers one row that deletes every kind's.
Removing Google from Settings → Integrations deletes at once Google's words read so far,
and only Google's,
since Infinitary takes a removal as the captain's request to delete (`IntegrationsServiceOptions.deleteOutside`,
by the kind's label).
Google's [Workspace API user data and developer policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) asks an app to honor such requests,
to explain how to make one,
and to keep no permanent copies;
it says nothing of a tool being disconnected and names no days.
The delete's answer says how many conversations changed,
how many are cleaned once their work pauses,
and how many on each computer that runs work follow once it is back in reach or Infinitary there is updated (`elsewhere`),
and that old copies stay until they are removed ("Old copies").

X's words (`x-data`) follow the same clock under X's own label: 30 days (`X_DATA_KEPT_DAYS`, the captain's answer on the X plan), a note naming X content in their place, the Data section's own Delete X content row, shown while an X row is there, which deletes only X's words, and, when an X row is removed, a delete of X's words read so far, and only X's, which leaves Google's to their days ([Integrations](integrations.md#x)).

A file from outside saved into a task's hand-over folder, such as a Gmail attachment (`save_attachment`, [Integrations](integrations.md#google)), goes on the same clock: `OutsideReads` keeps its kept name, kind and time per task, and the pass that replaces that task's words removes each due file, or the delete removes it at once.
On a computer that runs work the pass names the due files in `inf:session:delete-outside`'s `files`, and that computer removes them first, whatever its conversation is doing.
A task that moved there from this Mac left its hand-over folder here, so the pass first removes the due files from that folder too.
A file that cannot be removed, such as one open in another program on Windows,
holds up none of the conversation's words, on either computer:
it keeps its name in the ledger,
each later sweep tries that file alone without reading the conversation again,
and a delete counts the conversation among those that follow.
A computer that does not list `outside-files-stay` fails the whole order at such a file,
so the words there wait with it until Infinitary there is updated.
Files saved on a computer no longer on the list leave the ledger,
since nothing here can reach them.
While the list, or what each computer on it may do, cannot be read (`DevicePairing.knowsComputers`),
no computer counts as gone:
the files and the words there stay listed for a later sweep.
The answer that saved a file names its path in that folder,
so a pass that replaces the answer removes the file with it (`removeNamedFiles`),
which reaches one the ledger does not list,
such as one saved after the copy a takeover started from.
The same file saved again keeps its one name there and its 30 days start over,
so it stays while an answer that stays still names it,
and one the ledger lists goes only by its own days there.
A file the ledger does not list that cannot be removed keeps the answer until it can be,
since nothing else says it is there.
A file someone handed the task stays, whatever an answer says of its name.
The task's close removes the folder sooner.
Words a crewmate read inside such a file are not fenced, so no pass finds them; Google's notice says so.

The cut copy a late first mate turn goes on in keeps each line's own time, so its words from outside go on the original's day (`docs/claude-client.md`, "A late turn's cut copy").

`SavedOutsideData` (`src/core/integrations/savedOutsideData.ts`) owns both.
`IntegrationsService` reads the kinds, retention periods and names of older calls through `src/core/integrations/outsideDataInventory.ts`.
A passage is one fenced span with the reminder lines before and after it that name its fence; a span a shell cut short goes from its opening mark to the end of that text, or from its start to its closing mark (`src/core/storage/outsideDataScrub.ts`).
Each span is dated by the moment in its own opening mark, so an older answer goes and a newer one beside it stays.
An answer saved before the fence existed carries no marks,
and neither does a refusal that an earlier version saved:
a pass finds each by the call that fetched it,
the first mate's `use_integration` or a crewmate's `infinitary-integrations-axi call` naming that integration,
and replaces the whole answer,
dated by its own line.
A refusal in the conversation of a task closed before the update waits for a delete, since no hour brings the 30-day pass to it.
An answer an earlier pass cleaned is left as it is,
so a later delete neither lets go of its conversation nor counts it:
one that is empty, that is a note and nothing else, or that holds a note on a line of its own for each time its command called the integration (`JsonLineScrub.cleaned`).
With fewer notes than calls the whole answer goes in the same pass,
since a command can strip the marks from an answer it filters.
`src/core/storage/outsideDataAgain.bounded.test.ts` holds that a second delete finds nothing and that the first leaves none of Google's words.
A kept conversation is rewritten line by line, keeping every other line byte for byte, through a temporary file and one rename, and keeps its file times: the live copy of a Claude conversation left in several login folders is the one written last (`docs/claude-client.md`), so a rewrite never dates a frozen copy now.
A pass lists each Claude login folder's `projects/` once, the first time a conversation on this computer needs it, a folder at a time with the app's other work let in between reads, and asks whether a conversation is working before it lists anything (`ClaudeFiles.list`).
A pass reads each file of a conversation 1 MiB at a time into one buffer,
letting the app's other work run between pieces,
and keeps only the lines it would change (`src/core/integrations/outsideDataFiles.ts`):
a file read whole is held outside the JavaScript heap until a full collection,
so a first mate's gigabytes of conversations would raise the app's memory by as much.
A text file, such as a spilled output, is looked through the same way and read whole only when it holds a mark, since a passage in it may run over any number of lines.
Once the conversation is let go,
it writes each file's replacement beside it,
a piece at a time:
the file's own bytes with the kept lines in their places while the file is still the size and change time it read,
and otherwise the file read and replaced again (`writeDue`).
`src/core/integrations/outsideDataPieces.bounded.test.ts` holds that the same words go wherever a read ends and that a visit tried again misses nothing due,
and `src/core/integrations/outsideDataFiles.test.ts` holds the memory a pass takes.
Only then does it ask whether a turn holds the conversation, and from that check to the last rename it reads only each file's size and change time and renames, so no turn opens a file between its check and its rename.
A file written since its replacement was read keeps what was written: it is read and replaced again, up to three times in a pass, and otherwise the conversation is read again on a later sweep.
A line the client is still writing is left as it is.
A line cut inside its JSON that has more of the conversation after it, as Pi leaves one when it opens the conversation again, loses its due words by its text, up to where it was cut.
A last line that was cut does too in a copy no run writes,
such as a set-aside folder's or that of a task whose computer is no longer on the list,
since nothing finishes it there (`ScrubRule.noWriter`).
A file that could not be read keeps its words while the conversation's other files go, and the conversation waits for a later sweep to read it again (`DueFound`).

### The one list of live places

Every place the crew uses now that keeps words or files from outside is named once, in `LIVE_PLACES` (`src/core/integrations/livePlaces.ts`).
The pass at the end of the days, both deletes and a removal work from that list, on the first mate's computer and on each computer that runs work.
A place no conversation keeps must be given a pass of its own, or the app does not compile (`OutsidePlaces`, `src/core/integrations/outsidePlaces.ts`).

| Place | What it keeps | When its words go |
| --- | --- | --- |
| `crew-conversation` | A crewmate's saved conversation, `crewmates/<taskId>/sessions/`. | With its task's visit. |
| `claude-transcript` | The Claude client's transcript and the outputs it saved beside it, under `projects/` in each login's own folder, every copy a move between accounts left included. | With the visit of the conversation it belongs to. |
| `firstmate-conversation` | `firstmate/sessions/`, `firstmate/claude/` and a retired `supervision/sessions/`. | With the first mate's visit. |
| `command-output`, `long-answer`, `client-output`, `kept-client-output` | The outputs saved apart from a conversation, below. | With its task's visit. |
| `placed-answers`, `unanswered-events` | What the two computers of a placed task keep to answer each other. | With its task's visit, through the store that holds the file. |
| `saved-file` | A file from outside in a task's hand-over folder. | Removed whole, by its name in the ledger. |
| `overflow` | The long texts in the first mate's `overflow/`. | At most once an hour, or at once on a delete. |
| `waiting-messages` | Every message no turn was handed yet, the first mate's and a crewmate's (`InboxStore.rewritePending`). | At the first sweep after its days, whatever else is due. |
| `rule-runs` | A rule's runs, their prompts and event summaries (`ScheduleStore.rewriteRuns`). | At most once an hour, or at once on a delete. |
| `timeline` | A task's lines, such as a steer or why a call sent nothing (`TaskEventStore.rewriteOutside`). | At most once an hour, or at once on a delete. |
| `kept-asks` | The calls kept for the captain, with a place's own question and the outcome (`TaskDeliveries.rewriteOutsideAsks`). | At most once an hour, or at once on a delete. |
| `panels` | What a panel that read words from outside keeps: its store's entries, and the files its pages show, in `panel-files/` ([Integrations](integrations.md), "How a panel reaches them"). | At the first sweep after its days, or at once on a delete. |
| `antigravity-store` | The Antigravity program's own folder beside a crewmate's record, whose words cannot be replaced one by one. | Whole, with the visit of the conversation it belongs to (`storeDue`, above). |

`src/core/core.outsidePlaces.integration.test.ts` holds the list to the app.
It plants made-up words through the Google and X stand-ins, uses them in every live flow, and searches the app's whole data folder, each table of its database and the Claude client's files.
It fails on words in a place the list does not name, on words left after both deletes, and on words left once their days have passed.
A new place that keeps such words is one entry in `LIVE_PLACES` and one flow in that test.

A question a place asks on a card is kept once,
in its ask;
the card's saved body holds a line of the app's own where it stands,
and only a card on its way to the captain's screens has the words put in (`withPlaceQuestion`,
`src/core/orchestrator/placeQuestion.ts`).
Once the question's words are due, the card says it is no longer kept.
A note the captain points at the question with quotes that line, never the place's words (`withoutQuestionWords`,
`src/shared/cardNoteTargets.ts`),
since a note goes on into the thread and the asker's conversation as the captain's own.

It also reaches the outputs saved apart from a conversation, which `taskWordFiles.ts` (`src/core/integrations/`) lists for every pass:

- a task's own,
  visited with its conversation:
  a command's in `command-output/`,
  a long tool answer's in `temp/answers/`,
  and those of the Claude client's background commands in its scratch (`temp/claude-<uid>/<project>/<session>/tasks/`, or `temp/claude/...` on Windows),
  there and in working files kept longer than a week;
- the long texts in the first mate's `overflow/` folder (`OverflowWords`),
  which name no conversation:
  the first pass there reads every file,
  and a later one,
  at most once an hour or at once on a delete,
  reads only a file written since or one with something now due,
  as the ledger notes when the earliest words left in each file were read.

An output is no conversation's own file, so replacing words in one lets go of no conversation.
A running command may still write its output,
so a file with something due that a command writes waits until that command ends,
and its task is visited again on the next sweep (`JobManager.runningOutputs`).
A text the captain pasted (`pasted-text-*`) is their own message, handed on by its fingerprint, so it stays as they sent it.
A file a crewmate made, in its working copy or anywhere in its temporary folder, is never read.
A pass before this one settled conversations without reading their outputs,
so the first sweep, or a delete before it, visits once more each task that may still hold some,
once for this computer and once for each computer that runs work,
when it first lists `outside-words-in-outputs` (`OutsideReads.readOutputs`).
A first mate that arrives, takes over or joins on a computer brings the ledger it kept elsewhere,
so the hand-over leaves this computer marked as read only where its own outputs were (`ledgerArrivedOn`),
and the next sweep reads the rest.

The app's copy of a Claude transcript is rewritten the same way as the client's, so it stays a byte prefix of the original and keeps being copied.
A reader that follows a file by its offset starts over when the file was replaced (`SessionFollower`, `SessionRecordStore`).

A crewmate's conversation on a computer that runs work is replaced there, by that computer (`inf:session:delete-outside`, `PlacedSessions.deleteOutside`; [Helper](helper.md#words-from-outside)).
That computer reads its record under `tasks/<taskId>/sessions/`,
its own Claude client's files for it and the same outputs saved apart from it,
only between turns and with nothing of its client's own running,
and answers `waiting` otherwise.
It also replaces what waits there for the home to answer,
a steer no turn read and the end of a finished background command's output,
through the one writer of each file,
so no event is lost and none of the words stays in memory (`SessionHostOutside`).
A conversation open there is let go of before its files are written, so none of the words stays in its memory either.
This Mac then opens it again, routed first, on a computer that can be asked to hold that open (`reattach-only-open.md`); an older one opens it again by itself from its files, so this Mac lets go of its own session for it before asking, and the next words open it through an ordinary open, checked as new.
While an open of that conversation there is still unanswered,
or answered but not yet accepted here,
this Mac asks for none of its words and lets nothing go,
and the conversation is cleaned on a later sweep;
an order for saved files alone (`filesOnly`) goes even then.
From its ask until the reopen it asks settles, this Mac sends that computer no open and no words for the conversation; if the answer is lost, this Mac opens it again routed, as if it had been let go.
An open this Mac asks meanwhile, after that computer restarted, waits for the answer and is then the one reopen.
This Mac never reattaches to what an older computer opened again by itself, so the next words route as for a new conversation.
It marks that conversation so before letting go of its own session, and words already waiting for that computer's update go then.
While this Mac's own turn on it has not ended, the cleanup asks for none of its words, marks nothing and leaves no release for that turn's end; a later pass cleans it.
This Mac then copies each file that computer changed whole into its own copy of the record, written beside it and renamed into place once whole, and with them any file of its copy that still holds due words, so a pass a drop cut short is finished on the next.
The answers this Mac kept for that conversation's callbacks (`crewmates/<taskId>/placed/calls.jsonl`) are replaced here first, whatever that computer can do.
A computer out of reach or on another contract major is asked again on a later sweep: its own record, and this Mac's copy of it, keep the words until then, since this Mac's copy follows that record by where each file ends and can only take it whole once that computer has replaced them; the answers kept for its callbacks go at once.
A computer no longer on the list has nothing more to copy, so this Mac's copy is replaced here, as a task of its own is.

It does not reach what an agent wrote in its own words, such as a report, a card, a note or a file it made; those stay until the task is deleted.
Nor does it reach copies outside the saved conversations: what the AI provider received, a backup, or an export.

Where the words went is a ledger,
`userData/integrations/outside-reads.json` (`OutsideReads`,
0600):
for each conversation,
the hours in which it received fenced words,
the time of the captain's last delete,
and each kind's own last delete,
made when a row of that kind was removed,
which reaches that kind's words alone.
`IntegrationsService` writes an hour there whenever it fences an answer or a rule's event summary for a reader.
Some conversations may hold words no hour there names,
so each is read whole once more when everything read by then is due (`OutsideReads.oweWhole`):
the first mate's and those of the tasks open at a takeover,
which starts from a copy that may lack the last hours the first mate before it wrote,
and at the update from a version that noted no hour for a refusal.
Such a read says nothing of the Antigravity program's store,
which goes only when the ledger or the conversation's own text says it holds due words.
A sweep on the shared ticker, once a minute, reads only the conversations holding an hour that is now due, and only the files written since then, so it never walks every saved session.
A conversation in a turn is never rewritten under its writer.
The pass lets go of it between turns, so its next turn opens it from its files, and one that is working is noted to be visited again on the next sweep, whatever its files' age.
The first mate keeps every conversation it had, so the pass lets go of its live conversation only when a due file is one the seat resumes from:
the current Claude session's transcript, outputs and the app's copy, or the Pi session file.
Due words in its earlier conversations are rewritten with the live one left open, and the log says which of the two happened (`[outside-data] firstmate: ...`).
Until a visit finishes,
the app keeps in memory which of the conversation's files a visit found nothing due in,
each with its size,
its change time and when the earliest words left in it were read (`ClearedFiles`):
the next visit opens only a file that changed since,
one whose words came due since,
or one with something due.
A file that could not be read is never among those, nor one whose cut last line a visit left to a writer it no longer has.
A computer that runs work reads every file of a conversation at each visit, since its clock is its own, and a task that no longer exists is dropped from the ledger.
`src/core/storage/outsideDataScrub.test.ts` holds the replacement over lines as Pi and the Claude client save them,
`src/core/integrations/savedOutsideData.test.ts` holds the pass over a scratch userData with the Google stand-in,
and `src/core/placed/placedOutside.test.ts` holds it over a crewmate on a computer that runs work,
across the real connection.
`src/core/homeMove/outsideWordsSetAside.test.ts` holds it, with the Antigravity program's folders, over the task folders set aside at the home and on a computer a first mate left.
`src/core/homeMove/setAsideRecords.bounded.test.ts` holds it over a first mate's record set aside and the Claude client's files left beside it,
on both kinds of computer,
in every place such words are kept,
and `src/core/homeMove/setAsidePanels.bounded.test.ts` holds it over what panels saved and kept in that record.
`src/core/personal/panelLeftovers.bounded.test.ts` holds it over the live record's panels: a draft's store and the files a panel and its draft kept.

### Old copies

An old copy is a record the crew no longer works from:
what a move or a join set aside,
what a task that moved to another computer left behind on the first one,
and freed space inside a database file until SQLite writes over it.
It is no place of the list above, and it stays until it is removed itself: the notice before the sign-in, the answer of both deletes and the docs site say so.
The person removes what a move or a join set aside in Settings → General (`docs/devices.md`, "What a move set aside").
Until it is,
words due in it are still replaced on the same clock in two kinds of copy,
as the rest of this section says:
what a move or a join set aside,
and a task's folder on a computer it moved off.

A task moved off a computer that was out of reach leaves its whole folder there until it moves back or closes ([Helper](helper.md#moving-a-task-off-a-computer-that-is-out-of-reach)).
Each such copy is a reader of its own in the ledger (`LeftCopy`,
`src/core/integrations/leftCopies.ts`),
starting with the hours and files its task still has there,
so its words and saved files go on that computer at the first sweep after it is back,
wherever the task runs by then.
Its first read takes the whole copy, since a version that followed none may have settled what is still in it.
A delete's answer counts the copy as its task's, once.
When the copy is removed,
its record comes home only after every word due by then is replaced there,
in the passes' own queue (`SavedOutsideData.leftRecordHome`),
so none this Mac's copy let go of comes back.
`src/core/placed/leftFoldersOutside.test.ts` holds this and the folder a move leaves here, across the real connection,
and `src/core/integrations/leftCopies.bounded.test.ts` over every walk of up to four reads, moves, returns, passes, deletes and closes.

What a move or a join set aside is read too, on this Mac and on each computer that runs work (`SetAsideEverywhere`, `src/core/homeMove/outsideWordsSetAsideHome.ts`).
Under `moved-away/<move>/` the task folders are those in `crewmates/`,
`made-since/crewmates/`,
`handed-over/crewmates/` and `work/tasks/`,
and in each the conversations in `sessions/`,
the answers kept in `placed/`,
the outputs saved apart from a conversation,
and the files from outside in its hand-over folder.
Those outputs are a command's in `command-output/`,
a long tool answer's in `temp/answers/`,
and those of the Claude client's background commands in its scratch (`temp/claude-<uid>/<project>/<session>/tasks/`, or `temp/claude/...` on Windows).
A task that ran on another computer can also hold what its home never answered:
a steer no turn read, in `outbox.jsonl`,
and the end of a finished background command's output, in `jobs.json`.
Both files are read too.
The first mate's own record is `moved-away/<move>/` itself and its `made-since/` (`setAsideRecords`,
`src/core/homeMove/setAsideRecords.ts`).
In it the pass reads the conversations in `firstmate/sessions/`,
`firstmate/claude/` and `supervision/sessions/`,
the long outputs in `overflow/`,
less a text the captain pasted,
which is their own message,
and in its `firstmate.db` the rules' runs and every message still there,
one its last turn was handed too,
since nothing there marks that message waiting again (`rewriteSetAsideRecord`,
`src/core/storage/setAsideRecordWords.ts`).
There it also removes what panels saved in their stores (`plugin_kv`) and the files they kept (`panel-files/`),
by the rule the live record's panels are held to (`docs/integrations.md`,
"How a panel reaches them"):
which kinds each panel read is in that record's own `integrations/panel-reads.json`,
and an entry or a file goes once one of those kinds is past its days,
or deleted by the captain,
since the entry was written or the file was kept.
A draft's go by its panel's reads,
since no start comes there to clear them.
An entry or a file that went counts as no conversation in a delete's answer,
as in the live app.
A `panel-reads.json` the pass could not read leaves the stores and the files for the next pass, as a file it could not remove stays for it, and neither holds up anything else.
That database is read on the database thread as the version that left it wrote it,
never migrated,
and the freed bytes of what was replaced or removed are zeroed.
A move copies the Claude client's files to the new home and leaves the ones on the old computer,
so the pass also reads the client's own files for each session such a record or task folder holds a copy of,
and for the one the first mate was in as it left,
in every login's folder (`LeftClaudeFiles`).
One that a conversation living on that computer now also holds is left to that conversation's own pass,
and the folder is read again once it lives there no longer.
On this Mac a task that runs on another computer is no such conversation:
its folder here is only a copy (`LeftClaudeFiles.live`).
Right before the files are written the pass asks again,
and leaves the folder to the next one when a first mate or a task came back meanwhile.

The ledger names none of what was read in these copies,
and some belong to tasks the record does not hold,
so the first pass reads each folder whole and keeps,
in `moved-away/outside-words.json`,
its files' count,
size and newest change and when the earliest words left in it,
or in the client's files for it,
were read,
or a panel's entry left there was written or its file kept (`SetAsideWords`,
`src/core/homeMove/outsideWordsSetAside.ts`).
A later pass reads only a folder that changed, holds words now due, or held something the last one could not finish, such as a file it could not read.
That file holds none of the words, and it stays beside the moves' folders, never in one, so it neither changes a move's folder nor brings back one that was removed.
A due answer that names a file saved from outside takes that file with it, since no ledger lists the files in a hand-over folder set aside.
A due file the ledger does name goes from those folders too,
and one that cannot be removed there,
such as one open in another program on Windows,
keeps its name in the ledger for the next sweep and holds up neither the live conversation nor its own saved file.
The home reads its own folders,
and asks each computer in reach,
at most once an hour (`inf:computer:set-aside-words`;
`docs/helper/words-from-outside-set-aside.md`),
and all of them at once on a delete,
whose answer counts a conversation once however many copies of it changed.
A computer out of reach at a delete is asked at the first sweep after it is back.
A computer that does not list `set-aside-words` keeps those words until Infinitary there is updated,
and one that only controls this Mac,
or whose first mate ran by a command that ended for good,
runs nothing that could remove them.
The Antigravity program's own folders in what a move or a join set aside go whole at the next start ("The Antigravity program's own conversations").
Once a person removes such a folder (`docs/devices.md`,
"What a move set aside"),
nothing names the Claude client's own files for its conversations any longer,
so no later pass reads those.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Scale, polish and retention (task-system P5, the final phase; `docs/task-retention.md`, architecture §19): the board push switches to `inf:tasks:delta` after the first push, at any board size - the delta is a DIFF of the snapshot just rebuilt against the one last pushed (`diffTaskBoards`), so `applyTaskBoardDelta(prev, delta)` equals the fresh read by construction and a derived-flag change travels like a written one; the read executor folds it (`deltaFromPush`) and re-reads on a gap; the first push, and the first after rows vanish, is a snapshot.
  `PROTOCOL_VERSION` 1.3.0; `tasks.onBoardDelta` is a sub-key, no new top-level `window.infinitary` key, no new tool.
  Ordinary timeline events fold past `TIMELINE_CAP` (500) toward `TIMELINE_KEEP` (400) into one `compacted` head that absorbs an earlier fold's counts (counts only, never content; inside the write that crossed the target); R2 provenance events are exempt, so evidence-heavy timelines may exceed the target.
  `task_changed` carries `kind`, `closedReason` and `from` (the status the emitter last saw): the character celebrates a landed/merged transition and is confused by a failed one, keyed on `from !== status` so a later write on a closed row never re-fires (`store.ts`; `task_landed` still flows for the feed and Observe).
  The JSONL export (`pnpm export:tasks`, `src/core/tasks/taskExport.ts`) is the five record tables verbatim, keys in schema order, event ids omitted; `TaskService.archive.importRecords` reloads it through the one writer and refuses before writing on any collision - round-trip tested.
  `pnpm measure:sessions` (`scripts/measure-session-footprint.ts`) sizes every session file by byte class, read-only; sessions are durable (D2) and NOTHING prunes them - the scrubbing pass is a proposal in `docs/task-retention.md` awaiting a captain call.
  Observe lists every closed task's kept session at one parse per `(path, mtime, size)`.

## Saved change stories

Prepared change-story assets stay beside retained card media, outside its scratch folder and working copy, while their revision is the newest or the last published one (the unresolved opening occupies the latter slot until its outcome is known).
TaskService keeps only those two immutable revisions (one when they coincide), reusable upload receipts and the last complete publication in the task's delivery record (`docs/forge.md`, "Saved change stories").
Merge cards get independent copies under fresh names in `cards/`, with both their body URLs and picture/recording metadata pointing to those copies.
Discarding older revisions removes their unreferenced story copies, never shown-card copies, source files or hosted attachments.
Refused preparations discard their unretained staging copies, including early validation and busy-operation refusals, without removing files the active operation still needs.
Closing a task, retiring its working copy, and purging local records never delete hosted attachments.
