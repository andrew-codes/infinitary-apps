# The task record and its protocol

The task as a record (task-system P0) and the wire protocol over it (P3).
`docs/architecture.md` §19 summarizes the whole task system; capture is `docs/task-capture.md`, the graph `docs/task-graph.md`, retention `docs/task-retention.md`.

## Specifications and composed records

The task core references its current immutable `task_specifications` revision through `specification_id` (INF-1296 piece 5).
A specification holds the authored goal, intent and prompt; a scope edit writes a revision rather than changing earlier words.
The migration records the current older specification without inventing when it was authored or who authored it.
A later scope-edit event names its specification revision and keeps the existing `journal` retention mark, so compaction cannot remove that reference.
Export includes earlier revisions and any raw current specification the compatible task line cannot reproduce exactly.
Import remaps their local identities while preserving revision order and the current reference.
The remaining work-shape families live in `task_contracts`, `task_programs`, `task_workspace_facts`, `task_placement_requests` and `task_routing_requests`; unknown older fields remain in `task_legacy_shapes`, not a new permission source.
`task_record_history` retains the closed policy snapshot, older result copy and unreadable older evidence.
The internal read-only `task_records` view assembles these sources under the older column names for compatible consumers; it is neither another writer nor a published SQL surface.
The task row no longer has the specification, shape, delivery or superseded execution columns.
The typed scheduling columns and the existing activity/assignment/outcome indexes remain on the task row; they are not a generic operational payload.
`TaskService` coordinates all writes in the existing transaction, through named evidence, permission, validation, execution and task operations.
`TaskService.readProjection` shares composed task records and relationship reads within one synchronous board, presentation, roster or context read.
The host joins the same projection with settings, project, device, narrowed sign-in and declared-run facts and each project's applying standing directions through their existing owners; the merge question's pass over a project's approved changes is one such read (`BatchesOptions.readApprovals`), and a committed knowledge write in it reads the directions anew (`StandingDirections.readProjection`).
A board's current cached record can seed that read, so its posture witnesses do not decode the record again.
The open messages' read (`AskEnding.openThreads`) reads ahead into the projection what each message's thread walk reads, one statement per kind for each level of work instead of one per task (`AskThreads.readAhead`); the walk reads anything not read ahead itself, so each thread is the one it walks alone.
The first mate's context lists only the newest few open messages, so it picks those by id first and walks their threads alone (`AskEnding.threadsFor`).
After a fold it lists every one, and walks their threads once, ahead of the turn that serves them (`ContextReadAhead`).
The crew status of the first mate's context reads ahead the same way for its active tasks (`TaskService.readAheadTaskFacts`): each task's links, references, live children, last report, newest restart note and escalations, one statement per kind; the context then reads the card stack once, the shown captain resolutions in one pass and the projects of every repository in one statement.
A presentation refresh borrows current records from the board cache, overlays pending creates, changes and removals, and reuses them in its pure metadata publication only while the task sequence remains unchanged.
During a presentation refresh with a built board, the connection reuses unchanged inbox, card, report, incoming link and live child inputs (`presentationReads.ts`), never the posture itself.
Temporary triggers evict both sides of a changed key, a commit on another connection clears them at the next pass, and a transaction neither uses nor populates them.
An empty inbox window still applies only to a narrower window and no higher attempt budget.
The card stack reads priority and parent from current kept records when available.
Owner-derived posture, place, ask and dependency facts share the same projection through `TaskService.projectedFact`; each task's fact is derived once for that snapshot.
The crew counts read every active row's posture in one such projection, as the presentation pass does (INF-2342).
A tasks listing composes its page in one such projection, and each idle ladder pass reads its witnesses in one, so a row's neighbours and a task's witnesses decode a record once (INF-3412).
Each idle ladder pass reads every link touching live work once, in an order that supplies both the incoming and outgoing lists, with blocker row facts on the same read.
It batches any remaining wait endpoints, live children, latest stop lines and start go times, one statement per kind (`TaskService.readAhead`, INF-15677); the pass reads anything not read ahead itself, so it answers as it would reading each task alone.
The ready sweep (`CrewWatch.sweepGates`, after every close and every minute) reads its synchronous stretch in one too, which is the whole sweep unless it starts a task or drives a move; what runs after such an await reads afresh.
The minute's check reads (`CrewWatch.pollCheckWatches`) read their synchronous stretch in one, up to each read's first wait on the forge, so the look over every live task reads each project's row once, however many of its tasks have pushed branches (INF-17121).
For a branch-only change, that look first asks whether a read is owed (a turn ended, a run started, or a merge card waits on its version), and only then reads the task's project and work posture; a located change reads its handle without its versions (`TaskService.changeHandleFor`).
What the host answers each of those reads is handed on in an event-loop turn of its own, one behind the other (`ReadingTurns`), so answers that land together never record as one stretch, and a reading's record writes and its answer read the project's row once (INF-17159).
The run watch's readings stand in the same line, since the same tick sets them off, and so do the check and run watches that wait on one shared read of a project's runs while their own are queued (INF-17187).
A reading with none ahead of it goes on at once and keeps its turn for the answers it gets in it, so only readings behind another wait.
The board's push and the presentation refresh wait for the end of that line, so writes spread over its turns still share one of each.
A posture's blocker reads (`liveBlocks`, `waitingOn`, `blockersHoldingClose`) select the blockers in the statuses they need before composing records, leaving finished blockers' retained payloads unread (`TaskStore.getAmong`); a blocker whose row facts the projection already read in another status is not read again.
The unanswered-request witness seeks the first real first-mate action and child activity times instead of decoding the task's timeline or its children's records.
Task writes suspend the task and relationship reads and clear them, including derived facts, on success or rollback.
Completing the synchronous projection drops its shared facts and derived facts; the task records it built stay in the kept copy below.
Recent supervision outcomes seek the newest sort ids through their ledger index before reading payloads, rather than sorting the retained history.
The former public `recordDelivery` field bag is private; fixture injection of older mixed records lives only in the test helper.

## The kept copy

`TaskStore` keeps each task record it built between reads, so a pass that reads the same tasks again builds only what changed (`src/core/storage/keptTaskRecords.ts`).
The rule: a task record read at any moment equals a fresh build of that task's saved rows at that moment, delivery facts included.
It keeps every live task's record and the most recently read closed ones, at most the larger of 256 (`KEPT_CLOSED`) and the number of kept live records: the idle pass reads each waiting task's closed blocker and its parts every minute, and a smaller bound would rebuild them all on each pass.
The live lists (`listByStatus`, `listLive`, `listOpen`, `listActive`, `listChildren`, `listLiveChildren`), the ready sweep's open-work lists (`listReady`, `listAwaitingApproval`, `listDeadBlocked`) and `getMany` select ids in their usual order and build only the records the copy lacks, in one read of their rows; `getAmong` answers held records from it.
The open-work lists select those ids from `tasks`, not the `task_records` view, which composes each candidate's shape and history before the query can sort or drop its row.
`listByStatus` also keeps the ids it selected and answers from them again while the copy has dropped nothing since (`KeptTaskRecords.stamp`), so the first mate's context, which reads the same lists on every turn, skips the select between writes.
`TaskService.keptUntilWrite` keeps another answer drawn from task records and stays by the same stamp,
such as the tasks whose move takes their runs out of a computer's line (`src/core/tasks/movingOffLine.ts`),
which every held run asks for when the line moves.
A record's delivery facts are still composed on first read, and the composed value stays with the kept record until a write drops it.

There is one copy per database connection, shared by every `TaskStore` and `TaskWriter` on it, and these drop records from it:

- `TaskWriter.write` drops, after its commit and before any listener reads, each task its change names and each task it removed.
- A write of a stay's state (`TaskExecutionStore.setStayState`) drops its task, though it writes no task row, so an answer kept from stays goes too.
- A row write through the writer outside any `write()`, such as a graph move called on its own, has committed already, so `TaskWriter.touch` drops its task at once.
- A reset drops everything; a presentation republish alone wrote no row and drops nothing.
- `interruptLeftRunning`, which writes past the writer when `TaskService` is built, drops everything, so a service starts with an empty copy.
- Another connection's commit drops everything: the copy compares SQLite's `PRAGMA data_version` before it serves, once per synchronous projection.
  The word index's writer commits only to a file of its own for that reason ("Searching the record by its words").

The copy is never read or filled inside a transaction, so every read inside a write is fresh and nothing a rollback takes back is kept.
Only the task writer's store serves from it; a `TaskStore` built on its own keeps nothing and reads afresh.
In strict mode (`TaskServiceOptions.strict`, every unpackaged build) a kept record is frozen through every nested object, delivery facts included, so a caller that changes a record it read fails instead of changing every later reader's copy.
A test that writes task rows with raw SQL or a `TaskStore` of its own on the same connection models a write past the app, so it drops the copy (`KeptTaskRecords.of(db).forgetAll()`) or reads through a newly built `TaskService`, as a start would.
`src/core/tasks/keptTaskRecords.test.ts` checks the rule over fixed-seed sequences of real `TaskService` writes, another connection's write, refused writes and resets, each followed by every read kind compared with a store that keeps nothing.

A start lists its active tasks as it builds `TaskService` and its open ones in the first ready sweep, both from an empty copy.
So before it builds `TaskService`, it reads every live task's rows on the database thread (`readLiveTasksAhead`, `src/core/storage/liveTasksAhead.ts`).
It reads them with the statements those lists run, and waits for that read without holding the main thread.
The lists then find the rows' pages in the system's file cache, also after the computer restarts, when it holds none of them.
Without that read, each list waited 0.4 to 0.6 s for the disk on a record of 1,600 live tasks (INF-17504).
The read runs before the project git endpoint opens, since until `TaskService` attaches the endpoint answers as if no task had a branch.
A read that fails is logged and costs only its head start.
A table a record starts to read joins `RECORDS_AHEAD` there; `src/core/storage/liveTasksAhead.test.ts` fails for one left out.

The idle sweep and the first board also read closed tasks: those live work waits on, their parts and the questions about them, and the week's closed work with what it links to.
The start reads those on the same thread beside the rest of its work (`startReadsAhead`, `src/core/storage/startReads.ts`), the sweep's first.
Boot recovery waits for the sweep's share before it sweeps, and a board built from nothing waits for its own (`TaskProtocolOptions.readAhead`), so neither waits for the disk on the main thread.
Without it, on a record of 1,600 live tasks with none of it in the file cache, the sweep held the main thread 0.6 s, and one turn of the first board 0.5 s (INF-17647).
A failed read is logged and costs only its head start, and a quit stops the rest of it (`stop`).
A new relation through which either reads other tasks joins the ones there; the second case of `src/core/core.liveTasksAhead.integration.test.ts` fails for a closed task the main thread reads first.

## A task's title

A task's title is the one line the board, the feed, a card's strip and the record show for it, and it holds at most 64 characters (`TASK_TITLE_MAX`, `src/shared/taskTitle.ts`).
The first mate's `spawn_crewmate` and `create_task` cut a longer title after its last whole word that fits,
marked with an ellipsis (`handOverTitle`,
`src/core/pi/handOver.ts`),
so starting work never takes a second call for its name;
the answer shows the title as saved.
A longer title any other author writes is refused whole, never saved cut: the refusal names the room and the title's length, and the author says it shorter.
That covers the first mate's `update_task` (`TaskService.updateFields`),
a crewmate's `file_followup` and `start_program` (`Intake.plan`),
and an after-merge step's title,
whose room leaves space for the `Continue: ` its task adds.
A title the host makes itself from longer words has no author to refuse, so it ends on its last whole word that fits, marked with an ellipsis (`shortTaskTitle`): the first sentence of a captain's message filed as a question, a card's title on the record it files, `Review: ` and `Assess repair: ` before a builder's title, a required action's title, a program part's label, an operation's words, and a goal standing in for a missing title.
Only a first word longer than the room is cut inside it.
`TaskService.create` and an operation's revision apply the same shortening to any title past the room that reaches them, so no path saves a title cut mid-word; titles saved before this rule keep the words they were saved with.

## A task's short title

A task may carry a short title: its name in at most three words and 24 characters (`SHORT_TITLE_WORDS`, `SHORT_TITLE_MAX`, `src/shared/taskTitle.ts`), in the title's language, for places where a label holds only a few words, such as the crew's labels.
Whoever writes a title writes it beside the title: the first mate's `spawn_crewmate`, `create_task` and `update_task` (`short_title`), a crewmate's `file_followup` and `start_program`, and a plan card's parts (`short_title`, `src/shared/planParts.ts`), which `start_plan` files with each part, as its `changes` may revise it.
An unsafe data reader's offer row (`BuildRows.keep`) keeps no short title, since its words are untrusted: the task filed from it reads its title in a short title's place.
One past its room is refused whole as a title is (`shortTitleRefusal`): the refusal names the room and its words and length, nothing is filed or changed, and the author says it shorter; nothing is saved cut.
Words are counted between spaces, so a title in a language written without them counts as one word and is held by its 24 characters.
A new title without a new short title drops the saved one, since it named the old title; a short title alone, or an empty one that clears it, leaves the title as it is.
Starting a task again copies its short title with its title into the fresh task.
The record keeps it in the task row's `short_title` column (`docs/saved-data-compatibility.md`, "A task's short title"), the task export carries it, a task's view carries it as `shortTitle` on `tasks.board` and `tasks.detail` (`src/shared/contract-changes/short-titles.md`), and a by-key task read (`tasks` with `key`, `src/core/tasks/taskQuery.ts`) carries it as `short_title`, null when the task has none and marked as its title is for an unsafe data reader's follow-up (`docs/agents-reach.md`), so the first mate can find the tasks whose labels read a cut title; a list read leaves it off.
A task with none - one saved before short titles, one whose author wrote none, a program's part titled from its label, and every title the host makes itself, such as a review's or an intake step's - reads its title in a short title's place through one shared helper (`taskShortTitle`): the title whole when it has three words or fewer, else its first three whole words marked with an ellipsis.
The helper never chooses or cuts a word, so a single word longer than the room stays whole and the surface that draws it decides what fits.
A review's crew label reads `Review: ` before its builder's short title, while its builder is on the task board, rather than its own title's first three words, which the `Review: ` prefix spends (`docs/crew-orbits.md`, "Crew labels").

## A task's markers

A task may carry markers: short strings its filer chooses so later work can find it, such as `item:2065`.
The app stores and matches them and never builds,
splits or explains one;
what a marker means lives in the instructions that set it,
such as a repository's own docs,
as a required action's `sharedId` is matched and never read (`docs/required-actions.md`).
A crewmate sets them on a follow-up it files (`file_followup`,
`markers`),
and the first mate on a task it files (`create_task`) or edits (`update_task`),
where the list given becomes exactly the task's markers and an empty list takes every one off.
A marker is 1 to 64 printable ASCII characters with no spaces,
and a task carries at most 20 (`markerRefusal`,
`markersRefusal`,
`src/core/tasks/taskMarkers.ts`);
a list past a bound is refused whole in words that say what passes,
and nothing is filed or changed.
The record keeps one `task_markers` row per task and marker with who set it,
a crewmate or the first mate (`docs/saved-data/task-markers.md`);
`TaskService.replaceMarkers` is its one writer,
and each change writes one quiet timeline line for the markers added and one for those taken off,
off the feed.
A by-key `tasks` read carries the task's own markers as `markers`.
`tasks` with `marker` lists the tasks a whole marker finds,
and with `marker_prefix` those any marker starting with the prefix finds,
under the usual status,
project and parent filters;
each row then carries `matching_markers`,
the markers that found it.
A closed task carries its markers on into the task its work moved to,
through chains of closed tasks:
the task its `replaced-by` link names,
and the fresh attempt whose `retry-of` names it after a stronger-model move,
read as `TaskService.resolve` reads a name;
so a marker finds the live task now doing the work,
and such a marker names the key of the task it came from (`from`).
The list walks the rule forward from the markers in the record reader (`markerSelectionClause`),
and each page's rows walk it back from the page's own tasks,
so their cost follows the page (`TaskMarkerStore.carriedInto`,
`src/core/storage/taskMarkerStore.ts`);
`src/core/tasks/taskMarkers.bounded.test.ts` checks both against the rule on every record of three tasks.
A computer that runs work refuses markers, and a list by marker, when its home has no `task-markers` change, since an older home would drop them (`src/shared/contract-changes/task-markers.md`).
The task export carries no markers, so an imported task carries none.

## Conversations on a task

`TaskService.turns.setSessionFile` commits the current resume pointer and its `task_sessions` association together.
`CrewSessions.recordCrewSession` supplies the resume token, durable transcript file, computer and device, provider and model, account, and why the conversation opened at start, renewal, move, recovery and turn completion.
A conversation key comes from its resume token: a Pi file name without its suffix, or a Claude conversation id, never a placed proxy's construction id.
A Pi token is a path on the computer that runs the session,
so every reader takes it by that computer's path rules (`src/core/session/tokenFile.ts`):
a Windows path under a Mac or Linux home is still the session's file.
One row belongs to one conversation on one task; reopening it updates its last observed activity and serving metadata without replacing its first observation or opening reason.
`opened_at` is when this association was first recorded, and `last_at` is the latest recorded lifecycle boundary, not a claim about a provider's message timestamp.
A backend that mints its id during its first turn is recorded when the resume token becomes available; until then the runtime retains why it opened.
A task whose start finished but whose record names no conversation,
such as one whose first turn failed before its backend gave an id,
opens a new one (`TaskService.opensUnsaved`):
for a message,
a Start,
what waits on its lane or a move to another model.
That conversation is told it continues the task,
with the brief,
as an unopenable one is;
a task still starting,
waiting to start or closed opens none,
one at the home whose record names no folder opens none,
and a notice of the app's own opens none either (`CrewFacts.asksForCrewmate`).
The current resume pointer is the task's resume binding on its execution record, and `current` is derived from that binding rather than stored on the conversation row.
A by-key `tasks` read includes `sessions`; list reads stay compact.
Each row names its transcript file and computer, model and provider, account, opening reason, timestamps and whether it is current.
A stronger-model task names `earlier_attempt` by task key; reading that key lists that attempt's own sessions, never copies them onto its successor.
For conversations retained before associations existed, the by-key read also lists this computer's session-folder files, including copies from another computer, through `sessionFilesIn`.
A retained file already named by an association is not repeated, and served sidecars are not conversations.
Unrecorded files have no model, account, reason or timestamps; their computer names the location of the retained copy, not an inferred original computer.
Files still held only on an unreachable computer are not enumerated by this fallback.
Recorded associations remain available without a readable transcript and survive task closure, timeline compaction, restart and JSONL record export/import.
Only erasing an unstarted task or the D-13 purge removes their rows, through `TaskService`.
New lifecycle observations retain changed supplied facts beside their conversation reference in immutable `task_session_observations` rows.
A change to the conversation, file, computer or device, provider, model or account appends an observation; an unchanged turn-end reading only refreshes the conversation association's last activity.
Restoring observations by their recorded identities preserves identical historical rows rather than deduplicating retained evidence.
They share the session writer and its transaction without adding bookkeeping to the legacy task-event stream.
They do not copy resume tokens or reconstruct older assignments from the changing conversation row.

## A task's execution record

A task's running work is its own record, one `task_execution` row per task beside the conversations in `task_sessions` (INF-1296 piece 3, migration 97).
It holds the resume binding,
the computer and account the crewmate runs on,
the committed placement,
the idle clock and recovery rung,
a manual start that did not begin (`start_notice`),
and what the current turn's report declared about whose turn follows it (`turn_json`:
`captainWait`,
`finishedAt`,
`mergeCompletion`,
`needsFirstmate`,
`checkBack`,
and `jobLeftAt`,
when a turn left a job running and said nothing of when it looks again),
with what the first mate has yet to hear of its turns (`reportCalls`,
`endedHold`;
`docs/report-sort.md`,
"Reports that woke nobody").
The resume binding is the opaque token the backend resumes from (`session_file`) and, where `task_sessions` records the conversation that token belongs to, that conversation's key (`conversation`); a token from before conversations were recorded keeps none, and nothing makes one up for it.
`TaskService.archive.sessions` marks current the conversation the binding names, or for a token with none the conversation its file is.
`TaskStore` is the one writer, beneath `TaskService`, and a record still reads every one of these facts under the field it read before (`sessionFile`, `deviceId`, `accountId`, `placement`, `idleSince`, the `recovery*` fields, `startNotice`, and the turn's declarations on `delivery`), so no reader changed.
A write of a task's whole delivery facts replaces the turn's declarations with the ones it carries, as the delivery column did before them.
The task row's older execution columns are retired; `activity`, `assignee`, `model` and `started_at` stay on the task row, because the published views and the feed read them there, as do the scheduling facts already typed on it (`priority`, `start_policy`, `gate`, `test_path`).
A record export carries the binding's `conversation` on the task's line; an export an older build wrote imports with the conversation named as the migration names it.

## The idle clock

Four columns of the execution record (migration 45 added them to the task row, and migration 97 moved them) hold the idle ladder's durable state, written only through `TaskService` like every other column: `idle_since` (`markIdle` at every idle boundary, `endIdle` when a turn the ladder did not start begins), `recovery_rung`, `recovery_count` and `recovery_at` (`recordRecovery`).
They are machinery, not a state change: no timeline event and no `updated_at`.
What reads them is `CrewWatch.reconcileIdle` and the crew line's `stalled` fact (`docs/report-sort.md`, "The idle ladder").

## Where a task runs

`device_id` on the execution record (migration 63, moved by migration 97, written only by `TaskService.placement.setDevice`) names the paired computer that runs work holding the task's conversation, and null is this Mac (`docs/helper.md`, "The home's side").
Such a row has no working copy here, so the boot keeps it active once its conversation was recorded (`sessionFile`) rather than by its `worktreeDir`, never marks its turn interrupted, and reads it as resumable whatever its activity: a turn it was running went on there.

## A folder a merge left behind

After a merge the host brings the project's folder up to date only by fast-forwarding a clean folder on the branch work goes into (`WorkspaceService.refreshManagedCheckout`); any other state is refused with a typed cause (`FolderRefreshCause`, `src/shared/folderRefresh.ts`, which owns its words), such as edits of its own, another branch, no branch, a failed fetch or commits of its own on that branch (INF-549).
A clean folder on that branch that already holds the merged version is up to date with no fetch, so a batch, which settles each of its changes in turn, fetches once: the first change's fetch brings the folder past the rest (INF-14571).
A refusal is kept on the merged task's record as a note naming the cause, the branch, the merged version and origin's version as last read (`data.folderRefresh`); on the first mate's own settle that note is the Activity line, and on the captain's click the settle's own line already carries the same sentence.
A failed fetch also keeps how it failed (`fetch`, `fetchFailure` in `src/core/workspace/fetchFailure.ts`): `timeout` when the app's time limit stopped it, `ref-update` when git exited 1, having fetched but not written a ref (a lock, or another fetch moving it), `transport` when git exited 128, having fetched nothing, or `other`, with git's own first error line once any sign-in in an address and any token are taken out (INF-14571).
The same exit code is what lets a fetch remove a left-over lock and run again (`git` in `src/core/workspace/git.ts`).
A folder git status cannot read, such as one whose config says `core.bare=true`, is refused as `unreadable`, never as having edits, and keeps git's own line the same way (`status`, `statusFailure` in the same file) (INF-14995).
The host then files one task under the project, "Bring the folder up to date", and starts it the way a when-ready task starts, with no reminder or card of its own (`InPlaceWork.fileFolderRepair`).
Its shape carries the facts as `in_place`, a host stamp: the crewmate's working directory is the folder itself, with no working copy and no branch, and the task ships nothing, so it has no delivery, rigor or autonomy, no delivery tools and no merge card, and it runs on this Mac whatever the project's Runs on says.
Its brief is filled from those facts at each start (`renderFolderRepairBrief`), how the fetch or git status failed among them: the crewmate judges whether the folder is safe to bring up to date, may set edits aside on a backup branch or a stash, and asks the captain on a card before it discards or overwrites anything, moves the folder off its default branch, pushes or opens a pull request.
A later refusal on the same project while that task is open or active updates its facts, notes it, and tells its crewmate, with how its fetch or git status failed; it files nothing new.
Once a minute the host reads each such folder without changing it (`WorkspaceService.folderCurrent`), and a task whose folder is clean, on its default branch and at or past the merged version closes as finished with a line saying so, unless its crewmate is mid-turn or one of its cards is up (`InPlaceWork.closeCurrentFolders`).
That pass goes over every live task, and it reads the project only of work in place.
A refusal for `no-origin` or `no-default-branch` read no default branch, so the minute's read takes it from the folder's own `origin/HEAD`, as the next merge's update does (INF-583).
Its brief has the crewmate add origin at the project's address when the folder has none, and name origin's default branch with `git remote set-head origin --auto`, since a pull of one branch leaves `origin/HEAD` unset.
A project with no address, kept only on this computer, has no remote to fetch from, so a merge leaves its folder as it is and files no repair, as the start check skips it (#1854, #1978).
A folder repair of such a project that read no branch, such as one a merge filed before, takes the branch work goes into from its working branch or, with none, the branch its folder has checked out, where a merged close reads the commit (`WorkspaceService.folderCheckedOut`), and closes once the folder is clean on it and at or past the merged version, or, with none known, once it is clean on it (`WorkspaceService.folderClean`), with a line naming no origin; its brief adds no remote and asks for no `origin/HEAD`.
Removing a working copy never touches a directory that is the repository itself or holds it, so a failed start of a task that works in place leaves its folder, or the folder above a missing one with everything in it, as it was (INF-585).
It deletes a directory git refused to remove only when it is in the worktrees area, so a failed start never deletes a folder outside it, whatever the record says the task started in.

A folder that is gone is `missing`, and one git cannot read is `unreadable`; neither reads as having no address (INF-572).
Work that needs the folder notices it then, never earlier: a merge's update says it is missing, and a task starting on this computer, a branch coming home from a computer that runs work (`PlacedCopies.bringBranchHome`), and a merge into the folder itself (`SettleService`) are refused with words naming the folder and its repair (`InPlaceWork.folderMissing`, `folderMissingText`).
Each files or names the same "Bring the folder up to date" task, with `in_place.noticed` saying what found it; a folder found missing again while its repair knows it tells nobody anything new.
Of the tasks that work in the folder, only that repair starts while the folder is missing: folder work and "Close the pull request" are refused at their start with the same words (INF-584).
A refused start waits on the captain like any start that failed.
A task bound for a computer that runs work still starts: the start's read of the folder's address skips a missing folder (`ProjectChanges.inspect`), and that computer clones from the project's saved address.
A missing folder's repair works in the folder that held it, or the nearest folder above that exists, recorded as `in_place.started_in` so a resume opens there again (`nearestFolderAbove`).
Each start opens a new conversation, so it reads the project's folder at the path the project names now and starts in it when it is there, dropping `started_in` (`InPlaceWork.inPlaceDir`, INF-757).
Its brief has the crewmate find out why the folder is missing, clone it again into the same path only when it was deleted, and otherwise ask the captain on a card.
For a folder that moved, that card offers its new place as the project's folder (`docs/fleet.md`, "Following a moved folder").
A repair that never read a default branch reads it from the folder's own `origin/HEAD` when the minute's read comes round, so it closes once the folder is back, clean, on that branch and level with origin's.
A project with no address has nothing to clone from and no origin to be level with: its brief has the crewmate add no remote, create no folder in the missing one's place and ask the captain on a card whatever it finds, and its repair closes once the folder is back and clean on its working branch or the branch it has checked out, with a line naming no origin (#1854, #1978).

At each app start, the computer that keeps the record reads every project with an address once, in the background (`InPlaceWork.checkFoldersAtStart`, `WorkspaceService.refreshAtStart`).
A missing folder is left for the work that next needs it; a folder on another branch or on none is left alone without a fetch; one that cannot be read, git status included, or is level with or ahead of origin's default branch, is left as it is.
A clean folder behind on its default branch is fast-forwarded, as after a merge, with one Activity line.
One behind with edits or commits of its own gets the repair, with `noticed: "app-start"`, unless the captain dropped the project's latest repair while origin's default branch stood where it stands now; once that moves on, the next start files it again.

A pull request an abandoned task could not close gets the same kind of task (INF-549's sibling).
When a discarded, cancelled or superseded task's pull request is refused its close (`TaskClosing.closeOpenPullRequest`), the host files one task under the project, "Close the pull request", with `in_place.pull` naming the pull request, its link and branch, the abandoned task, and what the host answered (`InPlaceWork.filePullRepair`); one stands per pull request.
The note on the abandoned task names it, and is an Activity line unless the captain's own click already put the outcome there.
Its brief says close the pull request or report why not (`renderPullRepairBrief`): the crewmate works in the folder without changing it, holds only the read and write tools where the project lives, and never merges, pushes or deletes a branch.
The same minute's read closes it as finished once the host reads that pull request closed or merged.

Work on a project's folder itself is the first mate's to declare, by its own judgment (INF-567, direction A).
`spawn_crewmate`'s `shape.in_folder` stamps `in_place: { folder: true }` and `deliverable: operation` (`workShape` in `workShape.ts`), and a stronger-model retry keeps it.
Such a task runs on this Mac, which keeps the folder, whatever the project's Runs on says, and works in the folder with no working copy, branch, delivery, rigor or merge card, as the folder repair does.
Its brief is the first mate's intent with no Delivery line, closed by a paragraph naming the folder and that the captain's edits there are the captain's (`renderIntentBrief`'s folder facts).
It needs a project other than the personal workspace, and refuses `runs_on_ask`, `delivery_ask` and `review_of` beside it; nothing spawns.
While the folder is missing it is refused at its start, as any task starting on this computer is, and the folder's repair is filed or named (INF-584).
After its crewmate reports a successful result, the first mate can close it `done/finished` with `settle_task` done, why `finished`, and `evidence` naming what verifies that result (INF-1279).
The existing settle owner records that evidence on the close event; it never reads the report's prose to infer success, and the host's folder-reading close never reads this task.
The close touches no project files or git state: existing edits, staged work, stashes and unpushed commits stay exactly where they were.
A pending settle refuses it; closing on its own, the first mate meets the soft holds every done close meets - an open decision, open parts, waits, and the delivery proof, which holds running jobs, queued guidance and a crewmate that has not reported - and the captain's words pass them all (below, "One close as done").
The same close accepts operations with a scratch working copy and folder tasks of any deliverable.
A missing proposal or dismissed note is not evidence, and successful folder work is not discarded.

## Relationships

A task stands to other tasks in three stores under one read and one check contract (`src/core/tasks/taskRelationships.ts`, INF-1296 piece 2), and `TaskService` is the one writer of all three.
Its parent is the `tasks.parent_id` column; its typed links (`blocks`, `related`, `discovered-from`, `replaced-by`) are rows of `task_links`, with `holdsMerge` a mark some `blocks` rows carry as history (every `blocks` row holds the merge, INF-3167); and the three references it names one of each are rows of `task_references`: its `basis`, the task it branches from (`branch-source`) and the earlier attempt it retries (`retry-of`).
`TASK_RELATIONSHIP_RULES` keeps each kind's rule distinct: how many one task names, whether it holds a start, whether a cycle is refused, where the other task must be, and whether a name that resolves to no task is kept.
Only `blocks` holds a start, so naming a basis or a branch source never adds a scheduling dependency; the ready query reads no reference.
Each family is read where it is kept: the parent and children through `TaskService.graph` (`children`, `ancestors`), the links each way through `TaskService.graph.linksFrom` and `linksTo`, and the references through `TaskService.archive.recordedReferences`, with who recorded each and when, where the store kept that.
A reference row keeps the name as given (`ref`, a key or an id), the task it resolved to when it was recorded (`target_id`, provenance only), the actor and the time; a reference migrated from an older profile has no actor or time, since none was saved.
Each reference is read by the name it gives, resolved at every read as before, so `target_id` decides nothing.
The rules a reference is checked against (`referenceRefusal`): an empty name names nothing; a basis may name no task yet, as a spawn names a plan step still being filed, while a branch source or an earlier attempt must name a task; none names the task itself; and a branch source is in the same project.
A record's work shape still reads `basis`, `branch_from` and `escalate_from`, composed from the reference rows, so every reader of the shape reads the same words; the store refuses a shape write that names a different reference, which goes through `create`, `update_task` or `import` instead.
The escalation stamp beside a retry (`escalated`) stays on the shape: it is a fact of how the retry ran, not a relationship.
Migration 95 moved each name out of the shape into its row in one transaction before any service starts, keeping the name exactly as saved and recording the task it resolved to then.
`v_task_links_v1` publishes the links, one row per link with each end's id and key, its type, actor and time, and `v_task_tags_v1` each task's tags (`docs/ui-plugins.md`, "The record, through SQL"), so a panel or an agent's `infinitary-task-axi sql` can count a project's follow-ups or waits in one query.

## Where a task's time went

A task's time (`TaskDetail.splitTime`,
`taskTimeFrom` in `src/core/tasks/taskTimeRead.ts`,
`taskTimeOf` in `src/shared/taskTime.ts`) is worked out at each read from records the app already keeps;
the read itself stores nothing and guesses nothing,
and only a close keeps its totals ("A finished task's time,
kept" below;
INF-11648's plan,
for outside request #457).
The whole runs from the task's creation to its close, or to now while it is open.
Each kind of record gives spans, and a fixed table (`RECORD_LANE`) puts each kind in exactly one lane by its kind alone, never by its words:

| Record | Read from | Lane |
| --- | --- | --- |
| A crewmate's turn | its kept sessions, from a message it was sent to its last line before the next (`CrewTurnSpans`, `src/core/tasks/crewTurnSpans.ts`, through the Crewmate tab's own capped session followers; each file's turns are kept with the inode and size they were read at, beyond that cap, so an unchanged file is not parsed again; a by-key `tasks` read has the record process read them, "What a by-key read reads ahead"); while the open task's `activity` is `running`, the running turn also runs from its start on the supervisor's turn clock to now | Working |
| Pull request checks | `ci` events, from a pending reading to the next one that is not | Checks |
| A declared heavy run | the computer's line, from its start while it runs; once it ended, the run kept on the task (`keptLoadRuns.ts`), from its admission to its end | Checks |
| A review task | a review child, from its creation to its close | Review |
| A card with choices | the card's observations, from its offer to its choice or exit | Waiting on you |
| Other work ahead | before the first `dispatched` event, each `blocks` link from its creation until it stops holding the start, and each open part under a parent whose parts do its work ("Why a task waited to start" below) | Waiting on other work |
| A start on request | before the first `dispatched` event, while the start policy is on request and nobody has asked for the start (below) | Waiting for Start |
| Waiting to start | what neither of the two above covers, from creation to the first `dispatched` event | Waiting in line |
| A step only the captain can do, held | a filed step, from its creation until its card first shows, and again when its card is taken down or new work holds it | Waiting on other work |
| A step only the captain can do, asked | the step's card, from when it shows to the step's close, put off included | Waiting on you |
| A plan's limit | a `no_headroom` turn failure until its reset or the crewmate's next turn, whichever comes first; one with no reset records nothing | Waiting in line |
| A heavy run in line | the computer's line, while it waits for room; once it ended, the run kept on the task, from joining the line to its admission, or to its end when it never started | Waiting in line |
| A merge approval | each approval note (`data.mergeAuthorization`, never a queued one) to the merge, the next approval or the kept approval's recorded end, whichever comes first | Merging |

Nothing recorded is every moment from created to closed that no other lane covers, and it overlaps no other lane; `src/shared/taskTime.bounded.test.ts` checks that rule on every arrangement of spans up to its bound.
Other lanes may overlap: a review often runs beside the checks.
Only the newest approval keeps its recorded end, so an older one ends at the merge or the next approval.
A live heavy run counts only while its task is open, and an ended one counts once the home kept it (`docs/heavy-runs.md`, "A run that ended"); a run on a computer with an older app is never kept, so its stretch reads Nothing recorded.
A run on a computer whose System resource scheduler is off starts at its first claim, so it reads Checks with no Waiting in line before it (`docs/heavy-runs.md`, "When the scheduler is off").
The Timeline tab draws it (`docs/task-card-tabs.md`, "The Timeline tab"), and the crew's `tasks` key read carries the same read as `time`; a list read and a read of the `timeline` field leave it out.
A detail read also carries `TaskDetail.time`,
the same clock with the two lanes before a start folded into Waiting in line (`unsplitTimeFrom`):
a window or phone from an older app refuses a lane it does not know,
so the split travels in a field of its own that such a view ignores (`src/shared/contract-changes/task-time-split.md`).
A view draws `splitTime`, and `time` from a home that sends no split.

### Why a task waited to start

Outside request #1840 asked for this: the clock names what held a start, from kept records alone (`src/core/tasks/startWaits.ts`).
The lanes may overlap, as a task on request behind unfinished work waits on both.

- **Waiting on other work** runs per `blocks` link from the link's creation to the first of three moments:
  the blocker's done close,
  an approval of its version where the task may start on one,
  or the link's removal.
  Dropped work goes on holding, since only a done close clears a wait.
  A task that waits for a tag waits on until a tag holds the merged work.
  A parent's open parts hold it the same way; its reviews do not.
- **Waiting for Start** runs while the start policy is on request,
  until a policy move,
  a kept go or a claim,
  whichever is first,
  or until its first part, whose parts then do its work;
  a failed start that puts the task back on request begins another stretch.
  A start that queues the task keeps a line of when it was asked for (`startAsked`), evidence that Activity leaves out, so a start after a failed one ends its wait there and not at the claim.
  The `created` event keeps the policy the task was filed with (`startPolicy`), and an older task's later lines show what it was.
  A parent whose parts do its work has no Start to wait for from its first part on, nor does a step or a question: only work a crewmate does has one.
- **Waiting in line** is what is left, a start held for a date or a spending allowance included.
- A step only the captain can do never waits for a Start or in line; its record's wait box names no Start either (`taskWaitsOf`).

Where no record says when a wait began or ended, the clock claims none:

- a task filed before the policy was kept and since set to start when ready, with no line that shows it was on request, stays Waiting in line;
- a step whose card's showing was never kept claims neither of its lanes, so its time reads Nothing recorded;
- a task handed to the first mate before the policy was kept claims no wait before its hand-off, which put it on request whatever it was;
- a start queued before the app kept a line of it (`startAsked`) is read from the row's date, which a later change replaces, so a stretch that a later move shows had ended unsaid is not claimed;
- the record keeps no time for a tag's finding, so a started task's tag wait ends at the go after the merge, or at its start, and an open or dropped one's at the done close once no tag is awaited;
- a blocker reopened after it was done reads as holding until its newest done close, and an approval taken back later reads as if it had never cleared the wait.

### What a by-key read reads ahead

An agent's by-key `tasks` read reads the slow parts in the record process before the main thread builds its row (`TaskQueryReach.ahead`, `startHomeTaskProtocol`'s `taskAhead`; INF-17246).
The crewmate's turns come from its session files a step of 16 MB at a time (`SessionTurnsReader`,
`src/core/storage/sessionTurns.ts`);
each file keeps its place there,
so a session that grew costs only its new lines,
and a session of any length holds neither the main thread nor the reader's other callers for long.
The task's own rows and those of the tasks beside it are read there too (`warmTaskRows`,
`src/core/recordReads/warmTask.ts`) and answer nothing:
the main thread reads its rows again itself,
and finds them in memory rather than waiting for the disk.
A host with no record process,
or one whose process failed,
reads the turns on its main thread instead,
4 MB at a time with other work between the steps,
and a failed read of the rows costs only that wait.
The row reads the task's history once for all its fields.
A read of the `timeline` field reads the crewmate's actions from the same sessions on the main thread first,
a slice per turn (`TaskTimeline.ahead`),
then its entries ("The unified timeline").
A record a window or a phone opens,
and the totals kept at a close,
still read the sessions on the main thread,
a slice per turn (`CrewTurnSpans.readAhead`),
and find a file kept when either way read it as it stands.

### A finished task's time, kept

When a task closes,
the task service keeps that read's totals in the same commit as the close:
one `task_time_totals` row per lane,
each with the lane's total in milliseconds and the whole's start and end,
the two lanes before a start among them (`TaskWriter.keepClosedTimes`,
`TaskTimeStore`;
INF-11648's plan,
part time-across-tasks).
The read is the one the Timeline tab draws (`TaskService.keepTimeAtClose`, set by `startHomeTaskProtocol`), so what is kept is what the tab showed at the close.
It takes only the timeline's events of the kinds the table above reads (`TIME_EVENT_KINDS`), so a task's reports and steers are not decoded for it.
A crewmate's sessions are the long part of the read,
up to tens of megabytes,
so a close first takes them in 512 KiB at a time off its commit (`TaskService.readAheadOfClose`,
`SessionFollower.readAhead`),
and the read inside the commit parses only the lines written since.
The whole read then runs once before the commit, on a turn of its own (`close-ahead`), so the commit's own read finds the task's events and cards already in the database's cache.
That wait comes once the close holds the task's stay ([A stay's holder](helper/stay-holder.md)) and before it changes anything else;
a close that must record before anything yields has it before its own last checks (`TaskClosing.readAhead`),
and one that fails leaves the whole read to the commit.
A close of the record alone (`TaskService.close` outside `TaskClosing`) reads whole in its commit.
A task that closes again after it opened again keeps only its newest close's totals; later writes on a closed task keep nothing more, and a read that fails keeps nothing for that close and never stops it.
A task closed before the clock told those two lanes apart keeps the seven it had, its whole wait under Waiting in line.
A task closed before the table existed keeps no row, and nothing is filled in for it: its time is still read one task at a time from its records.
The rows go with the task when the record is purged.
`v_task_time_v1` publishes them, one row per task and lane, with `minutes` and `whole_minutes` (`docs/ui-plugins.md`, "The record, through SQL"), so one query on a crewmate's card or a personal panel can sum a week of tasks by lane; lanes may overlap, so a task's lanes can add up past its whole.
`src/core/tasks/taskTimeKept.test.ts` holds the kept totals to the read at each close, and `tests/e2e/task-time-totals.spec.ts` closes a task from its record in the window and charts the week on a crewmate's card from the view.

## Derived, never stored: the basis and the review join

The record keeps no stamp of a fact the graph already holds (migration 46 removed the two it had).
A task's `basis` is recorded as the first mate named it (a key or an id, "Relationships"); whether it holds - the named task is done or has reported - is derived at every read (`TaskService.graph.basisHolds`, `basisOf`), so a step planned behind a still-running task reads grounded the moment that task answers, with no write.
The store strips `basis_verified` from any shape it is handed; the router still receives it, derived, beside the shape.
The basis reads the same everywhere it is shown: `tasks.detail` carries `basis: { ref, verified }`, `v_tasks_v1` a `basis` column, and the export the name in the task's shape beside its reference rows.
A review's builder is its parent (the one stored join), and which review a builder's verdict came from is read off that edge (`TaskService.graph.verdictReviewOf`: the newest review child opened at or before `reviewedAt`), never cached in the builder's delivery facts; the verdict's timeline event still names the review in its data, which is what the replay scorer reads.

## Live task policies

The captain changes a named open task's Delivery, Merging and Care by talking to the first mate, not through new record controls; the one exception is a merge card's Review carefully, which raises Care to Careful (`docs/delivery-rigor.md`, "Raising care from a merge card").
`update_task` takes `delivery: direct-pr|local-only|project`, `autonomy: on|off|project`, and `rigor: quick|standard|reviewed|project`.
Omission preserves a policy; `project` resets it to the current project setting, including a project's permission to merge on its own.
`autonomy: on` with `direction` and `direction_item` before the task starts records the heard direction and item that set it (`autonomyDirection`), kept until a later Merging edit replaces it (`docs/delivery-rigor.md`, "Merging set at start from a direction").
An explicit request is consent; ambiguity about the task, policy or consent gets one specific question rather than a routine confirmation.
`TaskService.updateFields` commits the live policy revision, cancellation of old pending approval, and its actor-attributed Activity/feed event together; a rejected mixed edit rolls back its other fields too.
`WorkShape.policies` holds edits separately from original asks, dispatch stamps, published delivery facts, pull request identity and evidence.
The asks made at filing (`delivery_ask`, `autonomy_ask`, `rigor_ask`) and the live edits are the task's policy record, one `task_policies` row per task (INF-1296 piece 3, migration 98), and a record's work shape still reads each under the shape field it was saved in.
A shape write replaces them with the ones it carries, as the shape column did before them, and a value of another type than its field declares stays in the shape column, where every reader met it before.
The closed snapshot (`delivery.closedPolicies`) is history, not an input, and stays on the delivery facts.
The shared `effectiveTaskPolicies` reader supplies the record, task query, crew context, briefs, review gates and final merge guards; the task detail's legacy `rigor` remains dispatch history, and its optional `policies` holds the current values and sources.
The Info tab's More row shows three read-only rows and `This task` or `Project setting` beside each, followed by the helper inviting a request to the first mate.
For Automatic work or once a computer that runs work is on the list, a fourth read-only row, Runs on, says where the task runs and whether that came from `This task`, its `Parent task` or the `Project setting` (`TaskDetail.runsOn`; `docs/helper.md`, "A task's own Runs on"); `update_task` `runs_on` changes it before the task starts.
A local merge keeps Careful as asked; a closed snapshot whose shipped care differs from the care asked for explains it in More.
Queued, interrupted and waiting work stays in place; the existing durable inbox carries policy notices to active and later resumed crews without starting a crew solely for that notice.
A restart recovers a notice from the committed event if the app quit before enqueueing it (`CrewSupervisor.recoverPolicyNotices`).
The edit's once-name, `task-policies:<revision>`, is saved after its notice and everything else the edit does, such as ending kept merge approvals, so a quit partway has the next start do all of it again.
A start sends nothing for an edit whose name is saved and reads none of its task's history; for any other it reads the task's newest policy edit alone.
Newly closed work snapshots its effective policies beside the closed outcome (`delivery.closedPolicies`), without creating or rewriting a routing shape; policy edits refuse closed tasks, reviews, answers and the personal workspace.
The merge and care semantics, including the final asynchronous boundary, are in `docs/delivery-rigor.md`, “Changing policy on open work”.

## A task's change evidence and permissions

A task's delivery facts are two records of their own beside the task row (INF-1296 piece 4, migration 99), so what a change showed and what the captain allowed are never one blob.
Its change evidence is one `task_delivery_evidence` row: how it delivers (`mode`), the version its readings were taken at (`head_sha`), and in `evidence_json` the change's identity, checks and their watches, reviews, repair and round ledgers, version readings, live validation without its permissions, the published story and its risk.
Its permissions and effects are one `task_permissions` row with a column each: the captain's merge approval with its lineage and any attempt in flight, an unversioned merge click an older build kept, the merge cards a click approves, other reviewed pull requests and the selected one, write asks, the required action offer and the captain's action, the override, a refused merge card, the live validation's permissions with their effect states, and a settle that has not run.
The row carries `format` 1, and a later format names its own number.
The delivery column keeps only history: the closed policy snapshot and an older release's copy of the latest result.
`TaskStore` is the one writer, beneath `TaskService`, and a record still reads every one of these facts under the field it read before (`delivery`, and the settle under `pendingSettle`), so no reader changed; `splitDelivery` in `src/core/storage/taskDeliveryFields.ts` names which field goes where, and a field it does not name is evidence.
A read record composes its `delivery` from the rows that read took the first time something reads the field, so a list whose reader never reads it decodes none of its change evidence; a spread, copy or clone reads it as any field, and a write to the field replaces it.
A write of a task's whole delivery facts replaces its evidence and its delivery permissions with the ones it carries, as the column did before them, and a settle that has not run is its own field.
It writes again only what moves (INF-2220): the evidence row when any of its columns would change, each permission column whose value would change, the history row and the turn's declarations when theirs would.
A write that would move none of them, carrying no timeline line, is an exact no-op: the task keeps its updated time and the board does not move.
A row left with nothing in it is removed, so a task with no delivery facts has no records.
`v_tasks_v1` and `v_feed_v1` read the delivery mode from the evidence row.
A record export carries the delivery facts it carried before, which hold no permission, so an import grants nothing.
Restart recovery reads the same facts it read before: a kept approval's attempt token is read back from where the project lives before anything is sent (`docs/delivery-rigor.md`), and a settle that has not run resumes once.
The offline tools under `scripts/` read a saved database's delivery facts through `savedDeliveryReader`.

## A task's change

The change a task carries is a record of its own (INF-1868 piece 1; `src/core/storage/changeStore.ts`, its shape in `src/shared/change.ts`): one `changes` row and one `change_versions` row per observed version.
A task carries one change on its own branch and one for every other pull request it names on another branch, whoever opened it (INF-2490): each is projected from the facts that name its number (`projectOtherChange`).
The task record's read lists every pull request on the task in number order (`pullRequests`, `taskPullRequestsOf`, INF-2490 round two), from every change the record keeps rather than the capped review list: its number, its page where the slot keeps it, the checks last read for it (a reading stamped with another pull request's number, or a merged reading of a pull request that has not merged, is not its), whether it merged, and whether its merge closes the task - true only for the change the open finishing card was shown for - while `prNumber`, `prUrl` and `changeLabel` keep naming the current one.
Each change keeps its own saved story: `delivery.presentation`, the one field older readers read, holds the current change's, and `delivery.presentations` every other change's, each naming its branch.
Two pull requests open from one branch onto different bases each keep one, told apart by the pull request's number, and before the host gave it one by the base its opening names (`storyKeptFor`, `src/core/storage/changeProjection.ts`).
A change's merged receipt comes from its own merge; the task's close reaches only the current change's receipt.
A merge that keeps the task open stays on the record once its branch names its next pull request (INF-15132): the merged pull request keeps its handle and receipt as a change of its own on that branch, so it stays on the Info tab and its commit still counts as the captain's for project files (`docs/project-files.md`), while the own change, with every version the branch pushed, follows the next pull request, which reads open until it merges itself; an approval is consent only for the pull request it names.
The own change leads every other change on its branch, which readers that take the first one as the task's rely on.
The task row, the board tile, the crew summary and the iPhone show the current pull request only; the record's Info tab lists them all on a task with more than one.
A Tasks row carries only the change's summary those views draw - its mode, pull request, label, head, checks and their times, and the review's verdict, version, risk and source (`BOARD_DELIVERY_FIELDS`, `boardDeliveryOf`), with no check readings once the work is done or dropped (`LIVE_ONLY_DELIVERY_FIELDS`) - and a null goal (`board-rows-slim`); `tasks.detail` carries both whole (`deliveryViewOf`), and a search of board rows by goal asks `inf:tasks:search` with `{ board: true }`, which matches the goals the core keeps beside the rows.
The change says where it is - the project, the branch it merges into as the host last named it (`TaskDelivery.prBase`, written when the change opens and refreshed by each reading, else its owned review's or approval's), and its head branch - its handle where the project's host keeps one (a pull request or a merge request with its number, page and label; a plain Git host keeps none), who raised it, and its receipt once merged, discarded or closed.
For remote delivery, a version is a head pushed (the captain's plan), so the record makes one of each head the project's host saw: a check read, an owned merge review, a published story, a merge click and the repairs it was carried to, a merge card, and an override given for one version.
A saved story's completion binding also supplies its confirmed plain-branch head or committed local head, without inventing a hosted request or upload.
Each version, in the order the host saw them, holds the facts the host held at it: the checks it read with their states, times and lines, the newest run on the branch work goes into of each check that reading found red where the host read it (`ChangeChecks.main`, INF-1915 fix 1; evidence about the failure's cause for the crew and the card, never a merge input), the review verdict declared with its risk, its typed findings and its reading, the story revisions prepared and the one published, and the consent given.
A version a declared repair carried the approval to before the host read it follows the version the repair started from, in the lineage's own order, whatever the host read in between.
A review, a lines reading of the working copy or an unbound prepared story makes no version; they attach once its head is observed.
A reading of another branch's pull request (`docs/forge.md`, "A requested merge") writes its number, page, label and base and the head it read with its checks into the same slot, and an approval of it is consent to merge that pull request, not the task's own change.
Each of those facts names the pull request it belongs to, and the record binds it by that number within the verified forge repository, never by its head: the number group carries it, every check reading is stamped with the number of the pull request it was read of (`CheckSnapshot.prNumber`, INF-1873) and the head, state and times read with it go with that stamp, a head written with no reading goes with the number group it stands beside, an approval names the review it approved, and an override given for one version names the pull request that version belonged to (`HoldOverride.prNumber`).
A fact that names another branch's pull request is that pull request's change's, whatever the current selection, and the record reads the task's own number from the reviews on its own branch and the merge cards that name no other branch's pull request, so the other pull request's facts, consent and receipt stay off the task's own change and land on its own.
A review saved before INF-2490 also names whose it was (`owned` or `referenced`); its branch says the same, and the record reads the branch.
Two pull requests can share a commit, and their readings never share a stamp, so a reading of the own pull request at a commit another branch's review also names is the own change's version, and a reading of the other one there is that change's.
A reading or a version override an older release saved before its writer stamped it is the own change's only in a slot that records no other branch's pull request; in one that does, the host cannot tell whose it was, so it is nobody's and the record leaves it out (`docs/saved-data-compatibility.md`, "The change record").
A checks exception for a pushed branch with no pull request number records the project, origin, branch, head and failed names together (`HoldOverride.branchChecks`), with no separate head an older host could pass on its own.
Its change history attributes the click to the branch version, not to the task.
Consent at a version is the captain's click on a card, an approval carried to a repaired version by a declared repair, or an override given for that version alone; an override given for the whole task sits on the change.
Every value is a fact the host held or was told; none is a judgment, and a fact the record does not name is left out, never made up.
In this piece the record is a projection: `TaskStore` writes it from the task's record on every write that can move it (its delivery facts, status, close, branch, project or shape), the delivery facts keep their writers, and every reader reads them where they were.
A task carries a change when it is work on a project the app manages, on a branch of its own, not building in place and not raised by the host on another task's change, while it is open.
An answer, a review the host raised, work in the personal workspace, a task not yet started and a task closed before the record existed carry none.
A version once recorded stays, dated when the host first saw it, and what the slot says at it is read on every later write, whether or not a pushed-head fact still names it.
A reading of its checks - state, snapshot and times - replaces the last whole, so a time a rerun no longer names goes with it, while its lines are kept until read again; a review replaces the last whole; and the consent's click, carried approval and override each follow their own newest fact.
A component the slot no longer names at it - the checks of a head a newer push replaced, the publication the next story moved past, the click a later approval superseded - is kept, and the story's revisions accumulate; a handle, base or override the task no longer names is kept the same way, so the record accumulates what the delivery facts forget.
A task's hard delete takes its change with it, and a project removed keeps what its changes recorded.
The tools name the change (INF-1868 piece 2, INF-1873): `open_change` takes a `repository`, the task's own project or another project the app manages (INF-2510), and a `base`, the branch the change targets when not the default one, such as another change's branch for a stacked change; `check_change` takes the change's id and refuses another's, and its facts name the change and its base.
The one card and note, and a review, belong to the change by its id; the delivery fields stay its writers' and its readers' slot, and the change record stays their projection, so the record keeps no second source (INF-1868 piece 5; `primitives/changes.md`).

## Specification delivery and history

`update_task` applies combined edits before `start_now`; a typed graph refusal prevents that start.
The first mate's `start_now` also waits while its own open decision still asks the captain about the task, and so do its `start_policy` when-ready on queued work, its `link_tasks remove` of the last wait of when-ready work, and any other `update_task` edit that leaves when-ready work waiting on nothing, such as `needs_merge` or `start_at_approval` letting an approved base answer its last wait, each of which would let the ready sweep start it (INF-6091; the soft hold `card-question`, `docs/delivery-rigor.md` "The holds"; `src/core/orchestrator/cardHeldStart.ts`).
The decision is one kept on the task, or one filed as its own record that names the task in `related`.
The captain's click takes the card off the stack at once, but the choice reaches the first mate on its next turn, so the hold stays while that choice waits unread on the first mate's lane.
It holds only a start not yet made - queued work, or started work in the backlog - and only on a turn that carries no words the captain typed - a message or a steer, never only a click on another card; the first mate's read of the captain's choice on that card, their typed words, their Start on the task, or the first mate's withdrawal of the card lifts it, the refusal names the card, and the first mate then starts the task again.
A decision kept on another task, which names this one only for context, holds nothing.
Work already set to start when ready before the card went up is held too when its wait ends, since its first start waits for the first mate's go (`docs/task-graph.md`, "A queued task's go"): the ready sweep asks the first mate nothing and the task stays queued until the choice is read or the card withdrawn, and a turn that ends while the card still asks leaves it queued rather than starting it as it is (INF-9572's review).
Goal edits atomically update `tasks.goal`, the structured intent and the host-rendered goal in the stored template.
The captain's verbatim words, constraints, delivery and escalation context are not rewritten.
Queued intent tasks render from saved intent at dispatch (escalations retain their host-authored context).

A by-key `tasks` read carries the latest `outcome`, `card` and its words `card_words`, complete chronological `reports` with event ids, saved timeline `decisions`, the explicit `basis`, and the most recent pinned `brief`.
Each of `decisions` names who ended its card (`by`): the captain for their choice, its author for a withdrawal, which holds no action the captain chose (INF-2828, `docs/card-authoring.md` "A decision its author withdrew").
It names `computer`, the computer the task's crewmate ran on, and `evidence_folder`, its evidence folder there, so a crewmate reports a file on another computer as a gap instead of searching for it (INF-1217, `docs/macos-privacy.md`).
A crewmate's `tasks` also takes `projects`: true answers every project's key, name and folder instead of tasks; the first mate's has no such parameter, which keeps it out of the first mate's fixed context.
It also carries `built_on_by`: every task whose basis names this one, by key or id, open, done or dropped alike, each with its status, closing reason, short outcome and change (`TaskService.graph.builtOn`, INF-976); the host's delivery machinery, such as a review, is not among them.
Lists carry no bodies.
A short closure report still replaces the latest outcome but cannot hide earlier full specifications.
Reports, closing choices and exact first-turn briefs are exempt from timeline compaction alongside existing provenance; no historical approval is inferred and no historical builder is restarted.
So is any event whose data marks it `journal: true`, a record a replay reads back, such as a program's ask answers and its start (`docs/programs.md`).

At dispatch the named verified basis carries its latest report once, as the answer, and every report before it as history, the full card and its full thread, plus the existing saved choice/answer reader.
No card or thread tail is cut from the implementation handoff.
An existing `discovered-from` edge also delivers its origin's recorded findings, explicitly labelled provenance, not accepted scope or a basis routing discount.
That context includes reports, cards and their media, never the origin's working branch or saved code; a finding moved to another project starts from that project's own code.
A verified basis or replacement in the same repository still carries recoverable code; an explicit `branch_from` still selects the starting commit.
That code, while the source's working copy is present, is the commit it has checked out (`otherCheckedOutBranch`): when its crewmate committed on another branch than the task's own, the brief names that branch, or brings it home from another computer to the source's own ref for it, never the task's branch it left behind; a detached checkout, or a computer that cannot say, hands on the task's own branch, as a story does.
A basis or replacement in another repository starts the task from its own repository's code, on a work computer and at home alike: it carries the reports, card and thread, never the source's branch, saved code or a starting point, and it never brings a live branch home from another computer.
Its section adds one line naming where that code lives instead (`codeElsewhereLine`): the repository, and its pull request or pushed branch where the record named one, that it merged there, or that it was never pushed.
A follow-up so handed its origin, as an origin section or as its basis, loses the line its filing wrote telling it to read the origin through `tasks` (`withoutOriginReadLine`), so the origin reaches it once; an answer follow-up gets no section and keeps the line.
No natural language scan attaches a basis, no self-basis is invented, and same-session prototypes and narrow direct builds remain valid without external sources.

The brief a first turn serves is appended as a non-feed `briefed` event just before serving it; Activity leaves this host receipt out as evidence ("What Activity holds").
The project's standing directions are not part of it: the first served turn of a conversation adds the current ones, and a later turn adds them again after they change (`docs/knowledge.md`, "Knowledge as needed").
Each report the brief copies off a task's timeline is stored in the receipt as a reference to its event wherever the reference is smaller than the copy (`src/core/tasks/briefReceipt.ts`): a short stand-in naming the event in the text, and its offset, task, event id and the text's hash in `data.reports`.
Report events are never compacted, so `TaskService.servedBrief` reads the receipt back as served, for the `tasks` query's `brief` and the record's timeline.
It reads each named event alone, by its id, since the record's window reads the brief back on every read; only when an export has reloaded the report under a new event id does it search that task's reports for the one whose text hashes the same.
The card is already a file the brief names, so the receipt holds its path; a card that could not be saved rides in the brief, and the receipt, whole.
`TaskDetail.cards` lists every card the task showed, open and past, newest first, for the record's Cards tab (`docs/card-evidence.md` "The past card").
Each row also carries what its card's latest version holds, read from what the card already keeps: its files, a merge card's from its saved story, its pictures with any demo recording's caption, and its sound clips (`cardHolds`, `src/core/storage/cardHolds.ts`), for the Files tab (`docs/task-card-tabs.md`, "The Files tab").
Successor lookups can recover that pinned content even after source or builder reports change.
This proves host delivery, not model compliance or how an agent reads an approval; that judgment is `HANDOFF`'s (`docs/card-authoring.md`, "The handoff").

## A typed result and where a working copy starts

A task's shape can carry `result_schema`, a JSON Schema with an object at its root, which the first mate declares on `spawn_crewmate`, `create_task` or `update_task` (INF-799 piece 1).
The host refuses a schema without an object at its root, or one the validator cannot read, as tool text, and files nothing (`resultSchemaRefusal`, `src/core/tasks/taskResult.ts`).
The brief prints it in a "Result shape" section with one sentence saying the report's `result` must fit it (`renderResultShapeSection`).
The crewmate's `report` takes `result`, a JSON object, checked with the JSON Schema validator the app ships (typebox's `Schema`).
A result that does not fit, or a missing one where a schema stands, is refused as tool text naming the first failing field, such as `result.files[0] must be string`, so the crewmate reports again; a report that declares `waiting_on_captain` or `needs_firstmate` is taken without one.
A task with no schema keeps whatever object its report carried.
A checked result is stored on the report's event (`data.result`) and nowhere else: the report event is the one record of a report and the result it carried.
`reportEntryOf` (`src/core/tasks/reportEntry.ts`) reads a report event as a typed, versioned entry - its words, summary, result and what it declared - and leaves out, never guesses, a field an older writer stored in another shape.
A report's `needs_firstmate`, `waiting_on_captain` reason and `check_back` `waiting_for` reach the first mate and the task's wait up to 4,000 characters (`DELIVERED_ASK_LIMIT`).
A longer one is delivered as its first 4,000 characters followed by a mark naming how many it shows, its whole length and the read that returns the rest; the crewmate's receipt says the same, and the report's event keeps the whole words in `data.whole`.
The by-key `tasks` read lists each report with what it asked (`needs_firstmate`, `waiting_on_captain`, `check_back`), whole, so the first mate and every crewmate read the rest with `tasks` key and field `reports`.
The task's latest result is the newest report entry that carried one (`TaskService.latestResult`), and it stands until a later report carries another.
A release before INF-1296 also copied the latest result onto the task's delivery facts (`delivery.result`); that copy stays saved as it was and is still read with the precedence it had, so it stands unless a report written after it carried a newer result.
The by-key `tasks` read, the program runner and a brief's basis all read the latest result through `latestResult`.
The report wake carries it as a typed fact after "Its result, as declared:", a by-key `tasks` read carries `result` and `result_schema`, and a brief whose basis carries one prints it after that task's report under the same words.
A crewmate's report text that ends a turn without the tool carries no result.
A task running on another computer carries its result home on the report order; every computer taking work on the current contract major supports it.

`branch_from` names, by key, the task whose last commit a task's working copy starts at: that task's branch head while its working copy is present on this Mac, else the kept ref its work was saved on.
A close saves the work,
deletes the branch and only then records the copy as removed,
so a start that finds the branch gone waits for that close to finish and reads the record again (`sourceCommitHere`,
`src/core/orchestrator/sourceCommit.ts`).
The host checks it when it is named and again when the task starts, and refuses as tool text an unknown task, the task itself, a task in another project, a working copy on another computer that is still open or running, or a task with neither a branch nor saved work (`handOffShape` in `workShape.ts`).
A step filed behind work with no working copy yet, open or just claimed for its start while its copy is made, may name it; work running with no working copy, such as a personal-workspace task, is refused; a start that then finds nothing to branch from fails in those words.
A task whose crewmate has closed while its working copy is still on the computer that ran it, with nothing of it saved here yet, may be named too (`sourceComingHome`): its record closes before that computer saves its work home (`PlacedCopies.retire`), so a program's next part, or a shipping task the first mate names after a program's branch, can be filed in that gap.
A start from such a source puts the task back in line with a saved wait, never a failure (`heldForSourceHome`): its tile and its Activity line say it waits for that task's work to come back from that computer, in the reader's language (`placeSourceHomeWait`).
While that computer is out of reach nothing is saved, so it keeps waiting.
Once the work is saved here, `retire` runs the ready sweep, which starts the task at the saved commit.
On this Mac the working copy is created at that commit at dispatch (`WorkspaceService.baseAt`) instead of the dispatch base, and the brief says so in one line (`renderBranchFromLine`).
To another computer that work crosses at the commit the read found,
not by its branch's name,
since the close can delete the branch while that computer is asked what it holds (`PlacedCopies.sourceRef`).
On a computer that runs work the working copy is created at the default branch instead: the source's work kept on this Mac crosses into its repository there as a replacement's saved work does, and the brief tells the crewmate to reset its branch to that commit before anything else, only while its working copy has no edits and no commit of its own, and to stop and report rather than reset otherwise (`renderBranchFromCarriedLine`; `docs/helper.md`, "Starting from a source task").
A task that starts on an approved version (`built_on`) or a review's version starts there, as on this Mac: its source is not checked at the start, and its brief says nothing of the source.
Both fields change only on open work that has not started, like `basis`, and both are the first mate's own, so no host stamp writes them (`CAPTAIN_OWNED_SHAPE_FIELDS`); `branch_from` is recorded as a `branch-source` reference ("Relationships").
`update_task` clears either one with an empty value, `{}` or an empty string.
The tools serve both parameters bare, with no description, and the served sequences guide's preamble says their rule once, to keep the first mate's fixed context inside its boundary (`tests/firstmate-fixed-context.test.ts`).

`merge_from` names, by key in the order given, two or more tasks whose work a new task combines, as a program part whose `from` lists two or more labels does (`docs/programs.md`, "Parts that combine"); `spawn_crewmate`, `create_task` and `update_task` take it as a bare list beside `branch_from`, and the sequences guide's preamble says its rule in the same sentence.
The host refuses as tool text a list of one, an unknown or repeated task, the task itself, a task in another project, and `merge_from` beside `branch_from` in one call or on one record (`handOffShape`, `mergeFromShape`), and keeps the list in the shape with no reference row and no migration.
Each listed task still open or running becomes a `blocks` wait of the new task when it is filed or `update_task` sets the list (`mergeFromWaits`); a closed one needs none.
A task that combines others never starts at a listed task's merge approval, even on batched pull requests (`docs/task-graph.md`, "A part that starts at approval"): its start reads only closed work.
It starts at the branch work goes into, waits for each listed task's work to come home, has each carried to a computer that runs work once per task, and its brief names each saved commit to bring in as one commit of its own and each task left out, in the words "task" where a program part reads "part" (`renderMergeFromLine`).
Closing a listed task saves its work that has not landed, and a change squash-merged into the branch work goes into reads as not landed, so the brief names a merged task's saved commit too; its line to skip a task whose changes are already on the branch covers it.
`update_task` changes the list only on open work that has not started, and an empty list clears it without removing a wait, which `link_tasks` removes.

## The unified timeline

`TaskTimeline` (`src/core/tasks/taskTimeline.ts`) reads every durable entry of one task in one versioned shape (`TimelineEntry`, `src/shared/timeline.ts`): the task's events and the events that concern it, its cards' evidence and thread lines, and its crewmate's actions from the kept sessions (INF-1296 piece 1).
Each owner keeps its records; the reader writes nothing, and an entry grants nothing.
An entry carries its time as recorded (null when the source holds none), who did it, a one-line summary, its content kind with that kind's version, and an exact reference to its source: a task event by id, a card observation by id with the offer, interaction and thread message it names, a thread line by message id, or a session action by file name and place.
Every task event kind and card observation kind maps to exactly one content kind (`EVENT_CONTENT`, `OBSERVATION_CONTENT`), and a new kind fails the build until it has one.
Two records are read as one entry only where an owner named them the same occurrence: a card's thread reference folds into its thread line, and a card choice event that names its card evidence (`card_resolved`'s `data.observation`, written since INF-1296) folds into that evidence as an alias.
Nothing is folded on matching words or nearby times, so an older choice that names no evidence stays visible from both owners.
Links are the owners' own: a choice, close or thread line replies to its offer, an offer revises the one it replaced, an effect's receipt names the interaction that caused it, and an event about another task names that task and how it stands.
Task events retain a task-scoped stable source identity through export/import, independently of remapped numeric storage ids.
The order is stable: undated entries first, then by time, then by source (task events, card evidence, thread lines, actions), then by each source's own order.
`read` pages that order behind a cursor holding the cut it was taken at, and an incomplete agent timeline field read retains its first cut until its final transport page, so later entries cannot shift or repeat a page; `expand` opens one entry's exact source record, or says it is gone or not this task's.
A record read reads the task's card evidence once and gives the same rows to its timeline, its time and its Cards row (`docs/card-evidence.md`, "Reading it back").
Activity reads `TaskDetail.timeline`; an agent explicitly requesting `field: "timeline"` receives the same normalized headers with their exact typed source records.
That read runs over the main thread's turns as a record a window opens does (`timelineRead`,
`src/core/tasks/taskQuery.ts`),
since a task weeks old has thousands of entries:
its answer is the timeline as it stood at one moment,
read again when an event or a card observation arrives between its parts (`TaskTimeline.moment`,
`atOneMoment`,
`src/core/tasks/timelineRead.bounded.test.ts`).
A session action that arrives once the session was read waits for the next read.
Its row leaves out the card's words and the task's time,
which that field's reader is not served and which took up to 55 ms of one turn.
Ordinary by-key reads do not load or include timeline bodies.
The query tool retains its most recent incomplete timeline read by offset under the task's canonical id, so its key and id share a captured cut.
Completing that read releases it; starting another timeline read replaces it, and a superseded continuation explicitly asks to restart from the first offset rather than combining cuts.
The earlier `events`, `activityLog`, reports, decisions and sessions fields remain compatible focused projections.
Activity keeps the existing condensed event rows, interleaves card evidence, thread lines, brief receipts and retained conversation actions, and exposes folded sources through native keyboard disclosures.
The displayed author distinguishes the captain, agents, the app and a card script; an unknown time says Undated.
A historical offer opens its retained words, never the latest card body, and historical actions have no live controls.
A card that left the stage reads how it ended, as its past card's line says it, then its author's note; the reading carries that ending's fact beside its English (`textSaid`), which the window words in its own language while agents read the typed exit (docs/i18n.md, "Saved facts").
An entry's summary and who recorded it read in the window's language, such as a card's offer, its waiting and how it closed, while agents read the same entry in English; the reading carries the summary's fact beside the English (`summarySaid`, docs/i18n.md, "Saved facts").
So do the lines Activity words itself from an event's typed facts, such as the task's creation, its start, a move to another model, a reply, a pull request opened or merged, the checks, a reading's counts included, and another task's event that concerns this one, and the lines a writer saved as a fact, such as a status, a close, a link, an interrupt, a failure, a host note, a move, an escalation or a compaction; the lines a writer still saves in English alone, such as a few host notes, and the lines a task saved before its writer saved a fact read in English in every language.
An offer's choices close its opened words, each label as the card saved it, the default marked recommended; the window words the mark, the app's own Decline and a label the app wrote (`choicesSaid`), and keeps a label its author wrote as written.
Revised briefs, conversation observations and script choices lead with plain text; where the source carries raw data, `TimelineReading.details` keeps it in a further keyboard-reachable disclosure.
A closing question answer or operation result takes precedence over its status source's shorter text when no report already carries that outcome.
An unavailable source is explicit; opening history grants nothing, changes no permission and repeats no effect.

## Saved work named again

A closed task's unmerged work is one commit that only its saved ref names, so a project folder without that ref starts no task from the work, and git's own cleanup may later delete it.
A move of the first mate that carried only branches and tags left a project's folder that way, with every commit and none of the saved refs.
At each launch the home makes again every saved ref the record names and the project's folder lacks (`nameSavedWorkAgain` in `src/core/workspace/savedWorkRefs.ts`).
The record names a save in the note the task's close wrote (`saved.ref` and `saved.sha`) and, for a copy left on a computer out of reach, in `away_copies[].kept`; of several saves on one ref, the newest is the one made again.
A ref is made only when the folder has no ref of that name and git there holds the commit with every file and all the history under it, since a ref to a partly deleted commit fails git's cleanup and the bundle a move makes.
Git itself refuses to make a ref whose name is taken, so a ref that is there is never moved, even one another program made while the repair ran.
A name that holds a link to a missing branch counts as taken too, though git lists no ref there and an older one would replace it.
A saved ref a person deletes comes back at the next launch while git still holds its commit.
A save whose commit is gone, a project no longer here and a folder git cannot read are passed over, and each launch looks at them again.
Git's cleanup deletes a commit no ref has named for two weeks, and a ref made midway through one may be left naming nothing, which fails every later cleanup there.
So from before a launch's services start until the saves are named again, no git command the app runs starts one, neither the app's own after a fetch nor git's after a commit or a merge (`holdCleanups` in `src/core/workspace/git.ts`).
The repair passes over a project where a cleanup that anything else started is under way.
A version before the kept lines of `docs/task-retention.md` ("What is bounded") could fold a long task's save note away, though its ref stayed.
So each launch also looks for the ref of every closed task whose history was folded and names no save (`lostSaves`, `findLostSaves`).
It puts the note back, dated at the close, when the commit there was made at or after that close; an older commit is from before the task was opened again, so it stays unnamed.
The repair runs in the background once the query indexes are built, reads the record in the record's read process (`savedWorkPage`), and does not run while a move of the first mate waits.
`savedWorkRefs.bounded.test.ts` runs every state of a save, every pair of the main ones and every step of a cleanup under way, on real git, and `core.savedWork.test.ts` launches the core over projects moved without their saved refs, one of them due for a cleanup.

## Starting dropped work again

The dropped work record offers Start again in its action bar's next slot, with no confirmation and the shared keyboard focus ring.
Done records have no bar, including work carried on by another task ("Work carried on by another task"); dropped work with parts, a `replaced-by` successor or a stronger-model retry has no Start again.
An accepted click removes that record from the stack, not from history; a refusal is inline and writes nothing.
The old task stays dropped.

`TaskService.starts.startAgain` creates a fresh record and the old-to-new `replaced-by` link in one transaction, and the link moves the old task's live waits to the new task (`docs/task-graph.md`, "A wait follows moved work").
It copies title, goal, intent (including the captain's words and constraints), project, repository, priority and a parent that is still open or active.
A title it copies from an unsafe data reader's follow-up is still the reader's words, so an agent reads it marked as the dropped task's, in the fresh task's title and in its "replaces" line (`TaskGraph.titleOrigins`, `docs/agents-reach.md`, "An unsafe data reader").
The supervisor carries the basis, captain-named model and task-level delivery, autonomy and care declarations, but no session, chosen model/account, delivery outcome or escalation stamp.
It dispatches through the ordinary Start path with fresh routing, not a tier increase, after pending retirement has finished.
The replacement's brief reads its predecessors beside discovered-from origins, carrying their keys, full reports and saved work even when they never reported.
The crewmate starts a fresh conversation, but a replacement for a change with saved work starts at the saved commit in the same repository, including edits the previous crewmate never committed.
The old task’s Start again note distinguishes it from a task linked only because another carries its work.
The home starts the new branch at that commit (`WorkspaceService.baseAt`); a computer that runs work takes the same guarded first step as `branch_from` above, with the saved commit carried to its private ref.
A save still on a work computer waits to come home first.
Without a save the ordinary starting point applies.
Activity names Start again on the record after Discard, and the record explains recovery while it offers that action.
The basis remains a specification, never a substitute for saved-work provenance.

A captain click writes a `note` on the old task with `startAgain` naming the new key and `via: task-card`, which the next first mate context lists once beside other task-card clicks.
`update_task start_again` is the conversational equivalent, only on the captain's own request, and returns the replacement key.
It takes no other edits or operation in that call; start and steer refusals on dropped tasks point to it.
Drop task and Discard ("One drop"), stronger-model retries, provider retries and closed-work retirement retain their meanings.

## What a background-work wait says of time

The one exception to "Recorded waits" ("a wait with no recorded event shows no time") is a "Background work" wait (`id: "job"`): it has no scheduled end, so it never carries a `next` event and nothing estimates when it finishes, but the host knows when it began.
`WorkPostures.workWaitFacts` reads `jobSince`, the earlier of the host job's start (`oldestRunningJob`) and the client's first reported work (`clientJobsSince`), only while a job runs, so a start left over after the work ended is dropped; `taskWaitsOf` puts it in the wait's `since`.
A crewmate's check-back that owns the wait keeps its own `since` and its `check-back` event instead.
Only the task record and the phone's record say it, as `Background work · running since <time>` where the start is known and no check-back owns the wait (in the header's status line, or in the attention section where that owns the wait; without a known start the wait reads as the bare label), one catalog message (`taskWaitBackgroundRunningSince`) so every language words the whole line; tiles and rows still show no time for it.

## Ready waiting is a presentation projection

Approved specification: FI3-275, direction A, reachable cards, split waiting children.
Cancellation and terminal session failure retire task cards at closure through `TaskClosing.closeRecord` (FI3-270); the waiting projection also independently excludes closed tasks.
`waitingCardId` is the operational ready-decision fact: the first unresolved shown ready decision associated with a live task, with no `awaiting` and nonempty actions, in `CardService.taskSnapshot()` order.
Direct associations and captain-gate references use that same test.
A ready card behind the foreground card still counts; navigation can focus it.
A hidden or Working sibling cannot mask another ready decision.
Closed tasks always have null.
A saved marked answer has its own `answerNoteId` and `answerSince`, the note’s recorded time (INF-1879).
That answer remains Waiting on you in the task’s row and project count after reading or restart, with Done in the record’s next slot; the corner never completes it and no timer does.
Count each task once, not cards or ancestors.

`flags.needsYou` and project `counts.needsYou` retain broader durable attention (cards, captain holds and dead dependencies); those facts alone never label a task as waiting.
Ready waiting also implies attention.
A crewmate-declared `captainWait` remains an operational hold, but never creates a waiting label, lane or count without a ready card (FI3-702).
A cardless paused record keeps the latest report summary in its attention box, even when a later closed note occupies Now; the host displays that authored reason without classifying its prose.
Continuing checks, jobs or replies take precedence over that paused box.
Project `counts.waitingOnYou` is the derived live-task waiting count (protocol 1.39.0).
No task status, readiness column or dispatch permission is added.
Losing a waiting signal never releases a gate.
A saved ready answer offers Done in the next slot; otherwise the record keeps generic attention/hold guidance and the bar's other slots when there is no ready choice.
A ready choice outranks a blocker or an interruption in the action bar, whose next slot is then Show the card, while the body's attention box still names the blocker or interruption.

CardService declares stack changes through `presentationChanged` at its broadcast seam, including pending shown-version revisions, reply holds, close-out, Working/ready, retirement and restoration.
It compares the stack's presentation once per event-loop turn, in an immediate that runs before the board's coalescing timer, so readings that land in one turn rebuild the stack once rather than once each.
`TaskService` alone advances `task_board.seq` for that invalidation, without changing task rows, updated/idle/recovery clocks, timeline or feed.
TaskProtocol delivers the focusable card snapshot before its board snapshot or delta, explicitly, not by relative timer delays.
Its task-flag read uses the card owner's staged versions and durable open heads, without rebuilding each card's message graph, task title or seen state.
The board shares one staged-card read between minimized tasks and ready decisions, and indexes incoming links once for wait dates and queue waits.
A queue wait indexes its incoming prerequisite dates once rather than searching the same edges separately for every blocker.
A tier read seeks only each requested task's newest routing decision that chose a model, selecting its served slot and legacy bucket without reading the routing history.
The first mate's roster requests started crew only, so it does not derive computer places or check summaries for unstarted tasks that its backlog counts instead.
Crew status checks the queue-wait owner's applicability before fetching blockers, links or children, so started work reads none of those inputs for an inapplicable start wait.
Its thread facts use one current batch of open-card counts and last authors for the selected crew, without fetching each message body (`docs/card-threads.md`).
Live review witnesses select open children before composing records, without loading closed review payloads.
Job membership reads declared command ids through `LoadLine.taskIds`, never a capacity or system-memory snapshot.
Move eligibility shares the projection and formats a refusal only when an action asks for one; unchanged board views retain their lifecycle moves.
A device place is shared from the device snapshot once per refresh, and an address change invalidates that snapshot and its places.
A presentation refresh reuses its derived posture when its synchronous post-commit listener publishes that same fact.
The board consumes that publication's already-read posture, place and move facts once at the same task sequence; any intervening task write or another owner's presentation invalidation discards them.
The standalone projects read uses the current board's project counts, so it does not build each live task's full view again after a board update.
`tasks.detail` re-reads on the whole-board push and on a board delta that adds or changes a row it shows or names - its own, its parts and the rows directly under them, its parent, blockers, the tasks it blocks, its wait, its basis, its replacement, the build a review reads and each task that wrote a line of its Activity - that adds or removes one of its links, or that takes any row off the board (`boardDeltaMovesRecord`), as well as its own events; project readers refresh too.
It re-reads on a model response - a turn's end, or a call carrying its own usage - of its own task or a part it lists, and of any task while open work sits under it, since its family spend counts it and every task under it (`responseMovesRecord`).
A busy computer moves the board about once a second and ends a turn at each crewmate's model request, almost always for other tasks, and a long record takes tens of milliseconds of the home's main thread to build, so a change that touches none of its rows or its family leaves the record alone.
It re-reads on a card push in which one of its own cards - filed under its task,
or named by its timeline - came,
changed or left since the push before (`cardsMoveRecord`),
and on a line on one of its cards' threads (`threadMovesRecord`):
a push carries the whole stack,
almost always for another task's card.

The renderer immediately overlays local card availability on board/detail and project waiting counts when it hides a reply, or restores a refused one.
The read executor retains raw data as its delta base; local presentation does not change seq.
A presentation change repaints what each reader holds and reads nothing again: a change the core derives from the stack arrives on the board carriers, so a card change never sends each board reader back for the whole board.
A read that holds nothing yet keeps its first read through a presentation change: that read lands when it answers, presented for the stack as it is then (INF-2526).
Older snapshots/deltas do not restore a hidden shortcut; gaps re-read.
In-flight reply pushes stay hidden, and a reply receipt refreshes the stack if a fast author returned before the receipt.
Task navigation and Show the card refresh the association before focusing it, falling back to the record rather than forcing a hidden card forward.

Tasks separates a waiting child from a working parent tree.
Nonwaiting parents/siblings keep their existing grouping, nesting, sorting and activity dots; no parent context is duplicated or counted as a decision.
The binding interface regression is `src/core/tasks/readyWaiting.test.ts`, joined through real CardService, TaskProtocol and the read executor; the isolated app journey is the ready-waiting case in `tests/e2e/card-threads.spec.ts`.

A crewmate's `report` takes an optional top-level `summary`: one plain sentence of what happened.
The record's headline and the feed's report line prefer it.
Without one, the first sentence past a leading Intent section stands in.

## A held task says why

Queued work a gate holds has never reported, so its record's attention box says what the gate waits for and what ends the wait instead of asking for a reason (`TaskDetail.hold`).
The host reads it from the gate and the work's own ask alone, never from words (`holdOf` in `src/core/tasks/taskDetail.ts`), and `taskHoldWords` in `src/shared/taskHold.ts` is its one wording.
A level's gate that is the level the work asked for is that ask's own wait: a premium ask, or a stronger-model retry's rung, held on that level's allowance rather than started lower (`requiresReasoningWait`, `docs/routing.md`).
Its words say it starts by itself once a model at that level has allowance, and that the first mate can start it sooner on another model.
When no allowance reset can end that wait, the gate carries why (`TaskGate.cause`, set by the hold that routed it): `empty` when no model is placed at the level, and `pictures` when the task carries pictures and every model placed there reads text only (`docs/routing.md`, "Pictures").
The words then say that, and that it starts once a model is placed there, or one there reads pictures; the record's wait and queue line read the same cause, so none of them names allowance.
Any other gate on queued work is one first mate set with `start_after`: a level's allowance, a plan's allowance by its provider's name, or a time in this computer's zone.
The captain's own gate and live gates on underway work keep the paused box above.
An allowance gate left over from before the work started does not.

## The plan a crewmate reports

A crewmate's `note_progress` takes an optional `plan` beside its line (FI3-734, the captain's Build it on the steps-view preview): the whole list of what the task takes, each item a label, a short label for its dot, and a state the crewmate declares - done, current, next or skipped (`src/shared/taskPlan.ts`).
The short label is the step's own name in a word or two, such as Tests or Push: it stays the same while the step moves, differs from the other steps' words, and never names a state, since the dot's shape and color already show it (#413).
The tool's description says the captain sees one dot per item with its word under it.
The tool and the persona prompt ask for a short, high-level list of under eight items, sent with the brief, sent whole with every later note, unchanged if nothing moved, with finished items folded into one to make room, and every item done or skipped at the final report.
They ask for a note as soon as an item finishes or the work moves to the next one, in the middle of the turn, so the plan moves while the crewmate works rather than with its brief and its report alone (INF-1464; `scripts/evals/progressCadence.ts` measures it, `docs/account-evaluation.md` "Progress cadence").
A note whose list has a current item is answered with the list's count and current item as the Progress row shows them (`planCounts`), and asks for the whole list again, in the same message as the next call, once that item finishes: a crewmate that runs each step in a request of its own otherwise leaves the next note out, and the plan reads no step done while it works (INF-13427).
A list with no current item hears the plain answer, and nothing is refused for leaving the next note out.
How long and how many is the crewmate's call (INF-484 move 5: clip and show, never refuse a shape): the host keeps every word and every item, the record lists them whole, and the summary's line cuts what it cannot hold - a short label by its width, with the full name on hover, and past twelve dots the items after the current one, folded into one (`clipPlanLine`).
A note that omits the list is written and leaves the last list standing; only a list no surface could draw - an item with no words, a state outside the four, an empty list - is refused, in words and writing nothing.
A conversation folded into a summary can lose the list, after which the crewmate cannot send it unchanged (INF-9143), so the host hands the saved list back where that may have happened: in the answer to a note that omits it, at the end of a report's answer while an item reads current or next, and in the fold line (`foldRecoveryText`, both forms).
`savedPlanText` in `src/core/orchestrator/savedPlan.ts` is its one wording: the list's age, its count and current item as the Progress row shows them (`planCounts`), and every item's label, short label and state as JSON the crewmate can send back unchanged, which leaves the saved plan as it is.
A task with no saved list, which includes every unsafe data reader, hears none of it, and nothing is refused for omitting the list.
The list rides the `progress` event's data (`TaskService.noteProgress`), never a column of its own, and `tasks.detail` reads the newest note that carried one as `plan` (`planOf`, `src/core/tasks/taskDetail.ts`): the items as declared plus `since`, when each first read its state in an unbroken run of notes, matched by label, so a finished item shows when it finished and a folded item reads from the note that folded it.
Null when no note ever carried one; the board row carries none, so the crew summary shows the plan once the record answers, as it shows Now.
The shared task facts carry it as `plan` after `now` (`taskFactsOf`), labelled Progress, with the newest list note’s short age at the right edge as on Now, drawn as dots on the summary and as the list on the record (the design skill's NowPanel, Shared task facts); `foldPlan`, `clipPlanLine` and `planCounts` are the one home of the fold past eight items, the line's cut past twelve dots and the count.

## What Activity holds

A task's Activity (`TaskDetail.activityLog`, `condenseActivity` in `src/core/tasks/recordActivity.ts`) holds every event of its timeline in time order, read in plain words from typed fields only, never from the words.
It also holds the events of other tasks that concern it, each a row in its time ("Whom an event concerns" below).
The compatible `activityLog` projection folds a minor event under the next row of the task's own, the one it led to, and what no row followed yet folds under the newest of them.
A row carries what folded under it as `folded`, oldest first, and on the record its line opens to them (the design skill's TaskRecord, "Activity lines that open").
The compatible projection keeps its older folded action summaries; Activity itself reads those actions from the common timeline, without a second displayed copy.
The timeline itself stays whole on `TaskDetail.events`.
An answer given on a card is stored as the card's body (`FileQuestionInput`, `recordAnswer`), so `TaskDetail.outcome` reads it as the card's words (`cardWords` in `src/shared/cardWords.ts`), and the line that closed the task opens to those words, never to the markup.
The `tasks` query keeps the body, and the record's Cards tab opens the card itself.

Every event kind has one place: a `row` of its own, `folded` under the row it led to, or `evidence` the timeline keeps for whoever digs.
`ACTIVITY_PLACES` is the code copy of this table, so a new kind fails the build until it has a place; `recordActivity.test.ts` holds the two to the same places and checks that condensing leaves out nothing but evidence.

| Kind | Place | When it reads otherwise |
| --- | --- | --- |
| `created` | row | |
| `ask` | row | |
| `answered` | row | |
| `briefed` | evidence | The brief as sent, read on the timeline and by the `tasks` query. |
| `dispatched` | row | |
| `steered` | row | A reply the captain typed under a card reads as the captain's words and the card's title; a line the captain typed in the Crewmate tab reads as the captain's words; a review handoff reads as one sentence from its typed facts (`docs/delivery-rigor.md`, "A review handoff on the record"). One kept for the next turn reads as waiting to be delivered until the record names its lane row delivered (`data.delivered` on the delivery note), the crewmate reports or the task closes; for a conversation on a computer that runs work, the note is written once that computer's session reads the prompt, by its read naming the prompt's order (`ModelSession.answersPrompts`, `CrewSteer.readInput`), so a prompt its link refused, or one it answered and then stopped before its model, leaves the line waiting; a prompt an earlier launch handed, whose turn this launch follows there, is noted the same way, from the order its turn started with (`CrewSteer.adoptPrompt`). |
| `progress` | row | The update just before a crewmate's report folds under the report, which restates it. |
| `report` | row | |
| `failed` | row | |
| `card_raised` | row | |
| `card_resolved` | row | |
| `status` | folded | A status that closes the task is a row. |
| `linked` | row | |
| `unlinked` | row | |
| `moved` | row | |
| `pr_opened` | row | |
| `ci` | row | A reading with the same result as the last one shown, or with no change to read, folds. |
| `landed` | row | |
| `merged` | row | The host's receipt reads as the pull request the task opened (`Merged pull request #965.`), not its address. |
| `triaged` | row | |
| `note` | row | One its writer declared bookkeeping folds. A heavy run kept on its task (`ref` `heavy-run:<run>`, `data.heavyRun`) is evidence the Timeline tab reads. |
| `compacted` | row | |
| `interrupted` | row | |
| `decided` | evidence | The first mate's sorting decisions, for the export and the offline readers. |
| `escalated` | row | |
| `review` | row | |
| `cap_reset` | row | |
| `replied` | row | A reply its crewmate or the first mate wrote under one of the task's cards reads as its first sentence under the card's title. |

Each writer of a `note` declares what it is, through `TaskService.note`'s required `news`, stored as `data.news`.
News is a row: a merge approval or refusal, a kept merge that ended, the captain's override and its take-back (quoting the captain's words, `docs/delivery-rigor.md` "The holds"), a working copy kept, a quiet crewmate, a failed install, what happened to the task's browser.
Bookkeeping folds: where the working copy came from, dependencies installed, a working copy removed with its work saved, a closed task's leftover files removed, lint findings at a commit, a refused merge card.
A note written before writers declared is news unless the host wrote it.

A reply the captain typed under a card is recorded as the whole message its crewmate was sent.
The steer's `data.words` says where the captain's own words sit in that text, a span rather than a copy (`replyWordsSpan`, `src/core/orchestrator/wakes.ts`), and Activity reads the card's title by `cardId`.
A reply recorded before the span, or one whose text redaction changed, reads as the whole message.
A line the captain typed in the task card's Crewmate tab is the same kind of steer (`via: "crewmate-tab"`, `docs/task-card-tabs.md`, "Typing"), its words a span too, and reads `You told the crewmate: ...`.
A reply its crewmate or the first mate writes in a card's thread is a `replied` event on the card's task (`TaskService.turns.recordReply`, from `CardService.addMessage`), with the author's words.
A reply the captain types under a first mate card reaches the first mate as a turn, and its ask is the record of it (`docs/task-capture.md`).

A feed line about a task whose fact the task's own timeline does not already hold is a row on that task: the writer names the task (`firstmate_note`'s `taskId`), and the `broadcastEvent` seam writes it as a news `note` that the feed reads back, with its words as written (`data.feedLine`).
The feed line stays where it was, now with the task's key.
A writer that would repeat one line on a task marks it with `data.feedOnce`, a name for the line, and the feed shows only the newest of that name per task while the timeline keeps each (`recentFeed`, `src/core/tasks/taskFeed.ts`): queued guidance going out as a crewmate's next turn is one (INF-1137).
Each line in the first mate's computer's own words carries `saidHere`, every line but a crewmate's report and the captain's own turn, so a computer that controls it names that computer where the line says this computer (`docs/view.md`, "The first mate's own words").
So does each Activity line of the record that the host, its own steering or the first mate wrote (`condenseActivity`), never the captain's or a crewmate's.
Activity sentences start with capitals at their producers, including `taskFeedLine`, which authors the same task update for live events and restored history.
The renderer never changes the case of supplied text, so a deliberate lowercase name, key, path or command stays intact; previously stored free-text notes keep their original words.
A line whose fact the record already holds - the captain's reply or a line the captain typed in the Crewmate tab, a start, a drop, a filing, a close, the receipt of a merge - names no task and stays task-less.

## Whom an event concerns

An event is written once, on its own task, and names the other tasks it concerns (FI3-1189's rule 1).
`TaskService` derives them in the transaction that writes the event, only from the typed links and the declared basis as they stand then, and keeps them in `task_event_concerns` (migration 71): the event, the other task, how the event's task stands to it, and the task a replacement carried it through (`via`).
`TaskService.concerning` reads them, and that task's Activity shows each as a row naming the task that wrote it (`TaskActivityLine.from`), whose key at the line's end is a link to that task.
Such a row takes no fold, and it never stands as the task's Now line ("The Now line" below).

| Event | Concerns | How it reads there |
| --- | --- | --- |
| A milestone: `created`, `dispatched`, `pr_opened`, `merged`, `landed`, and a `status` or `failed` that closes the task | its parent; each task it blocks; the origin it was filed from; the task its basis names (INF-976); the task it replaced, and through it every task that one concerns | `SCR-5, a part of this task, merged pull request #977.`, `SCR-7, built on this task, merged pull request #977.` and `SCR-6, which replaced SCR-3, merged pull request #977.` |
| `linked` and `unlinked` | the link's other end | `SCR-4 waits for this task.`; the far end of a filing folds under the filing's own note |
| A refused merge (`note` with `data.refused`) | each task the refusal names that a link or a parent edge joins to it | `SCR-1, which waits for this task, could not merge.` |

A drop reads with its reason, and work another task carries on names that task (`SCR-3, filed by this task, closed: SCR-6 carries on its work.`).
Each such row is worded from those typed facts in the reader's language (`concernedSaid`), its English `text` the line agents read, so a row saved before reads in the reader's language too; a drop's reason and the other task's line for an event the table does not name read as written.
The first mate declares the replacement with `update_task`'s `replaced_by` beside `drop`, which writes a `replaced-by` link from the dropped task to its replacement before the close, or with `link_tasks` type `replaced-by` (`docs/task-graph.md`).

## One close as done

The first mate closes finished work with one close, `settle_task` mode `done`, and names why: `answered`, `finished`, `released`, `carried_on` or `merged` (`DoneClose`, `src/core/orchestrator/doneClose.ts`).
`finished` and `released` need `evidence`, `carried_on` needs `carried_by`, and `merged` names `delivered_in`, any pull request in the task's project or a commit on the main branch, or reads the task's own pull request.
A commit may be named by a short id; a close that finds it on the main branch saves git's full id as the merge commit.
Before it closes, the close reads every delivery fact it can: the pull request or commit it names, each of the task's own pull requests, its working copy, the task carrying it, where its answer went, the evidence and the open parts that stay planned.
It records each fact on the close event (`deliveryFacts`, `src/shared/deliveryFacts.ts`) as checked by the app, stated by the first mate, or unread when the app could not read it, and its answer lists them.
Each fact keeps its sentence as a saved fact (`said`) beside its English `text` (`docs/i18n/delivery-facts.md`); the close's answer lists the English.
A fact the app cannot read never stops the close.
The task's own pull request stays open where the project lives when the close is not `carried_on`, and the record says it is still open; a `carried_on` close closes it unless the carrier shares it.
When the first mate closes on its own, four soft holds stop the close: `decisions` (a card or a wait the captain owns, or an answer the captain asked for and has not read), `parts` (open children), `waits` (a task it waits on, or a gate the captain does not own) and `proof`, the delivery proof.
An unsafe data reader's approval card that asks only to open web pages is no decision: the close retires those pages, never opened, just before it goes through, and a card that also holds a write or an offer row still holds it (`docs/agents-reach.md`, "Web pages").
A gate names its owner (`gateOwnerWords`, `src/core/orchestrator/gateOwner.ts`): a time, an app update on a computer, a running job's check-back or an allowance reset on open work ends by itself, so its refusal says what ends it and that the first mate leaves it waiting, never that it waits on the captain's decision; an allowance reset on started work holds nothing, since only open work's start sweep ends one (`docs/task-graph.md`, "Gates on active rows"), as the next-move check reads it; a parked decision and a crewmate's declared wait on the captain are the captain's, and the latter's refusal first names steering its crewmate with an answer the record or the captain's earlier answers already hold.
An answer closed `carried_on` by the task the captain's own reply under its crewmate's card started (`spawn_crewmate`'s `from_card`, `docs/card-threads.md`) passes `decisions` on its own: the reply shows the captain read the answer and chose what follows, so its answer card still up or never chosen on holds nothing; a card that still asks, a wait on the captain, a reply under another card and any other carrier still hold it.
The refusal of an answer the captain has not read names that way before the override sentence, so the first mate takes it rather than recording the captain's reply as an override (`carriedOnWay`): with its crewmate's card up it names that card's id to pass as `from_card`, once no card is up it also names its crewmate's report with `finished` true, which passes it too, and it says when the carrier the close named was not started from that card.
The proof holds while its crewmate is still working, has guidance queued or has not reported, while its own pull request reads open, while a `merged` close's change does not read merged, and while its working copy holds work that is not merged and the close names nowhere else it went.
The task's own pull requests are the ones it opened: its own branch's, one its `open_change` opened on another branch, which the review it keeps of it marks opened (`MergeReview.opened`), and one `open_change` opened in another project the app manages (`ownPullNumbers` in `reviewCopy.ts`).
A later review of a pull request it opened keeps the mark, and one whose every review the slot's newest eight have pushed out reads as someone else's.
A pull request the task only reviewed or checked, from a contributor's fork or another branch, is someone else's even while it is the current change: it never holds the close and the close records no fact about it.
The refusal for an open one names its ways out (`ownOpenWords`): its merge card merges it, so the first mate steers its crewmate to show it, and a `carried_on` close passes it; for a contribution to the original project it says that project's maintainers merge it, so the task stays open while its crewmate follows their answer.
A working copy that starts on another task's version counts only its own work: an independent review's starts at the builder's version its latest assignment named, and a part that started at an earlier part's approval starts at that part's approved version (`built_on`, `docs/task-graph.md`, "A part that starts at approval"), so the commits it started on are that task's.
Its own work is its edits and the commits it holds past that version, read where its copy lives (`ownWork`), and while that computer cannot read past a version its whole copy counts.
The open batch's pull request in the task's project is never one of the task's own pull requests, whichever task read it, and a close sends nothing to it (`docs/forge.md`, "A held batch").
Instead, the proof holds the batch's recorded repair while the batch is held for its checks and the batch record holds no answer to that hold: no fix of its own declared, no fix awaited after its send-back, no send-back since the hold began and no rerun declared passed at the held version (`repairUnanswered`, `src/core/batches/line.ts`).
That refusal names the batch's ways out, its crewmate's `check_change` batch declaration or Try again through `app_change`'s `project-batch-answer`, and says the hold also ends once the failed checks pass when run again; a `carried_on` close passes it, as it passes the task's own open pull request.
A refusal for queued guidance names each message still waiting for the crewmate: its id, how long ago it was queued, whether it was never delivered, tried and not taken, or handed to a turn that never finished with it, and its words (`waitingGuidance`, `src/core/orchestrator/waitingGuidance.ts`).
When the first mate judges the crewmate no longer needs one, the close's `drop_waiting` names its id: while the crewmate is idle, the close reads its holds as if the message were gone and drops it from the crewmate's lane only once the close goes through, so a close refused for anything else drops nothing; it writes the dropped words on the task's timeline as the first mate's, and cancels a response request it carried (INF-4072); a working crewmate refuses the drop, and an id not waiting for the task is left alone.
Where the work went is a merged pull request or commit, a release or the task carrying it on; for the working copy of a started answer task closed `answered`, it is also a live task that names it as its basis or waits on it, and that close still saves the copy.
The captain's own words pass every soft hold: `captain_words` names where they came in (this turn, the card or the Crewmate tab line), and the close records them with the facts.
They are words asking the close or saying the work is over; thanks or an acknowledgement alone asks none, as the parameter tells the first mate (#1386).
A merge click is never such words; merging stays on the merge card.
The close only refuses outright what no words change: a task that is not crew work, one already closed, one another settle holds, and missing evidence or a missing carrier.

The record shows the facts as its first row, labelled Delivered beside Goal and Now, each with how it is known at the line's right edge: Checked, As stated, or Not read (`closing.facts` on the task's detail, `RecordDelivered` in `src/renderer/src/cards/RecordHead.tsx`).
The row's label and those three words follow the window's language.
The window words each fact's sentence in its own language too,
with the first mate's evidence,
a task's title and each key as written;
a close saved before its facts were stays in the English it saved.
A close the captain's word asked reads `Finished on your word` (`closing.onWord`), and the line keeps only the words the close adds beyond its reason.
The closed line reads in the window's language, each language placing the time and the change where its sentence wants them (`docs/i18n/closed-line.md`).

A started task's record offers Close as done (`recordOffersCloseDone`, `src/shared/recordCloseDone.ts`): the captain's own word, from the record, that the work is done.
It sits just left of the bar's next slot on started work whose start was accepted and that has no saved answer waiting for Done, and command search lists it as Close the task as done (`task.close-done`).
It asks once, inline, as Drop task does: Cancel takes focus, the sentence says a working crewmate stops, unmerged work is saved and an open pull request stays open, and a second Close as done closes it.
The press closes the task through the one close as done (`HostOps.closeDoneFromRecord`, `inf:task:close-done`) as the captain's, from the task card, with the press as their words, so it passes every soft hold and meets only the real limits; with no why named it closes `finished`.
The record stays shown and reads Done with its facts; a refusal is the bar's inline line and writes nothing.

## One drop

Discard and Drop task end a task by one set of rules (`TaskDrop`, `src/core/orchestrator/taskDrop.ts`): the first mate's `settle_task` discard, a card's Discard button, and the captain's Drop task on started and on never-started work all run it.
Discard records the close as `discarded` and Drop task as `cancelled`, so each surface keeps its own word.
The drop refuses outright only what no choice changes: a task that is not here, a decision, another settle of the same task still running, a task already closed with neither a kept copy nor a failure's pull request, and a record that changed since the captain reviewed it on the record.
A drop stops a working crewmate, closes the task's own open pull request and waits for that close, filing the task that closes it when the host refuses, and saves its commits and edits on the task's kept ref, as every close does.
A copy whose work cannot be saved stays on disk, and the record says so; dropping the closed task again removes it.
A failed task's pull request stays open when it fails; discarding the failed task closes it, unless an open task, such as its stronger-model retry, now delivers through it, which the discard's answer names.
Open parts stay planned, and a part that started keeps working.
The captain's own drop, by Drop task or Discard, passes every hold.
Like Drop task, Discard beside Merge asks once on the card before sending the choice: the task ends without merging and its work stays saved.
The first mate dropping on its own meets four holds:
a card on the task that still asks the captain,
which `confirm` passes after the captain chose the drop and their recorded override passes too (the `decisions` hold its close as done meets,
`dropHeldByCard` in `src/core/orchestrator/keepsOpen.ts`);
open parts,
which `proceed_with_open` passes;
a crewmate still working;
and work that is not merged or cannot be read,
which `confirm` passes after the captain chose.
The refusal names the asking card; a merge card is left to the hold on unmerged work.
For an independent review that work is only its own, as the close as done reads it, and the refusal offers no merge, since a review delivers nothing.
Never-started work has no crewmate, copy or pull request, so its record closes within the click.
`interrupt_crewmate` cancel,
the first mate's own stop of a turn,
and `update_task drop` on open work keep their own closes;
the first mate's `update_task drop` meets the same hold on a card that still asks.
Drop task's confirm line names each card still asking before anything else the drop does ("A question a close takes down").

## A question a close takes down

A task's cards leave with it, so a close can take down a question nobody answered, such as a card still holding an action the captain asked for.
`src/core/orchestrator/lostQuestions.ts` owns which cards count and what is said of them.

- **What counts.**
  A crewmate's or the first mate's card with choices, a reviewer's question about the task, and an approval card that still holds something to send.
  An approval card also counts while such an ask waits its turn behind it, past the eight it lists, since that ask's own card is not up yet.
  A card the captain put off counts like one still up, since the close lets it go (`docs/card-authoring.md`, "Not until").
  A merge card counts when the task stops without merging, never after a merge.
  A reviewer's open question stays up when its review ends as done, so that close names nothing.
  A note, a step only the captain can do, a page to open and a call that only reads do not count, and a card the captain answered has already left the stack.
- **What the record keeps.**
  `TaskClosing.closeAndPurge` reads the open questions before the close, since the close strips the asks an approval card listed, and writes one news `note` for each in the same commit.
  Its `data.lostQuestion` holds the card's id, title and choices, and compaction keeps it.
  Activity words it from the catalog (`recordNoteQuestionLost`).
- **What stays in front of the captain.**
  A question they had seen stays on the stack, marked ended with what ended it, until they close it (`docs/card-authoring.md`, "A question its task's close took down").
- **What the first mate is told.**
  The answers of `settle_task`,
  `interrupt_crewmate` cancel and `update_task drop`,
  the wake of a Discard click, the notice of a failed task and the notice of an ended program name each question with its card and choices,
  and say to ask it again if it still matters.
  The first mate hears of a program's lost question even when the crewmate that started it waits on it, since that wait's end names none.
- **What a stronger-model retry gets.**
  Its brief names each question the earlier attempt left, with the card saved as a file, and asks for it again only if it still applies (`CrewBrief.leftQuestions`).
- **What the captain sees first.**
  `TaskDetail.openQuestions` lists them, open and put off, while the task is open, and Drop task's confirm line names each on the record, the task board and both phone apps.

## Work carried on by another task

Crew work another task carries on closes done, not dropped (INF-1825).
An unconfirmed required action instead closes dropped and superseded; it is never marked done for the captain (`docs/required-actions.md`).
The first mate closes work another task carries on with `settle_task` done, why `carried_on`, and `carried_by`, the task carrying it (`DoneClose`); its open parts stay planned, and a part of its own may carry it.
It is also the close for work another task delivered in its merged pull request while the old task's own pull request closed unmerged (INF-2626), since the merge close reads that closed pull request and cannot close the task.
The close writes the `replaced-by` link first, so the old task's live waits move to that task before the close clears them (`docs/task-graph.md`, "A wait follows moved work").
Its unmerged commits are saved as every close saves them, and its own pull request is closed unless the task carrying the work carries that same pull request.
It closes with status `done` and reason `superseded`, an existing closing reason, so the published contract gains no member (`carriedOnClose`).
`closedWithoutClick` gives that reason no outcome, so no closing note goes up; Activity shows one line, `Carried on by SCR-6`.
The close is refused for the task itself, a dropped task and a task already carried on by another, and, when the first mate closes on its own, held while a decision card of the old task waits on the captain.
The record's closed line follows the last task of the replacement chain (`TaskService.graph.carriedOn`): `Carried on by SCR-6` while it runs, `Done through SCR-6` once it is done, and `Carried on by SCR-6, which was dropped` if it drops later.
The task view publishes `replacedBy` on such a done row as it does on a dropped one.
The board reads it for every row it shows at once (`TaskService.graph.replacementsOf`): the `replaced-by` links, then the stronger-model moves through the event reference index, never a task's timeline.
When the task carrying the work closed first, its outcome was held back while the old task was open in the same message, so the old task's close places that outcome once, where it would have gone.
A chain that ends on a dropped task places nothing: a dropped task carries no work on, so it is reached only through a link left from before its drop, and its old closing line is no news.
Its crewmate goes home on the ring as any done task's does.
An event another task reads is exempt from timeline compaction, so the row it makes there never folds away.
A `compacted` row keeps the newest plan it folded (`plan`, written at `planAt`) the highest program line number per op it folded (`programLines`) and every inbox row a folded note named delivered (`delivered`), so the task's plan, a program's replay and Activity's read of guidance kept for a next turn still read them.
The task export carries each event's concerns on its line (`concerns`), and an import writes them back with the event.

## Other tasks' keys in the record

Every other task's key the record shows is a link to that task (FI3-1271; the design skill's core rule "Task keys"): resting on it opens that task's summary beside the record, and a click or Enter opens its record in front.
That holds for the Waiting on box, the Info tab's Part of, Waits on and Holds up rows, the Now line, Activity's lines and the texts they open to, the goal, the captain's words and a refused drop; the record's own key keeps its number as text and links only its project part, whose rest opens the project's summary (`RecordTaskKey`); Cards tab titles, an Activity line's toggle and Drop task's question stay text.
The window finds which keys name tasks from the record's own read (`recordWords` in `RecordCard.tsx`, then `useTaskLinks`), and the record's frame links them where its text writes them, as a card's body does (`docs/card-authoring.md`, "Task keys").
Part of names the parent's key,
never its id:
the part's own record carries it (`parentKey`),
and the window reads the parent's record for it only from a home whose records do not (`useParentKey` in `RecordCard.tsx`).

## Pull requests in the record

Every pull request the record names by its number links to its page where the host has one on the web (FI3-1159; the design skill's TaskRecord, "Pull request links").
`condenseActivity` says which words of a line name one, as `TaskActivityLine.change`: the span of the text and the page, never a copy of the words.
On the task's own lines that is the task's pull request, from the `pr_opened` event's `prUrl`, wherever its label stands as a whole token (`#965`, not `#9650`), with "pull request " or "PR " just before it taken in; on a linked task's line it is that task's pull request (`ConcernedEventView.from.changeUrl`, its delivery's `prUrl`).
A pull request with no `https` page, or a branch on a plain Git host, gives no span.
Now carries its row's span when it reads a row (`taskFactsOf`), so the record links it there too; the record's frame links the Activity lines, and a click goes where every link in the record goes.
`recordActivity.test.ts` holds the spans, `record.frame.test.ts` the frame's links, and `tests/e2e/task-card-links.spec.ts` opens the pull request from the fact strip, from Now by keys and from an Activity line.
A by-key `tasks` read carries the same change as `change`, its label and its page (`taskChangeOf`), so an agent that names a task's pull request on a card links the page it was given (FI3-1307; `docs/card-authoring.md`, "Pull request numbers").

## Activity updates during a press

The record frame reconciles Activity rows by event id, leaving unchanged nodes mounted rather than detaching them with `replaceChildren`.
A native pointer press therefore reaches the same summary on release even when a detail or board update arrives between them.
When folded events, actions or whole text change beneath an unchanged summary, the frame keeps that disclosure, its summary and its count node, and refreshes the body and count in place.
The retained rows keep their age registrations, so relative times and their accessible names still refresh on pushes and minute ticks.
Rows that change their summary or disclosure shape are rebuilt with the existing open-state and late-toggle handoff; removed rows leave the rendering cache.
This is Activity's renderer behavior only; Cards and Knowledge used still render through their own owners.

## A crewmate's actions

Activity also holds what the task's crewmate did: each call it made to a tool other than the app's own, read from the sessions the app keeps for the task (FI3-1189's rule 3, the captain's "Folded under the row they led to").
The calls are never copied into the timeline, whose ordinary history folds into counts past 500 events (`TIMELINE_CAP`); the session already keeps every call, and nothing prunes it (`docs/task-retention.md`).
`CrewActions` (`src/core/tasks/crewActions.ts`) reads every session in `crewmates/<task>/sessions/` through the one session reader (`sessionAssistantLines`, `src/core/storage/sessionReader.ts`), with the Claude client's own file standing in for the app's copy of the same session while it holds a turn's tail the copy has not caught up with (`createCrewmateTranscriptResolver`).
It follows each file as it grows: a read parses only the whole lines appended since the last, and only a line that can be an assistant's.
A call to the app's own tools (`CREWMATE_TOOLS`) is left out, because what it did is already an event: a report, an update, a card, a pull request.
So is a shell call that runs one of the app's own task commands, such as `infinitary-browser-axi` (`runsTaskCommand`, `docs/axi-commands.md`), and a call of the tool that carries them under a sandbox policy, for an unsafe data reader or with no task channel (`app_command`, `docs/axi-commands.md`, "Under a sandbox policy" and "With no task channel"): the task's browser line and timeline already say what its browser did, and never what was typed into a page.
A call reads as the one-line description the crewmate wrote with it; a call with none reads plainly from its typed arguments (`Read src/a.ts`, `Ran pnpm test`, a path inside the working copy relative to it, and `Used <tool>` for a tool with no reading).
Each line is redacted as an update is and ends in an ellipsis past 160 characters.
The Claude client's command tool asks for a description; the app's own command tool for a Pi crewmate takes an optional `description` for the same line (`src/core/pi/bashTool.ts`).

The task card's Crewmate tab reads the same sessions whole, as a transcript, through the same reader (`docs/task-card-tabs.md`, "The Crewmate tab").

`condenseActivity` folds each action under the first row recorded at or after it, the row it led to, as the row's `actions`, and what no row followed yet under the newest row; an update a report restates takes what led to it along under the report.
On the record, a line's count and what it opens to hold its actions and its folded events together, in time order.

## The Info tab

The record's Info tab is shaped like the crew summary a task's circle shows on hover (INF-2261), and the summary itself stays as it was.
The window draws its overview from the shared task facts (`TaskFactRows`, `TaskFactStrip`, `src/renderer/src/design/core/TaskFacts.tsx`), in this order:

1. The attention sentence, when something is wrong or the task waits: a failure, an interruption, a hold or a wait (`recordAttentionOf`, `src/shared/recordAttention.ts`), with a charted filing's Why and a closed task's one line (`recordClosedLineOf`) beside it (`RecordAttention`, `src/renderer/src/cards/RecordHead.tsx`).
   A task whose start failed leaves the sentence to the bar's Could not start notice, which says why and, for a want of room, that it starts again by itself: neither its wait line nor its Waiting for Start shows there or beside the pill (`recordAttentionWaits`, `taskWaitStatus`), as its board tile hides them.
   A backlog parent with open parts, one that waits for your Start and runs no program of its own, neither blocked nor waiting on a dropped task, says what its parts wait on: its last part by name (`Its last part waits for your Start`, `Its last part is waiting on you`, `Waiting for its last part`), or how many are open with each status counted, most pressing first, and that the parent closes by itself once its parts close; the status pill shows no reason beside it.
   The open work under its finished parts, the record's `partsUnderFinished` (down each line from a finished part, the nearest open task), is counted the same way after the open parts (`Under its finished parts: 1 working`), and alone under `Waiting for the work under its finished parts` when no part of its own is open, so the sentence names the work its pill reads (INF-13436).
   Its pill's word follows those parts: the most pressing among them, so it reads Working while a part works and Waiting on you while a part's card waits, from the row's `partsStatus` (`settlePartsStatus`, INF-6805), which reads a part's own open parts too, so a parent of a parent follows its deepest work, and reads a finished part as the open work under it (INF-13436); a blocked parent keeps Backlog, and its bar stays its own, so it never offers a part's Show the card or Continue.
   A queued parent, which starts by itself when nothing holds it, and a program say their queue line, `Waiting for its parts · since <date>` (`queueWaitOf`, `src/core/tasks/queueWait.ts`).
2. On a task closed as done, the Delivered row: each delivery fact the close read, with how it is known (`RecordDelivered`).
3. The task's place among other tasks as rows of keys: Part of, Waits on, Holds up and Parts, and the outside issue it answers as a link under Issue (`RecordRelations`; `docs/agents-reach.md`, "A reader's offer rows").
   Parts is a fold, open at first, its summary the count of closed parts and a bar of them by status; open, it lists every part in filing order, each with its status mark, title, key and status word, and pressing a part opens its record (`RecordParts`, `TaskDetail.parts`, INF-6805).
   Past eight parts with some closed, the closed rows fold behind one line counting them.
   A part row has no Start or Show the card: the captain opens the part and acts there.
   Each part row is its own Tab stop, an exception to the one-Tab-stop list rule (`docs/keyboard.md`) that the captain chose for this list.
4. The goal, whole, with the captain's words folded under it, closed, the fold's name counting them ("Your 2 messages"); the fold also holds why a crew filing was filed and why the first mate built without a plan (`RecordGoal`, `recordWordsFoldName`).
   The title stays the task's one line in the chrome.
5. Project, Now, Progress and the Browser line, as the summary draws them.
   Project names the task's project, and in a project of several repositories the repository it works in beside it ("Harbor Ledger · ledger-api"; `projectFact`, `src/renderer/src/character/crew/projectFact.ts`, and `PhoneRecord.projectFact` on the phone).
   Tags follows Project once the project has tags or the task carries one: the tags it carries, then Edit tags (`RecordTags`, `docs/task-tags.md`).
6. One row of facts under a hairline, as the summary's footer row: the model, the task's Difficulty badge (the level its routing asked for), the reasoning, the change with its checks as one cell, the review, Delivery, Priority when the task is not normal (Urgent, High or Low; `taskPriorityWords`), Runs on, a dim mono Use cell and a Run cell beside it ("Live resource use"), then Why this model.
   A backlog parent that runs no program never runs itself, so its record leaves out Now, Delivery, Runs on and Use, and keeps Spend (`partsDoTheWork`); a queued parent and a program keep every fact.
7. One closed More row at the end, scrolling with the body: the facts the summary leaves out, with their policy sources, Knowledge used and Live validation; a short dim preview beside its name says what it holds.

The words fold, the parts fold and More are remembered per task while its record stays in the stack, as every record section is (`recordOpenSections`): paging away and back keeps them, and closing the record ends its visit, so reopening starts with the words fold and More closed and the parts fold open.
Cards and Activity are the record's own tabs (`docs/task-card-tabs.md`): the record's sandboxed body draws them and More, and the window tells it which view to show (`view` in its state, `[data-record-view]` on each part).
Files is a record view too, drawn by the window itself (`TaskFilesView`) under the record's top; while it shows, the sandboxed body is told `files`, hides every part and stays mounted at no height.

## Live resource use

The record adds a dim mono Use cell to its row of facts, beside Runs on (`TaskResourceUse`; INF-2261, the captain's pick: "A Use cell beside Runs on, dim mono").
It reads the raw shared computer-resource observations, not a second sampler or the personal-panel memory projection.
Each attributed task share names its computer,
measured processor equivalents,
memory and process count;
on a Mac the memory is what its programs hold,
graphics and compressed memory included ([Heavy runs](heavy-runs.md),
"What a program holds"),
and elsewhere resident memory,
which it names;
on a Mac with an Apple chip it also names the share of the graphics chip the task's programs use,
and a share the computer did not read adds nothing;
RSS can count shared pages more than once and is not unique physical memory.
An unavailable, stale or older reading stays explicit as Use unavailable; no matching processes in sampled computers says No processes running for this task.
The window words each figure and state in its own language (`taskResourceWords`,
`uiTaskResourceUse*`),
while the memory pressure line,
saved as English text,
keeps the same figures in English (`englishUse` in `src/core/placed/resourcePressure.ts`).
The row stays live while the record is open, including when a background job continues after the model turn ends, and changes no task status or idle clock.
The cell reads as a Use cell (`resourcesForUse`), so while it is all that asks and no crew work goes on its figure refreshes every four seconds, and every two while crew work runs or anything else reads (`docs/helper.md`, "Shared live readings").
The sampler and pressure notices are owned by `docs/helper.md`, "Running tasks’ resource use".
A separate Run cell beside Use shows each caller-declared heavy run's computer, waiting or admitted state, and declared processor and memory amounts (`docs/heavy-runs.md`).
A waiting run says what it awaits or how many runs are ahead; unavailable remote facts keep the last-known run explicitly unavailable, never completed.
A declaration is never presented as measured Use, and neither cell adds a task state or a control.

## The Now line

Now says what the crewmate is doing: its own newest doing, with that doing's age (`nowOf` in `src/shared/taskFacts.ts`; INF-554's audit, built as INF-557).
It is the newest of three things the record already holds.
The first is the crewmate's own newest row: a progress note, a report, a card, a pull request or its checks.
The second is its newest action, in the description it gave the call or the plain reading Activity writes for it.
The third is the last sentence it wrote in its session (`TaskDetail.said`), which `CrewActions.said` reads on the same pass as its actions, from the last line with words of its newest assistant line, never its thinking or a helper's sidechain.
A message the app sent the crewmate and a compaction stay in Activity and never stand as Now, so a crewmate that did nothing since reads its last doing at its true age, and a stalled crewmate looks stalled.
Before its first doing, Now is the task's own newest row but those, such as the start line; a row another task wrote is Activity's alone.
Who wrote a row is its kind, a typed fact; Now never reads a row's words to choose.
The same Now follows `working` in the thread of a crewmate's card the captain replied under, once it is newer than the captain's line, and the record's read re-reads on each of the crewmate's calls so it moves with the work (`docs/card-threads.md`, "The waiting line").

## Notes

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The task record (task-system design P0, captain decisions D2/D5/D6; spec `fm-homes/mini-default/data/fm3000-task-system-design-s1/report.md`): a task is a RECORD, not a runtime handle.
  `src/core/tasks/taskService.ts` is the ONE writer over `tasks` / `task_events` / `task_links` (migrations 17-19) - every state change commits in one transaction with the timeline event that explains it; nothing else writes those tables, and tests seed rows through `seedTask` (`src/core/tasks/seedTask.ts`), never raw SQL.
  A read of many rows (`list`, `listByStatus`, `getMany` and `listChildren` in `src/core/storage/taskRecords.ts`, and the board's `liveOrClosedSinceIds`, which reads only their ids) comes back oldest first, by `created_at` and then `seq`, sorted after reading and never by an `ORDER BY` over whole rows.
  SQLite's sorter copies every column of every row it sorts, and once that copy outgrows its cache it writes it to a temporary file, on the main thread, on every read of a long record (INF-940; `taskService.test.ts` asks SQLite for each read's plan).
  Status is `open | active | done | dropped` with `activity` (starting/running/idle/interrupted) while active and `closed_reason` once closed; the offline corpus scripts pass the column through verbatim.
  The `delivered` status and the `finish` settle mode were retired together (cards/tasks/agents P2, WI-11, migration 30 maps every historical `delivered` row to `done`): an idle crewmate with unlanded work stays `active` and resumable, shown in the Tasks panel's `working` group like any other active row (captain: "if it's finished and doesn't need me, why is it even there?"; the captain later dropped the group's own separate "to land" bucket - it's just working), until merged, landed, or discarded.
  Settling CLOSES: land -> done/landed, merge-pr -> done/merged (also when the task's current pull request, read by its number, was already merged outside the app and none of its other pull requests is open or unreadable: nothing is sent, with autonomy on or off; INF-2490), an explicitly verified external release -> done/released (`settle_task` done, why `released`, with `evidence` recorded on the timeline; commits only history calls unmerged, such as a squash merge's originals, are kept on the task's kept ref, INF-2628), verified folder work -> done/finished (done, why `finished`, with `evidence`, leaving the folder untouched), any merged pull request or commit on main -> done/merged (done, why `merged`, with `delivered_in`), each through the one close as done ("One close as done"), discard -> dropped/discarded ("One drop"), and - on a task whose deliverable is an ANSWER (Task B of the crew-posture rationalization) - the captain's choice on its own crewmate's card closes it done/answered unless the crewmate declared that card `continues` (INF-1226) or it hands the captain the task's browser (INF-1322), while putting the card away never completes the task; reading an ordinary note still reaches its author, and a marked saved answer waits for explicit Done (the one other path, captain's call C of 2026-09-24: `settle_task` done, why `answered`, closes an IDLE answer task the first mate itself declared an internal step at creation - `WorkShape.internal_step`, its judgment under its instructions, stored and honoured with no host inference - done/answered once a live task names it as its basis or waits on it through a blocks link or once its crewmate reported its answer (INF-1137), or an answer task whose crewmate reports it finished after explicit acknowledgement, never merely after putting away a marked saved answer; a verified result-handoff receipt also permits reported idle work to close under the delivery safeguards in `docs/task-graph.md`), while merge-pr and land are refused on it outright; only the worktree and branch go, the row, its timeline and the session JSONL under `crewmates/<id>` stay (captain: "we shouldn't remove the entire session JSONL altogether"; P5 scopes pruning).
  Fleet hygiene is enforced in code (interaction P0, WI-7): every close refusal is a structured `SettleRefusal` (`{ refused, task, tasks, ways, text }`, WI-12) whose runnable ways ride the settle wake as a fenced JSON block the first mate carries as effect buttons (`proceed_with_open` lets a settle bypass the children-open gate, keeping children planned); every closed status stamps `closed_at` in `patch`, a done/dropped close ALWAYS retires the worktree and branch (captain, 2026-09-22: "cleaned up period. no exceptions") - whatever never landed (uncommitted edits, tracked and untracked but not ignored, plus branch commits) is first saved as ONE commit on the hidden ref `refs/infinitary/kept/<task-id>` (`WorkspaceService.retireTaskWorktree`; outside refs/heads, never named on a surface, nothing expires it yet), git ancestry only decides whether a save is needed (it reads squash-merged work as unlanded forever), and the one exception is a save that FAILS, which keeps the tree with a feed line, until a drop of the closed task removes it ("One drop"); a task on a computer that runs work keeps its working copy there, `present` with no `worktree_dir`, and its close saves the same commit there, brings it home as a bundle and only then deletes the copy (`docs/helper.md`, "Its working copies"), and a working copy there whose task this Mac no longer records goes by the same rule, its work saved here first (`docs/helper.md`, "Leftovers"); boot hygiene applies the same rule to closed rows still holding a tree and to directories under `userData/worktrees` no record explains; the first mate's own discard of unlanded work is refused without `confirm` (its ways: discard anyway, or land/merge instead only on work that has a merge, a change that is not a review, which the merge's last look reads too, `hasMerge`; `settleRefusals.discardWays.bounded.test.ts` checks every task shape under every delivery), while the captain's confirmed Discard beside Merge saves the work and drops the task so Start again can restore it, a crewmate's merge card is one `merge` effect the host labels by the repository's posture, with a danger `settle discard` beside a merge that closes the task (INF-2744) - and never a keep button (closing the card is the keep; cards/tasks/agents P1), commissioning installs pnpm dependencies before the first turn (`WorkspaceService.installDependencies`, a timeline note; through `corepack pnpm`, at the `packageManager` version, when the search path holds corepack and no pnpm, and failing as "pnpm not found" when it holds neither, `pnpmCommand.ts`), and `reconcileFleetHygiene` at boot deletes every leftover task branch (marked as a task's, or named `fm/task-*`) no live task explains, each saved on its task's kept ref first, saying nothing about one that went and naming in its feed line one that could not be deleted (`leftoverBranches.ts`).
  The D-13 purge is the one control that deletes the record; a closed task's leftover files go a week after the close (`docs/task-retention.md`).
  `crew_status` and the strip list resumable records (idle/interrupted) with the report from the `outcome` column, so a restart forgets nothing.
  Projects (`projects` table, `ProjectStore`): Scratch plus the projects the managed repositories belong to, each repository naming its one project in `repos.project_id`; a repository's own project is born in `saveNewRepo`'s transaction unless it joins an existing one, and is archived when its last repository is unregistered; keys `<KEY>-<seq>` (`deriveProjectKey`, or the key chosen when the project was added, `docs/fleet.md` "Choosing a task key") are the conversational handle from P3 on.
- The task protocol (task-system P3, `docs/ui-plugins.md` "The read catalog"; design section 9): `src/shared/tasks.ts` is the wire surface (board, detail, project views), `inf:tasks:board` / `inf:tasks:detail` / `inf:projects:list` the reads, `inf:tasks` and `inf:tasks:delta` the pushes, `task_changed` / `task_event` the two FmEvents, `tasks.board` / `tasks.detail` / `projects.list` the catalog entries.
  ONE seam feeds all of it: every `TaskService` write goes through its writer's `write()` (`TaskWriter`, `src/core/tasks/taskWriter.ts`), whose outermost transaction bumps `task_board.seq` (migration 20, one row) in the same commit and notifies `onChange` listeners only AFTER the commit; `src/core/tasks/taskProtocol.ts` turns each change into the FmEvents through `broadcastEvent` and one coalesced (40 ms) board push built from task records and the shown card projection and sent on a later turn than its build, whole on `inf:tasks` first and after rows vanish and as what changed on `inf:tasks:delta` otherwise, so a pushed board, folded, always equals a fresh read (`taskProtocol.push.test.ts` pins it).
  A nested write is one change with one seq; a no-op write bumps nothing; a refused write notifies nothing.
  The board is the LIVE set (open/active, closed within `BOARD_RECENT_MS`, plus shown rows' parents; links only across shown rows), plus every pinned task whatever its age, which lists in Tasks' Pinned alone and brings no old closed parent with it (INF-3127); all other history is `tasks.detail`, one task at a time.
  Building it reads only those rows, the rows at the other ends of their links and their children's counts, never the older closed history, since every crew event pushes it and a long record is mostly that history (INF-703; `taskProtocol.cache.test.ts` counts the rows read).
  Between pushes the board keeps what its last build read (`BoardCache` in `boardCache.ts`, the row cache of INF-2078): one change rebuilds only the rows it reached - the rows the writer touched, the rows at the other ends of their edges (a blocker, what it blocks, a filing's origin, a dropped row's carrier), their parents and every parent above those, whose whole-tree counts (`children.tree`, `TaskService.treeCounts`) read them, the active rows whose standing waits name them, and any row whose card facts moved or that was worded in another language - then each parent above a rebuilt row reads its shown parts' views again, and a parent whose parts' status word moved takes a new view with no rebuild (INF-6805's plan, piece 2); every other row keeps the view it had, the same object, so a change costs the rows it reached and not the board.
  The records and links it holds stay indexed by the task they touch (`GraphIndex` in `graphIndex.ts`), in the store's own order, and each project's counts by what each row adds (`ProjectCounts`); an update reads every shown row's record only when a write, the clock or a minimized card can have moved which rows are shown, or when every row's live facts are read again (INF-15077, `boardCache.property.test.ts` holds the kept board, and a window's folded from the pushes, to a build from nothing through random orders of changes).
  Each shown row shares its incoming links with its posture and start checks in the current read projection, in the same order as `TaskGraph.linksTo` even when links share a timestamp.
  The link read brings back the key, status, activity, parent and dates of a closed blocker outside the board, so its wait needs no task payload.
  A row also needed as a link target still gets its record.
  The cache keeps each closed record lean (`boardRecords.ts`): without its brief, spawn intent, final report, change stories, live validation, check repair record and closing policies, which no board read draws and which made up most of what a long record's week of closed work held at rest; a reader that asks for one of those fields gets it from the saved record, never blank, and a read projection never serves a lean row as the record (`TaskService.readProjection`).
  A live row stays whole, since the kept copy holds every live record already (`boardRecords.property.test.ts` checks both against the whole records).
  A touched row closed before the board's window that no shown row holds is ruled out from the record its write left, with no read, so closed history written since the last push costs the update nothing (the scale check, `tests/scale-check.test.ts`).
  A rebuilt row is still derived from SQLite and the live host facts at that read; a host fact that moved with no row written (`TaskService.invalidatePresentation`, carried as `TaskChange.presentation`) has every shown row's live facts read again and the rows they moved on rebuilt, except one from the cards or a computer's load: its update reads again only the closed rows still holding a computer move, and the presentation pass a quarter second later republishes the live rows whose live facts moved, while the card facts on rows move in the update itself (`presentationForPass`, INF-12309); a purge or an import rebuilds from nothing; `taskProtocol.cache.test.ts` pins the kept board against a build from nothing after every shape of write, `boardPresentationPass.test.ts` once the pass has run after every order of up to three card, load, project and write changes, and the rows read and views built per change against a board four times the size.
  A push that builds the board from nothing (the first, or the one after a purge or an import) runs its parts on separate turns of the main process, so other work runs between them (INF-3453).
  The parts are the rows the board shows, their links, the tasks at the other end of those, what else joins them, and their views.
  It reads those rows and tasks, and builds the views, a page of `BOARD_PAGE_ROWS` (50) at a time, each page on its own turn: it reads the rows' ids first, oldest first, then a page of rows by id.
  One part holding a long record's whole week, thousands of rows and tens of megabytes of saved words, keeps the main thread past the freeze line on a slower Mac (INF-9305).
  Rows written meanwhile reach the pushed board as any change does.
  A presentation pass republishes the live rows whose facts moved since the last pass,
  at the start every live row;
  the board views again only the rows it already viewed with other facts than the pass read,
  since a republish writes no row.
  A row a build in parts has not viewed yet reads its facts as it is viewed.
  Viewing every republished row again held the main thread past the freeze line at the start of a long record on hosted Linux,
  when the pass came during the build (INF-15928) and when it came just after it on a slower machine (`taskProtocol.push.test.ts`).
  A window's, a phone's or a command's read (`inf:tasks:board`, `TaskProtocol.boardRead`) that comes before the last part waits for it.
  One that finds no board starts this build itself and answers once it is in, pushing nothing unless a push was asked for meanwhile.
  One read finishing the parts at once held the main thread 340 ms at the start of a long record on hosted Linux (INF-15928).
  A read of the projects with their counts waits the same way (`inf:projects:list`, `TaskProtocol.projectsRead`).
  A read inside the core that cannot wait,
  a phone push's widget facts and the stalled batches look,
  reads a board only once it is built (`TaskProtocol.builtBoard`):
  before that it gets none and starts the build if none runs,
  so the push goes without the widget's facts and the look reads no rows,
  since finishing the parts at once took about 0.6 s of the main thread at the start of a long record in memory and about 3 s with a cold file cache (INF-17647,
  `taskProtocol.push.test.ts`).
  Such a read of a board already built is answered on a turn of its own too, past the next due timers and once any push built before it is sent, since an answer built and written on the turn of the work that ran before it was heard made one stall of the two (`docs/freeze-recorder.md`, `taskProtocol.push.test.ts`).
  A record's `tasks.detail` reads the same way: the record, the rows its concerning events, standing waits and gate's card name, its parts and every row beneath them, of which it views only the open work and the finished rows on the way to it, since a finished row at any depth passes up the open work under it (INF-13436), the rows at the other ends of their links, and one row on its own for any other task its Activity names, never the whole history, since each open of the Info tab reads it several times (INF-939).
  A window's or a phone's read of a record (`inf:tasks:detail`,
  `TaskProtocol.detailRead`) runs over the main thread's turns,
  giving each back after about 8 ms (`src/core/turnParts.ts`),
  since a long record's first read after a start took up to 1.5 seconds on one turn:
  its session files are read first,
  then the record.
  A task that changes meanwhile leaves an answer part from before it and part from after,
  so the record is read again,
  and a third time that this happens it is read at once,
  from what is by then in memory (`atOneMoment`,
  which an agent's read of a timeline shares);
  every answer is the record at one moment (`src/core/tasks/detailRead.bounded.test.ts`).
  Each of those reads runs through a statement compiled once per database (`prepared`, `src/core/storage/statements.ts`), as the ready sweep's open-work queries do (`TaskStore.listReady`, `listAwaitingApproval` and `listDeadBlocked`): every open record, panel and phone reads `tasks.detail` again at each board push that moves a row it names, and compiling its statements again took a fifth to three fifths of each read (outside issue #2091, `src/core/core.repeatReads.test.ts`).
  The one exception is the Tasks filter:
  typed text also asks `inf:tasks:search` / `tasks.search` (`TaskProtocol.search`) for closed work older than the window,
  for dropped work,
  and for questions,
  decisions and operations closed within the window (the panel never lists those),
  found by words anywhere in its record ("The window's search of earlier work" below),
  at most 50,
  empty text finding nothing,
  with the graph read around the found rows alone;
  the panel paints them as an `earlier` group and a row opens the record through `tasks.detail` like any row.
  That search finds its matches in the record process below (`selectClosedTasks`),
  which returns only their ids and where each matched,
  and the main process composes views for those rows alone;
  a key a panel looks up is one such search,
  so a burst of lookups never walks the closed history on the main thread,
  where it would stall the window (`docs/freeze-recorder.md`).
  A host with no record process reads the same selection in its own process.
  A task key the window draws (`src/renderer/src/cards/taskLinks.ts`) is not such a search: every key the board does not list goes, with the other keys of the same turn, in one `inf:tasks:keys` / `tasks.keys` request (`TaskProtocol.byKeys`), which seeks the key index and answers live work and work closed at any age, this week's included, so a card naming many earlier tasks never reads the closed history once per key (INF-3896).
  Every task search - the filter's board rows, this search, the task board's Find (`docs/task-board.md`) and the `tasks` query's `text` - compares through `foldForSearch` (`src/shared/searchText.ts`): lowercase, with a curly apostrophe or quote read as the plain one a keyboard types, so `what's new` finds `What’s new in …`.
  The agents' `tasks` list and text search use the record process (`src/core/recordReads/`) too,
  which reads on a read-only connection:
  SQLite seeks the requested status partitions and filters project,
  parent,
  side effect,
  title and goal before returning compact matching metadata.
  That process orders the matches and returns only the requested page of ids, its total and an explicitly requested snapshot order; the main process composes full records only for that page.
  The first mate's card search (`searchCards`, `src/core/storage/cardSearch.ts`) reads there too, 2,000 cards a read, and the main process keeps the newest matches of all the reads: a card's title sits beside its long body, so a record not yet in the system's cache takes seconds to read through, and one read that long would hold back the starts and searches waiting behind it and could pass the process's answer limit.
  A `text` search then ranks words found across each task's record after those title and goal matches ("Searching the record by its words" below).
  The record process starts on the first read and goes once it has had nothing to read for a minute (`RECORD_READER_TIMEOUTS.idleMs`),
  so an app at rest holds no memory for it,
  and while the word index has work its steps keep it running;
  the next read starts it again and waits for it to start and open the record.
  A start reads there first what the merge question reads for every kept approval that asks it (`RecordReader.mergeQuestion`,
  through the stores the question itself reads with),
  so the main process then finds those pages in the system's file cache,
  which holds none of them after the computer itself restarts (`docs/delivery-rigor.md`,
  "A kept merge approval").
  The pass over closed tasks' leftover files reads there what live work holds (`RecordReader.retentionHolds`, `docs/task-retention.md`).
  It is handed one read at a time,
  crewmates' starts waiting together counting as one,
  and each has `RECORD_READER_TIMEOUTS.answerMs` (10 seconds) from when the process starts on it:
  SQLite runs a read to its end,
  so a read past its limit is stopped by ending the process,
  that read alone is refused,
  and the reads still waiting go to a new process (INF-17287).
  Starts and other reads take turns, so a crewmate's start waits for at most one other read and a search for at most one round of starts beyond the read already running.
  A list or a review window finds its tasks in the `tasks_selection` index,
  never in the tasks' own rows,
  whose scattered pages took 3 to 8 seconds to read from a long record not yet in the system's cache;
  a text search still reads the titles and goals of the rows it compares,
  and a list of one project without a window still reads that project's rows.
  By-key reads,
  saved-id pages and project lists retain their existing owners and do not scan the task record;
  a by-key read's slow parts are read ahead in this process ("What a by-key read reads ahead").
  Flags (`blocked`, `held`, `needsYou`, `ready`) and `waitingCardId` are derived on read from links, gates and the open card stack.
  The feed is a VIEW since P3: `inf:feed:recent` merges `task_events` (feed=1, line authored by `src/core/tasks/taskFeed.ts` from event + record, keyed by `taskKey`) with the task-less `activity_events`; `feedLineFrom` no longer authors the task-bound runtime events (`task_started`, `task_report`, `task_landed`, `task_finished`, a crewmate's `turn_failed` - those FmEvents still flow for the character, Observe and the strip), and `broadcastEvent` never persists a `task_event` line (it already lives in the timeline).
  The `task_event` FmEvent's `text` is the feed line when `feed` is true, else the timeline text.
  A drop the first mate made carries its closing sentence in the close's data, and its line reads `Dropped:` and that sentence (INF-547; `docs/card-authoring.md`, "Work that closed without the captain's click").
  The two pinned surfaces moved: `window.infinitary` gained `tasks` and `projects` (`phase0-guardrails.spec.ts`); the self-map's channel and event lists are read from the contract itself.

### By-key closing resolution

A single `tasks` lookup includes `resolution` alongside the report/newest card: closing action, submitted answers, resolved time and stored card, plus an exact `offer` when interaction capture recorded it.
Both the first mate and crewmates read the same fields; the first mate's overview says each fact once ("The first mate's overview" below).
The query view omits a closing card or offer body only when it is identical to the newest `card` body.
Its action, submitted answers and other closing metadata remain in `resolution`; a differing historical body stays there too.
The stored resolution is unchanged, and `taskResolutionBody` reads a closing body from its own field or the identical newest body.
A by-key read is an overview (INF-8684 fix 3): it keeps every field of 1,000 characters or fewer (`TASK_OVERVIEW_FIELD_CHARACTERS`) and names each longer one, whether that field is its own text or JSON, and that field's length, under a note that each is one field read away.
It keeps `resolution`, the captain's closing choice and answers, and `plan_parts` at any length while the read fits, so a non-default answer is never hidden behind a name (INF-439).
A closing body that `resolution` holds itself reads there as its words (`closingWords`, `src/core/pi/taskClosingWords.ts`), since its markup was most of what a closed task's read cost (INF-17284); the choice, the answers and every other part stay as saved.
The index then also names `resolution` with its whole size and says that field read gives the markup.
A card body identical to the offer's is not repeated there, and the index says so; a body of drawings alone, whose words are empty, stays markup.
A reader's body has its words taken from between its marks and marked again with the same fence (`servedBodyWords`).
When the closing offer's body is the newest card, so `resolution.offer` carries none, the overview keeps `card_words`, that offer's words, at any length while the read fits, and names `card` as the offer's markup, so a reader acting on the captain's choice has what they chose from.
A crewmate's read of a record with no longer field and no closing body in markup keeps the original heading and indented JSON byte for byte.
It does not compress and does not cut unique content.

The first mate's overview (`shortOverview`, `src/core/pi/shortOverview.ts`) says each fact once, since the first mate reads hundreds a day and acts on most of them in the same turn.
It is the same JSON with one field a line and no indentation,
and every field in it is as the record has it,
or named with the `field` read that gives it whole,
or empty and left out;
`first_tag` stays when it is null,
which says no tag holds the commit.
Each time lane of a minute or more reads on one line (`working 3h05m, checks 12m`), and each policy reads as its value, with the direction behind it when there is one.
`sessions`, `evidence_folder` and `computer` are only named, and so is `card` beside its `card_words`; when that card is the closing offer's body, its line says so.
In `resolution`,
the choice,
the answers and the closing body's words stay whole;
what the closing card repeats of its offer is said in the offer alone,
a risk assessment reads as its levels,
and picture files,
digests and the app's own ids are left to the field read.
A decision whose answers are the closing ones says `in resolution` for them.
A crewmate's command reads the full row and shapes it itself (`docs/axi-commands.md`), so only the first mate's tool asks for this form (`createTasksQueryTool`).

It also carries `card_words`, the newest card's words without its markup (`cardWords`), beside `card`, its markup; for an unsafe data reader the words are taken from the saved body before its marks go around them (`servedNewestWords`).
`timeline` and `reports` are histories: read with no offset, each answers whole entries, newest first (`renderTaskEntries`, `src/core/pi/taskEntryPages.ts`).
With `limit` N it gives the N newest entries,
fewer where they pass a page;
with none,
as many of the newest as keep the answer within 8,000 characters (`TASK_ENTRIES_DEFAULT_CHARACTERS`),
both as the tool gives it and as a shell prints it,
and always at least the newest one.
While older entries remain, the answer ends with the `next` that continues it, which reads the same copy, so an entry that arrives between pages is neither skipped nor shown twice; the four newest copies are kept, and a `next` whose copy is gone says to read again from the first page.
An entry too long for a page keeps its short parts and names each long one with its size and the character offset that reads it, on the first page and on every older one.
Any other field, and a history read with an offset, is read from a 1-based character offset, oldest first.
A history's `limit` beside offset 1 is the limit alone; beside a later offset it is refused, since the two count from opposite ends.
The answer's nextOffset continues that field, and none ends it.
A page of a list measures each entry once and writes only its own,
over the main thread's turns,
and reads character for character as the whole list's JSON would (`src/core/pi/listJson.ts`,
`listJson.bounded.test.ts`).
A list never pages by field:
its rows carry only key,
status,
title,
waiting line,
hold (a time the first mate set,
`docs/task-graph.md`,
"Context block"),
closing reason,
on a list by marker the markers that found it (`matching_markers`),
and on a text search where it matched (`match`) (`taskListRow`,
`src/shared/taskListRow.ts`,
INF-9156;
"Searching the record by its words").
Each page fits the same 50,000-character band, in characters and in UTF-8 bytes, so the client does not replace it with a saved file.
The first mate's 100,000-token cap stays the outer limit and is not this band.
Distinct historical reports and differing closing card and offer bodies remain whole, alongside every event id, answer, action and other metadata.
This is a paged presentation of the query, not a storage change or a change to authorization.
Lists omit this material.
This is evidence, not authorization interpreted by the host.
The shared `HANDOFF` contract owns that agent judgment.
Basis briefs hand over the matching offer as a file they name and quote the answers alongside full report and thread history.

A missing basis on an existing successor can be repaired with `update_task basis` before a separate `start_now` call.
Only open work that has never started can change its basis; unknown/self references are refused.
This edits grounding, not permission or dependencies, and preserves the rest of its work shape.
A by-key read exposes the basis reference; a list row does not.

A model the captain names for a filed task is `update_task override_model_id` (contract v4.46, FI3-436): `TaskService.updateFields` stores it as the shape's `override_model_id` on open work no crewmate holds - a row a failed start returned to the queue included - recomputes `difficulty` from the shape, and an empty value clears it.
Combined with `start_now` it is an edit that applies before the start, so the same row - its key, parent and links - routes on the named model (R0); the start runs behind the tool's answer, and, as for a new spawn, the first mate's `queued-started` wake follows only when another model took it or none is recorded, while the crew list names the model it runs on (`docs/routing.md`).
Before it, a model could be chosen only on a new spawn, so a filed task was dropped and replaced.
A model or basis named or cleared while a queued task starts decides that start (INF-83).
The classifier's verdict is stamped on the row as it stands when the classifier answers, so the edit stays and the tier is computed from it.
A start whose model or basis moved while it waited on a computer, to place the task or to route it, starts over from the record as it now stands.
Once the start claims the row it is no longer open work, so a basis is refused in words, and a named model moves the task instead.

## Searching the record by its words

The `tasks` query's `text`, for the first mate and every crewmate, finds earlier work by words anywhere in its record, not only its title and goal.
It reads seven sources from the record's own rows:
the title and goal,
reports,
card bodies as words (`cardWords`,
drawings left out;
the newest body and a closing offer's body when it differs),
card answers (option labels and written-in words),
the captain's messages attached to the task (`captain_asks`) and thread replies (`card_messages`).
A part other than the title and goal is read up to its first 50,000 characters (`TASK_SEARCH_PART_MAX_CHARS`):
a few cards hold megabytes of pasted logs,
and indexing one whole took a third of a second,
which a search or a crewmate's start in the record process would wait for;
a card body's cut moves back out of an entity,
so no half entity is read as words.
Words past the cut are not found by the word search; the title and goal match still reads the whole text, and a by-key read serves the whole part.

The words live in one FTS5 index,
`task_search`,
in a file of its own beside the record's (`task-search.db`,
`TASK_SEARCH_FILE`),
which keeps no copy of the text (`contentless_delete`):
one row per part,
with its task,
source and reference in `task_search_parts` (`src/core/storage/taskSearchIndex.ts`).
It tokenizes with `porter unicode61`,
quotes and diacritics folded as `foldForSearch` folds them;
`#` stays with the number after it and the bare number is indexed beside it,
so `#878` finds only the pull request while `878` finds both;
each Chinese or Japanese character is its own token,
so a typed word matches as a phrase inside a longer run (`src/core/storage/taskSearchWords.ts`).

The index is not in the record's file because of what a commit there costs:
a commit by any connection but the main process's makes that process drop every copy it keeps of the record ("The kept copy") and build it again on the main thread.
The first fill commits thousands of times,
and with the index in the record's file the freeze journey met stalls of up to 279 ms while it ran,
against 178 ms without it (`docs/freeze-recorder.md`,
"Before a change merges").
SQLite tells a connection that another one committed to a file,
never which one or what it wrote,
so the copies cannot tell the index's commits from others in the same file.

The index has one writer,
`TaskSearchIndex`,
and in the app it writes from the record process,
on a connection of its own beside that process's read-only one (`src/core/recordReads/recordProcess.ts`),
so the main thread never runs an index step.
That connection reads the record's file and writes only the index's,
so it never holds the record's write lock and the main process's writes never wait for it.
Each connection that uses the index attaches its file as `words` (`attachTaskSearch`).
A host with no record process writes the index in its own process.
Triggers on the record's own tables only queue the changed row's kind and id in the record's `task_search_queue`,
each under a number no later change takes,
and a row changed again moves to the queue's end.
The writer reads each queued part again from its rows,
replaces the index rows whose task or words changed,
and keeps the last number it took in its own file,
so every write,
erase and import reaches it the same way and the index holds what one rebuilt from the record holds once the queue is taken in.
A step reads the record as it stood at one moment;
a change after that has a later number and waits for the next step.
The main process deletes the changes taken in once more than 50 of them stand (`TaskSearchIndex.prune`).
The purge,
on the main process,
starts the index over in its own write (`startOver`) and empties it as soon as that is committed (`clear`).

The file holds nothing the record does not,
so losing it costs one more fill.
The record names the index that is its own (`task_search_record.generation`) and the last queued change it deleted (`pruned`),
and as the index opens,
one of another record,
one beside a record put back from an older copy,
or one that lost its last writes is emptied and fills again (`TaskSearchIndex.ofThisRecord`).
A missing file is made again as it opens.
Damage shows only on the page a read or write reaches,
so whichever meets it marks the file by taking the version off its first page (`noteTaskSearchDamage`),
the background stops stepping,
searches go on with the key,
title and goal finds,
and the main process's next start,
before the record process opens the file,
deletes it and makes it again (`openTaskSearchIndex`).
No state of this file stops a start or a purge:
a purge that cannot empty it leaves it under the record's old generation,
which the next start empties,
and no search serves its words meanwhile,
since each find is joined to a task of the record.
A home move,
a copy on another computer and a development copy leave it behind,
and a record set aside once the first mate moved away takes it along (`setAsideRecord`).

A search first takes in the queued changes in the record process, before that batch's read (`catchUpForSearch`):
all of them up to 50 (`TASK_SEARCH_WAITING_ROWS`),
and one step's worth while the index still fills.
Once the index is full,
the background leaves a queue of 50 or fewer for that search,
so a few new reports or cards never start the record process.
A longer queue is taken in within a second.
Once a second the main process looks at the queue,
the fill's cursor and the drift (`TaskSearchIndex.hasWork`),
and only when one has work does it ask the record process for a step (`RecordReader.indexStep`),
so an index with nothing to do never starts that process.
Each step bounds the words it writes to about 25,000 characters (`TASK_SEARCH_STEP_MAX_CHARS`):
a fill step stops after the part that passes the bound and leaves the rest of that task's parts for later (`task_search_later`),
and a catch-up,
a search's among them,
stops after the change that passes it;
the next steps take in the rest.
While more is left,
the index rests after each step for as long as the step took,
at most a second (`scheduleTaskSearchIndex`),
so a fill leaves the record process half its time for the reads it answers.
A failed catch-up or word search is logged once, and the search answers the key and the title and goal finds alone.
FTS5 never lowers the row and word totals bm25 ranks by when a row is deleted,
so the ranking drifts from a fresh build's as parts are rewritten;
once the rows written since the index was last emptied pass the rows it holds by half (`TASK_SEARCH_REFILL_SHARE`),
it empties and fills again from the record,
and meanwhile a task not yet filled again is found only by its title and goal.
A first start,
or a record whose triggers are missing,
fills the index from the record a few tasks a step (`scheduleTaskSearchIndex`),
behind a cursor on the tasks' row order;
a task past the cursor is not yet searched by its words,
and today's title and goal search answers meanwhile.

The search runs in the record process, on its read-only connection, with the list's filters (project, status, parent, `side_effect`).
Stop words are dropped, at most 16 words are kept, and a quoted phrase stays whole (`searchPhrases`).
The answer's order:

1. A typed key.
2. Every task whose title or goal holds the text, in the order the list gives them, so no search loses a find it had before.
3. Tasks holding every word,
   by their best part's bm25 score for a single word times its source's weight:
   title and goal 4,
   card answers and the captain's messages 3,
   reports 2,
   card bodies and thread replies 1.
4. Tasks holding fewer of the words.
5. At a tie, newer first, then key.

The same index and words give the same order on every search; a refill may rank otherwise.

A page holds the title and goal matches up to the limit, then word matches until it holds 10 rows; later pages follow the kept order (`selectTasks`, `matchTasks`).
A page may hold fewer rows than that:
it ends at the last whole row within 8,000 bytes (`SEARCH_PAGE_BYTES`,
`src/core/pi/listPages.ts`),
so no runtime cuts its middle,
or,
when the caller names a `limit` past the default 30,
within both the 50,000-character band every list keeps and the 30,000 characters a crewmate's shell shows whole once the command shapes the page (`tasksListPrintsWhole`),
and `next` starts at the first row not shown.
A search inside a review window keeps that window's page size instead (`docs/axi-commands.md`, "Reading a review window").
Each row keeps its compact fields and adds `match`: `in` names where it matched, `ref` the report, card or message, and outside the title a `snippet` of at most 200 characters around the first match.
A search serves only words the task's by-key read serves,
and the words of a data reader (`unsafe_data_reader`),
or words saved marked as a reader's,
keep their reader-data fence in the snippet (`src/core/orchestrator/readerData.ts`).
A captain's message holding a reader card's words is fenced on every task it reached, by the timeline's own rule (`askHoldsReaderWords`, `docs/agents-reach.md`, "An unsafe data reader").
`taskSearchIndex.property.test.ts` and `taskSearch.integration.test.ts` hold these rules on generated records written through the real writers.

### The window's search of earlier work

The Tasks search,
the task board's Find,
the phone's Tasks search and the `tasks.search` panel read ask `inf:tasks:search`,
which reads the same index for finished work the board does not list (`selectClosedTasks`).
Its order is the one above: a typed key, then the finished tasks whose key, title, short name or goal holds the text, newest closed first as before the index, then the ranked ones.
It answers at most 50 rows and has no next page, so tasks holding every word fill it up to that limit, and tasks holding only some of them come only until it has ten (`TASK_SEARCH_MIN_ROWS`).
The views keep that order.
Live rows, and work done this week, are the board's: a view narrows them by key and title alone.

Each row carries `match` (`foundTaskViewSchema`): the place, its id where it has one, and a snippet.
A view draws one muted line from it,
such as `In a report · …Columnar parquet came out`,
in the words of `taskMatchLine` (`src/shared/taskMatch.ts`),
which the panels,
the board and both phones say alike.
A match in the key or title draws no line, since the row shows both already.
When a title holds only some of the typed words, the row names its best part outside the title instead.
The snippet is on one line and starts at most 16 characters before the match, never on an earlier line of the part, so a narrow row still shows the matched word.
An unsafe data reader's words come without the fence an agent's list keeps, as the record itself shows them to the captain.

## Moving a started task to another provider

A started task moves to another provider in place (INF-849): it keeps its key, branch, working copy, record, pull request and waiting messages, and only its model, account and sometimes its conversation change.
Two things ask for it, and both run `TaskMoves.requestMove`.
The crewmate sign-in card's default, "Move to" the app's pick, is the captain's: the router evaluates the task's own shape with the failed provider left out (`withoutProvider`, `docs/routing.md`), and the card offers it only when a model serves; otherwise the card keeps only Open settings.
The button names that model by its Settings name (`ModelSlots.nameOf`), the model the task would run on.
The move the first mate asks for a task its provider kept refusing (`update_task unstick move`) falls back to another model of the same provider when no other provider can take it (`docs/inbox.md`,
"Stuck at its provider").
A task whose brief carries the captain's pictures is offered only a model that reads them (`docs/routing.md`, "Pictures").
Its `move-task` effect names the task, the provider it moves off and the model offered, so a card left up after another move, or after the app's pick changed, refuses in a feed line rather than move somewhere the card did not name.
`update_task override_model_id` on started work is the first mate's, on the captain's words: the router pins the named model as R0 does, and a model that cannot serve is refused as text.
The captain's words may name the model or describe it, such as a stronger one, a cheaper one or another provider's; for a described one the first mate picks from its context's models by level.
A rejected result is not such a switch: it gets a fresh try on a stronger model (`escalate_from`, `docs/delivery-rigor.md`).
`update_task unstick move` is the first mate's own answer to a task stuck at its provider, or held after the app stopped under its turn twice (`docs/inbox.md`, "Stuck at its provider" and "A turn the app stops under twice"): the app's pick with the refusing provider left out, as the sign-in card's Move, never a model the first mate names.
On a task whose lane a spent allowance holds, it is a carry-on move instead ("Carrying on at the same level" below).
With `refusal`, the provider's words the first mate read in the task's report, `unstick move` takes any started task, stuck or not, and first holds the refusing account, so no new crew work starts there and crew work already on it waits, except the account the first mate runs on (`docs/inbox.md`, "A refusal in a crewmate's report").
A crewmate mid-turn moves once that turn ends; a turn is never cut short ("Switching a started task to another model" below).
The move prepares a routing preview and selects the account (`selectForSpawn`) before committing the routing decision.
After checking that the task is still active and its turn idle, it commits the routing decision with who asked, lets go of the old session, and writes the record's model and account with one timeline row and feed line naming who moved it (`TaskService.placement.recordMove`).
The sign-in card comes down while the task's other cards stay up with their unsent picks, which is why a crewmate asked under its card for another model leaves that card up (`docs/card-threads.md`); the lane's waiting rows are due at once with their spent attempts given back (`InboxStore.movedProvider`), and the task reopens in the same working copy.
Between two Pi providers the same conversation resumes on the new model.
To or from Claude, the new backend cannot reopen the conversation, so a new one starts and is told it moved (`CrewmateRestart` `moved`), with the brief and the earlier transcript's path, as an unopenable one is.
A task on a computer that runs work moves the same way among that computer's own sign-ins, never this Mac's (`docs/helper.md`, "A task's model"): the router evaluates it with that computer's pool (`CrewMachines.served`), no account of this Mac's is selected or recorded, and it reopens there bound to that computer's account that lists the new model.
That computer must be in reach, since its conversation reopens there: out of reach, the move is refused in words and nothing changes, and a computer that has not said what it serves has no other model to offer.
Every move of a review routes it away from its builder's provider by rule R9, as its start did, except a switch to a named model, which keeps rule R0 (`docs/routing.md`, "Which model reviews").

### Carrying on at the same level

A carry-on move (`MoveAsk.carryOn`) carries started work whose allowance ran out on at its own level where it runs, names no model or level of its own, and leaves the task's shape as it was.
It tries two ways in order.
First, another account of the provider its newest routing row chose, serving that model now with room and allowed the task's project by its Use on, takes it on the same model and conversation (`AccountSelector.runOutTarget` on the selector of the computer the account lives on, then `TaskMoves.switchAccount`, as "Moving work between Claude accounts" in `docs/claude-client.md` moves Claude work).
That switch is the asker's, so its Activity line names whoever asked and no provider, and it answers a crash hold as any move asked for the task does.
Otherwise it routes the task's own shape among the sign-ins where it runs, passing over a spent allowance as any start does, and moves as above to the model that routing picks.
Neither way takes a model on an account that holds it:
the first passes over that account,
and the second passes over a model no other account has room for (`AccountSelector.onlyHeld`;
`docs/quota.md`,
"A hold on one model").
It never serves below the level the task's newest routing row served:
when the pick sits at a lower level,
or nothing serves,
it is refused in words naming that level and when the task's spent allowance resets (`CrewFacts.spentHold`),
or that the reset is not known,
and nothing changes.
Its routing row's reasons say it was moved to carry on at its level.
Asked while the crewmate's turn runs, it waits on the record with `carryOn` on its `model_switch`, so a quit keeps it, and at the turn's end, or before the task opens again after a quit, it tries both ways in the same order: an account switch that is refused or finds no account then routes.
The first mate asks for one with `update_task unstick move` on a started task whose lane a spent allowance holds,
on its whole account or on its one model there (`docs/inbox.md`,
"A lane on a withheld account").
`TaskMoves.planCarryOn` reads the same two ways in the same order and changes nothing: it names the model the spent allowance's wake offers.
The allowance it moves off,
its provider,
reset,
and the model or model group it covers (`SpentHold`),
is read when the move is asked,
waits with it as `ranOut`,
and is saved as a fact in the lines of the ask and the move,
so the record says why the task moved after the allowance is back (`spentMoveLine`).

### Switching a started task to another model

A person's words say switch for a model and move for a computer.
A switch names a model or a Difficulty level (`MoveAsk.model`, `MoveAsk.level`; `TaskMoves.planMove`): a level routes the task's own shape at that level, with the app's pick in it, as rule R11 does, and On demand as a premium ask (R1a).
The switch keeps that choice on the task's shape in the same write as the record's model, so a later repair or reopen routes the same way: a named model as `override_model_id`, On demand as `premium_ask`, another level as `level_ask`, each clearing the other two (`TaskService.placement.recordMove`'s `choice`).
A move with neither, such as the sign-in card's Move, leaves the shape as it was.
An escalation floor (R1b) still goes ahead of a `level_ask`, as it goes ahead of the first mate's intelligence.

A switch asked while the crewmate's turn runs waits on the record as the shape's `model_switch` (`modelSwitchSchema` in `src/shared/modelSwitch.ts`), written only by the host beside `computer_move`: who asked, the model or level asked, the model the router picked, the model it runs on now, and when.
It writes one Activity line naming who asked and what it switches to, never a feed line or a phone alert (`TaskService.placement.setModelSwitch`).
Each of its lines, and the line of the switch itself, is saved as a fact in the catalog, worded in the reader's language (docs/i18n.md, "Saved facts").
A new ask replaces a waiting one with its own line; an ask for the model the task runs on ends it, as Keep does.
At the turn's end the crew runs it once (`CrewTurns.afterTurn`, `TaskMoves.runWaitingSwitch`), clears it in the same write as the new model, and writes one Activity and feed line naming who switched it from which model to which, with the new model's provider only when the switch changes it.
A quit leaves it on the record; at the next start, the task's first reopen runs it before the interrupted turn goes on (`CrewSessions.resumeTask`), so the turn resumes on the new model.
A switch that meets a turn begun again while it was being planned goes back to waiting, never cutting that turn short.

The record's footer shows a waiting switch on its own line, under the slots and beside what a move to another computer says (`ModelSwitchLine` in `src/renderer/src/cards/RecordModelSwitch.tsx`, from the task view's `modelSwitch`): "Switching to <pick> when this turn ends. <running> keeps working until then."
Its two buttons are Tab stops in the footer's order.
Switch now (`inf:task:switch-model` with "now", `TaskMoves.switchModel`) is the Crewmate tab's Stop (`CrewSteer.interruptFromCrewmateTab`, `docs/task-card-tabs.md`): the turn ends at the backend's next step, and the switch runs at that turn's end.
Unlike the Stop, it keeps a merge approval the captain already gave, and the work carries on: once the task reopens on the new model, it takes what waits on its lane, or else a turn that carries on from where its record shows it stands (`CrewTurns.carryOn`, as a conversation renewed for its context does).
With no turn running, the switch runs at once and the work carries on the same way.
A lane something holds (a cost limit, an update, a computer out of reach; `CrewFacts.laneHeld`) still switches, but starts no turn: once the hold ends, the task waits for its next message, as after a quit below.
The carry-on is kept only in memory: a quit between the stop and the reopen loses nothing saved, but the task waits idle for its next message or another Switch now.
Keep <running> ends the switch (`inf:task:switch-model` with null, `TaskMoves.keepModel`; a switch it asks names exactly one of a model or a level) with an Activity line naming who kept which model, and the turn goes on as it was.
While the switch runs, the line reads "Switching to <pick> now.
It picks up where the last turn stopped.", the buttons go, and the task's status reads Working, Switching model (`taskStatusOf`).
The first mate ends a waiting switch with `update_task override_model_id ""` on started work, which runs the same Keep in the first mate's name and leaves the shape's earlier choice as it was (contract revision `keep-model-switch`).
While the switch runs, the line names the router's pick once it has one; until then a level, or the sign-in card's Move, reads as another model.

A waiting switch and a waiting move to another computer combine in that order: a computer move never goes while a switch waits or runs.
At the turn's end the switch goes first, in place, ahead of a queued account switch and the computer move (`CrewTurns.afterTurn`).
The computer move names "its switch to another model ends" among what it waits for while a switch waits or runs (`ComputerMoveEligibility`), and goes at the next safe pause after it, on the new model.
A switch asked while the task crosses to another computer is refused in words, since its conversation is between computers.

### Changing a started task's effort

The first mate names a started task's effort with `update_task reasoning` (a bare change applies when the current turn ends; the model menu offers no effort list).
The edit writes the task's own effort at once, so every reopen opens at it: a model switch, an account switch, a move to another computer and the first open after a quit.
A start whose conversation has not opened yet opens at it; an edit that lands after the start read the record waits for that first turn's end.
A task with no conversation open here waits for nothing: its next open reads the record.

While the task's conversation is open at another effort, the change waits on the record as the shape's `effort_switch` (`effortSwitchSchema` in `src/shared/modelSwitch.ts`), written only by the host beside `model_switch`: who asked, the effort the conversation ran at, and the task's own effort before the first ask still waiting (`EffortSwitches` in `src/core/orchestrator/effortSwitches.ts`).
It writes one Activity line naming who asked and the effort it goes to (`TaskService.placement.setEffortSwitch`).
A new ask replaces a waiting one and keeps its effort from before; an ask for the effort the conversation runs at, after the model's cap and the Quick step (`ModelSlots.servedReasoning`), changes nothing and ends a change still waiting.
At the turn's end the crew lets the session go and reopens the same conversation on the same model and account at the new effort (`CrewTurns.afterTurn`, after a model switch, a queued account switch and a computer move, any of which would carry the change in its own reopen), then delivers what waits on its lane.
Any open that opens at the new effort spends a change still waiting, with one Activity and feed line naming who changed the effort from which level to which (`EffortSwitches.opened`), so a change beside a model switch or a computer move costs one reopen, never two.
That line carries the level the reopen opened at, which the record's reasoning reads.
A quit leaves the change on the record; the first open after it reads the new effort and spends it.
An ask that lands while a reopen opens the conversation, after that open read the record, waits too (the switch's `opening` mark, dropped once that open ends) and reopens at the next turn's end unless the open already serves it; the change that open serves is not the one it replaces, so Keep puts back the effort the open began at.
A computer that runs work reopens the conversation it holds at the new effort, since the reopen names the model and effort as a move does.
Each change of effort costs one request that reads the conversation without its prompt cache.
A rested builder's kept level (`repairLane.ts`) takes the task's own effort too (`reopenedOn`).

The record's footer shows a waiting change on its own line under a model switch's (`EffortSwitchLine` in `src/renderer/src/cards/RecordModelSwitch.tsx`, from the task view's `effortSwitch`): "Changing reasoning to <to> when this turn ends.
It works at <running> until then."
Change now (`inf:task:switch-effort` with "now") ends the turn as Switch now does, keeping a merge approval the captain gave, and the work carries on at the new effort once the conversation reopens; with no turn running it reopens at once.
Keep <running> (`inf:task:switch-effort` with null) ends the change, puts back the task's own effort from before it (a Persistent before it with its mark and its budget's start, `beforePersistent`), and writes an Activity line naming who kept which effort.
While the conversation reopens, the line reads "Changing reasoning to <to> now.
It picks up where the last turn stopped." and the buttons go.
The first mate ends a waiting change by naming the effort the conversation runs at.
A stronger-model retry still drops a named effort, as the captain chose on its own card.

### The model menu

The record's Model value opens a menu for started work that may switch (`RecordModelValue` in `src/renderer/src/cards/RecordModelMenu.tsx`), and `task.switch-model` presses it (`docs/keyboard.md`).
The task view's `modelSwitchable` says which work that is: a task with a model whose switch `TaskMoves` would not refuse at once (`modelMoveSource`); other work shows the model as words.
The menu is the record's alone: a card's model mention and the merge strip carry none.

Its first panel lists the four Difficulty levels, On demand, Hard, Normal and Simple, each with the Difficulty badge's bars, and a check on the level chosen.
Each level opens a submenu beside it (design skill RowMenu, "A submenu", `MenuCascade`): Auto first, naming the model the app would pick at that level now, then each model placed at that level in Settings, the running one tagged Running and the chosen one checked.
The models are the person's own placements (`ModelSlots.placements`), so a placed model whose provider is not signed in still shows, dimmed.
A model that cannot take the task now stays listed, dimmed, with why: its provider is not signed in or serves no account, the person's settings keep it off this task (Use on, approval mode or a reader's limits, on this computer or the one the task runs on), it is not placed, its allowance is used up, it cannot read the pictures in the task's brief, or its context is too small for the task.
The reasons are typed facts (`preferenceMissKind` in `src/core/routing/routingEngine.ts`, and `kept` from `Router.switchModels` for a served model its settings filter out), worded from the catalog in the reader's language.
The renderer reads the lists when the menu opens (`inf:task:switch-options`, `TaskMoves.switchOptions`): each level's Auto is the switch's own plan for that level (`TaskMoves.preparedMove`), so the model it names is the one a pick would switch to.
The choice checked is a waiting switch's ask, else the shape's kept choice: a named model, On demand as a premium ask, another level as `level_ask`; with none, Auto at the level the task runs at.

A pick asks the switch above as the captain: a model by name, Auto as that level, and On demand's Auto as a premium ask.
While it waits, the Model value reads `<running> → <pick>`, the Difficulty badge reads the running level's badge, dim, an arrow and the pick's level when the two differ, and the footer shows the waiting line with Switch now and Keep.
A named model's level is the strongest it is placed at, the tier routing records for a named model (R0).
Picking the item already checked only closes the menu.
A choice that routes to the running model (the Running model by name, or Auto at a level whose pick is the running model) needs no switch: the host keeps it on the shape as the captain's choice, ends a waiting switch the way Keep does, and writes one Activity line (`TaskMoves.keepChoice`); like Keep, it leaves a switch already under way alone, and the pick is refused.
A pick the host refuses shows its words under the value; the switch's lines go to the Activity tab only, as every switch's do.

## Requested crew speed

A task’s optional `override_speed` is its own explicit choice, never inherited from a parent, basis or failed attempt.
The task query names it as `crew_speed`; absent means the selected model’s current default.
Speed notes use ordinary task notes, not progress notes, so they never replace or refuse a crewmate’s saved plan.
Each note carries the typed requested, sent and provider-confirmed service with the actual model, and explains any Standard fallback.

## Requested reasoning

A reasoning effort the captain names for a task - low, medium, high, extra high, max or Persistent - is its shape's `override_reasoning`: `spawn_crewmate.shape.override_reasoning` at the start, or `update_task reasoning` on open or started work, which null clears.
It is the captain's own word for that task, never the first mate's judgment, and never inherited from a parent, basis or failed attempt; start again copies it with the task's other asks.
Its crewmate opens at it in place of the model's Settings → Models choice and the level's default, capped to what the model offers and not stepped down for Quick care (`docs/routing.md`, "Reasoning effort"); the Settings choice is unchanged.
Every reopen of a conversation reads it again, so a started task takes it at its next reopen, and one whose conversation is open reopens at it when its turn ends ("Changing a started task's effort" below).
Persistent is kept as `override_reasoning` max plus `override_persistent`, so a version without it runs Max (`docs/model-lists.md`, "Persistent"); naming it again keeps its 24-hour budget's start (`persistent_since`), and naming any other effort ends the budget.
A change between Max and Persistent reopens nothing: the conversation's next request takes it.
Finished and dropped work, and a question, decision or operation, refuse the edit in words that say which tasks take it.
The task query names it as `reasoning`; the crewmate summary shows the level the session opened at, or the level the newest reopen for a change of effort opened at, or what the newest Persistent note says the conversation runs at: Persistent, or Max once it stops.

## Placement commitments

`task_execution.placement_json` is one bounded historical commitment and its reservation state, written only through `TaskService`.
It preserves the selected computer, stable preparation order, explicit acceptance of an existing model fallback, resolved demand and at most 64 candidate explanations.
`TaskDetail.placement` exposes that snapshot, and the Runs on explanation renders its past-tense reasons and saved headroom.
A live resource refresh never writes it; task retention owns its lifetime, except that two starts clear it, so its row leaves `v_placements_v1` too and the next start commits afresh: a start the person at the chosen computer refused with Not now (`docs/helper.md`, "Automatic starts"), and a start that fails before its preparation began and returns the task to the backlog (`TaskStarts.returnStart`).
`v_placements_v1` publishes task id, commitment time, selected computer id/name, reservation state and snapshot JSON, without the private preparation origin, to a declared and granted read-only SQL query.
The snapshot is never reused as fresh scheduling evidence.

## Minimized cards in Tasks

A minimized message remains open, with its task and operational ready-decision association unchanged.
The desktop’s `presentTask` overlays the optional `minimizedCardId` for presentation only, never a gate or a task move.
`nowGroupOf` puts that task’s own row under waiting on you without an added word, even for a note on a finished task.
On active tasks, `presentTask` masks that shortcut while work continues or an associated card’s typed `answer` hold says its author owes a reply.
A ready decision, or a required captain action whose card is up or put off, still puts the row under waiting on you; a paused author keeps its honest status mark.
A merge card whose Merge the host holds behind its change sets no `minimizedCardId` (`mergeHeldOn`), since it asks nothing until Merge returns.
Masking changes only placement and its counts, not the card’s minimized state: clicking the Working row still restores its cards.
The raw board includes finished tasks while they have minimized cards, however old; the phone keeps its existing card list.
`presentBoard` gives a taskless minimized card one presentation-only row, titled by the card, never a saved task.
The task board and compact Tasks count use that same projection, and restoring or withdrawing the last minimized card removes that presentation override.
Click or Enter restores the task’s minimized cards, then `openTask` shows its waiting decision, deferred required action, newest showable card, or record, in that order.
Newest means `createdAt`, not revision time; off-stage and ended cards do not count.
A card already held by the window comes forward using the presented task, without a task detail lookup.
The record’s Cards tab labels an open minimized card Put aside, and its link brings the live card back.
A put-aside note keeps its task's row there until the captain presses the note's Done or Got it, which reads it (INF-2794); the minus never reads a note.
The record’s Show the card also brings back a minimized decision.
A task-less first mate question keeps that button beside explicit Decline, which presses the question's Decline (INF-3108): the first mate hears no to every choice and the question closes as answered.

## Live validation

A change's `delivery.liveValidation` retains scenario revisions, version-bound observations and digested selected proof, independent reviewer judgments, and separate captain permissions.
`TaskService.delivery.recordLiveValidation` and `decideLiveValidation` are the only writers; no prose parser grants proof or consent.
The merge card presents the live-validation result, evidence and limitations beside the merge decision; the captain need not open the task record to understand what was demonstrated.
The task-detail read keeps the shared Live validation verdict and counts with an open Scenario, Result and Evidence table and keyboard-openable retained files as supporting history under the Info tab's More row in the existing record frame.
More starts closed, so validation does not displace the record's overview and ordinary rows.
Delivery and timeline rows contain evidence metadata and compact references, never transcript bytes or a repeated copy of the complete validation state.
The detail reader loads only bounded retained text for presentation, never media bytes or repeated proof hashes.
Digest verification remains uncached at review and delivery gates.
Retained pictures and recording posters open the existing picture and demo viewer, with focus returning to their record control.
Only media named by that record's retained proof may open, and playback requires the captain's press.
The record frame never plays a recording itself: its opaque origin cannot load the media URL.
The contract and its review are owned by `docs/delivery-rigor.md`, "Careful live validation"; since INF-1876 no host gate reads the record, only the pull request's attestation (`docs/forge.md`, "No-mistakes' attestation").
A keyed `tasks` read includes `live_validation` and, for a reviewer, `validation_assignment`; compact lists include neither.
That agent-facing record carries proof identities and digests, not duplicate transcript bytes; the reviewer reads the verified files named in its assignment.

Proof for a different committed version remains readable, with its scenario result marked Another version rather than a current live pass.

## First tag of merged work

The change receipt keeps the resulting commit (`sha`) separately from the proposed version (`head`), even when they coincide, as on a plain Git push.
A local land, a plain Git push, a GitHub rebase and a GitLab fast-forward keep the previous default branch commit in `from` when known.
The receipt distinguishes a merge the app made at the version it sent from one it found already made or whose origin is unknown.
Only the first counts for project files (`approved`); `by` names a captain click, not evidence that the host merged the approved version.
A later read can confirm that version after a lost answer or a handoff to the host's merge queue.
Without a kept approval, `handedToQueue` records the request number, version and time until the request or version changes.
The next change has its own receipt, so a merge that kept its task open cannot credit a later request.
A task without its own change row keeps the same facts in `delivery.standaloneReceipt`, including merges recovered on upgrade.
A merged or locally landed task's by-key `tasks` read exposes `merge_commit` when known; a list row carries neither it nor `first_tag`, and a list read runs no git.
It also gives `first_tag`, the earliest of the project's tags whose history holds the merge commit, worked out by the same reader as a tag wait (`TagReader`, `src/core/workspace/tagReader.ts`; "A tag wait"), so both give one answer.
It lists origin's tags rather than the folder's own, because the folder's fetches skip tags and its local tags fall behind.
A merge commit saved by a short id, as closes once saved one, is matched by git's full id for it, here and in a tag wait.
The key read works it out with git each time and stores nothing, so it is null while no tag holds the commit, in a project that has tagged nothing, or when the task has no merge commit.
When origin's tags or their commits cannot be read, the row gives `first_tag_unread`, git's reason, instead of `first_tag`, so a failed read never reads as work no tag holds yet.
A keyed read's `tag` names a regular expression, and `first_tag` then counts only tags whose names match, such as one product's tags in a project that tags several.
A tag means only what the project tagged, not that people can download a release.
The record keeps no first release and no crewmate declares one: whether merged work shipped is read from the project's tags, and work waits for a tag through a tag wait ("A tag wait").
A `delivery.firstRelease` an earlier build saved stays in the record, and nothing reads or writes it (`docs/saved-data-compatibility.md`, "Release waits moved to tags").

## A tag wait

A `tasks/task_tagged` rule or a tag-moment side-effect task waits until one of the project's tags holds every merged part of the work it names (`TagWaits`, `src/core/orchestrator/tagWaits.ts`).
The host files no task to look for a release: it reads the tags itself, and a project that makes no tags never ends a tag wait, so the first mate tells the person a tag wait needs their releases tagged.
A tag holds a merge once the merge commit (`ChangeReceipt.sha`) is in the tag's history, which git answers in the project's folder.
A wait may give a regular expression the tag's name must match, such as `^v[0-9]` for one kind of tag; it names a kind of tag, never a predicted tag name, and one that does not compile is refused when the wait is made (`tagExpressionRefusal`, `src/shared/tagExpression.ts`).
The answer is the earliest matching tag, by its commit's time and then by name with numbers in order, that holds every merge; a tag belongs to one project, so work merged in more than one project never reaches one (`spansProjects`, `src/core/tasks/tagProjects.ts`).
A merge the record names no commit for is in no tag, and work that closed with nothing merged never reaches one.
The host reads origin's tags with `git ls-remote --tags`, each annotated tag peeled to its commit, and a folder with no origin reads its own tags (`projectTags`, `src/core/workspace/projectTags.ts`).
A listing is shared by every read made while it is being read, a task's `first_tag` among them, and dropped once read.
The folder's own fetches skip tags, so the host fetches the commits of matching tags the folder lacks with `fetchTagCommits` (`src/core/workspace/projectTags.ts`), run as one of the folder's fetches through `WorkspaceService.oneFetchAtATime`, which writes objects only: no tag, branch or `FETCH_HEAD`.
Its reads ask no partial clone's remote for a missing object.
Every look lists the tags again, so a tag that came while the app was closed is found at the first look.
In a folder with complete history, one `git rev-list --ancestry-path` for each merge answers which of the matching tags hold it, all at once (`tipsHolding`).
A shallow folder, or a read that fails, asks `merge-base --is-ancestor` tag by tag instead (`holds`), keeping in memory only git's answer for each pair: a commit names its parents, so a yes never changes, and "not an ancestor" is kept only from git's own answer in a folder with complete history; it keeps at most `ANCESTRY_ANSWERS_KEPT` answers, dropping the one asked longest ago.
The reader keeps, in memory only, each answer it settled with the listing it was worked out from, and a later read of the same expression and merges reuses it while origin lists the same tags with the same commits, asking git nothing more (`TagReader`, at most `TAG_ANSWERS_KEPT` answers).
An answer is settled only when every merge and every matching tag's commit was in a folder with complete history; a merge not fetched yet, a shallow folder or a failed read is worked out again by the next read.
The waits read at the same time, those of one look and the rules one tick looks at, share one listing of each project's tags, dropped once read so the next look lists them again.
An expression runs over the tag names on a thread of its own with a one-second limit, so a slow one fails that look and never holds the app, and the reads of one listing share one thread for each expression; a fetch first reads again, inside the folder's fetch turn, which commits a wait read at the same time already fetched.
A rule looks every five minutes (`TAG_LOOK_MINUTES`), and the host looks at the open tag-moment tasks whose waits all finished on the same cadence; only those rules' and tasks' projects are read.
Each look of the tag-moment tasks replaces the graph's last answer (`TaskGraph.holdTagged`), which lives only in memory, so after a restart such a task waits for the first look.
Each answer is bound to the expression and the exact merges the look read (`TaskGraph.tagInputs`), so a task whose expression or waits changed meanwhile keeps waiting for the next look.
A tag-moment task with nothing merged, with work merged in more than one project, or with a wait still open or dropped, a wait added after the match included, never qualifies, the captain's Start and the first mate's `start_now` are refused on the same condition the automatic start reads (`TaskGraph.tagStartable`), and every start, a program's included, checks it on entering dispatch and again as the record stands just before a crewmate starts (`Starts.dispatchOnce`), whichever path brought it there.

## A task waiting to start

Every open work row waiting to start carries `queueWait`, derived by `src/core/tasks/queueWait.ts` from its prerequisites, parts, gate, start policy and recorded placement wait.
The desktop Tasks panel shows its dated line in Queued,
and under any row whose start failed,
so a Backlog row says why (`rowWaitLine`);
otherwise Backlog stays compact,
and board list rows and native lists keep reading the wait fact,
except a board row that only waits for Start,
which says nothing its lane already does.
A wait for a set time is the one undated line: it carries that time as `starts` and says only when the task starts, on the row, the board tile and both phones.
Desktop kanban tiles and records reconcile the structured wait projection with their existing fields instead of repeating that line.
The first mate reads the same line as `waiting` in `tasks` and `gate` in crew status.
An on-request row waits for the first mate’s go, unless its start failed: then it names the failure's reason and, for a want of room, that it starts again by itself (docs/task-graph.md, "A start that found no room"); a ready row with no placement reading says it waits for a computer to start it, without claiming that a computer is busy.
A crew filing (docs/task-graph.md,
"The quiet ledger") says instead whether the first mate has looked at it:
"Your first mate has not looked at it yet" before its verdict on a high filing or a reader's,
"Waits for your Start" after it and on a normal filing,
saved with its fact so the phone words it in its own language.
Its row stays one line in Backlog; the hover summary shows the first mate's verdict whole under its project, the board tile names the same wait and adds the verdict as one dim line cut with an ellipsis, and the record keeps its why and verdict.
Prerequisites name each task, including a dropped prerequisite that cannot clear the wait.
Source timestamps survive unrelated edits and restarts: relationships date their own waits, start-policy and gate transitions carry their own stamps, and a placement wait keeps its time while its kind stays the same.
A historical placement wait or gate with no recorded start time says so rather than guessing from the latest edit.
The line disappears when work starts, and changes no readiness or dispatch decision.

## Recorded waits

Desktop kanban tiles replace their generic status reason with grouped standing wait names and the earliest recorded event, never a finish estimate.
The Tasks list and board list rows retain their existing presentation.
The task card reconciles every structured wait into its existing header, Checks and blocker or hold explanation, without another Wait section; the hover preview keeps its short status, blocker keys and one-row fact strip (INF-2528), its status naming where a lone wait's line stops and that task's hold (INF-5578).
Checks keeps each named watch separate from other runs’ results, and names no time for its next read, which the pace of the watches moves (`docs/forge.md`, "The pace of the watches").
Dependencies say `Waiting on` and their keys, with their recorded-since dates; a wait with no recorded event shows no time at all, except background work, which says when it started ("What a background-work wait says of time", above).
A lone dependency whose line goes further or ends in a hold names where it stops in the blocker explanation, as its tile does, keeping when the wait was recorded (`waitStopsOf`, INF-5578).
Only recorded events carry clock times: check-back, reset or start time; an older home may still send a watch's next read.
The one other time is a fact that already happened: when background work started, shown in the task record (on the phone's record too) when it is known and no check-back owns the wait, in the header's status line or, where the record's attention section owns the wait, in that section, never on a tile and never as an estimate of when it ends.
Past events say was due, not resumed; Backlog still requires Start, and a parent whose parts do its work never waits for a Start of its own (`taskWaitsOf`).
Older homes without the optional projection retain the previous presentation.
