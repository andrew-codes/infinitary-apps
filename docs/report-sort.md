# The whose-turn rule (S7c)

What happens when a crewmate reports.
Captain call **C7 A, heuristics only** ("Send and End", 2026-09-20), on the scout report `fm3000-s7c-supervision-decision-model-s1`, revisions R4 and R5.
Code:
`src/core/orchestrator/reportSort.ts` (the rule,
`sortReport` and `idleTurn`),
`src/core/orchestrator/idleLadder.ts` (`IdleLadder`,
with its stall card in `idleStallCard.ts` and its dependency steers in `idleDependencySteers.ts` and its timed waits in `idleTimedWaits.ts`,
their wake's words in `jobWakes.ts`,
and its account holds in `idleAccountHolds.ts`:
the one `witnesses(taskId, now)` both readers call,
the reconciler,
the ladder,
the gate,
the caps and the ready sweep),
and `ReportSorting.sortReport` (`src/core/orchestrator/reportSorting.ts`,
called from `CrewTurns` in `crewTurns.ts`),
which composes them.
Tests:
`reportSort.test.ts` (the table),
`carefulReview.test.ts` ("Careful work committed with no review open"),
`crewTurns.whoseTurn.test.ts` ("the whose-turn rule at the report's call site"),
`reportIntake.waitReceipt.test.ts` and `crewTurns.unheardReports.test.ts`,
`idleLadder.test.ts`,
`idleLadder.waits.test.ts`,
`idleLadder.reminders.test.ts` and `idleLadder.served.test.ts` ("the idle ladder"),
`core.boot.test.ts` ("the idle ladder across a restart"),
`tests/e2e/report-sort.spec.ts`,
`tests/e2e/careful-check-back.spec.ts` (a Careful builder's check-back reports,
the crew status the first mate reads beside them,
and the review its next plain report starts),
`tests/e2e/idle-ladder.spec.ts`,
`tests/e2e/relayed-decision.spec.ts`,
`tests/e2e/sequences.spec.ts`,
`tests/e2e/sequences-claude.spec.ts`.

A report is sorted from typed state the host already holds, never by a second model reading its prose.
The question is whose turn it is now.

A standing named run watch (`runWatches`) shares the `checksWatched` witness with a pull request watch.
The watches' next round supplies the next named wake,
so the idle ladder treats the task as moving,
its report wakes nobody,
and the task posture reads Waiting for checks (`docs/forge.md`,
"The run watch").
A pull request watch's early failure wake leaves that witness standing until the checks finish (`docs/forge.md`, "The check watch").
So does its two-hour notice while the checks run on, until 24 hours after the watch began (`checksFollowed`; `docs/forge.md`, "Told once at the bound").

## The rule

At the report's call site, in code, with no word of the report read.
In order; the order IS the rule.

| # | The facts | Whose turn | What happens | `model` on the record |
|---|---|---|---|---|
| 0 | An open card currently waits for its author's answer (`cards.awaiting = answer`) | the crewmate's | no wake | `rule:thread-unanswered` |
| 0a | The report declared `needs_firstmate`: a captain decision only the first mate can carry out (FI3-710) | the first mate's | wake, with what it must do | `rule:needs-firstmate` |
| 0s | The task has started and went back to the backlog (INF-2062, `docs/task-board.md` "A started task in the backlog"), and the report declares neither finished work nor a filing the first mate reads (row 2) | nobody's: it waits for a Start | no wake | `rule:in-backlog` |
| 0b | Started work waits on this task through a `blocks` link from it, whoever recorded it (INF-735, INF-3167), unless the report is a turn's closing text while a row 3 witness moves (INF-4667) | the first mate's, which passes on what that work waits for | wake, naming that work; it may ride the next turn | `rule:waited-on` |
| 0c | The task's open review last returned findings or blocked, and this report made no host handoff, unless it declared a wait on the captain with a card about the task on the stack or put aside (INF-5004), or it names a check-back or is a turn's closing text while a row 3 witness moves (INF-8303) | the first mate reads it for a blocker or decision, not to repeat a handoff | wake, naming the review and what it read; it may ride the next turn | `rule:review-reread` |
| 0d | The task's latest live validation run waits for an independent reader at the version it last recorded validation for (`proofAwaitingReader`: acceptance names the reviewer as what is missing), and no review of the task is open to read it (INF-6536 finding 3) | the first mate's, which starts that review | wake, naming the run and its version (`proofUnreadText`) | `rule:proof-unread` |
| 0e | The task's rigor is Careful and no review of the task is open, and either its branch holds commits of its own at the version its latest report call read and no passed review covers that version (`reviewCoversHead`, INF-7116 fix 3), or an exact effect asked at that version, or at the version it last recorded validation for when the branch holds no commits of its own, waits for a review there to clear it (`effectsAwaitingClearance`, INF-15068), as does a validation write approved at an earlier version that is to start there (INF-16179), unless the report names a check-back or is a turn's closing text while a row 3 witness moves (`workStillRuns`, INF-11936) | the first mate's, which starts that review | wake, naming the committed version, or the effects and their version (`carefulUnreviewedText`) | `rule:careful-unreviewed` |
| 1f | No decision card or declared wait on the captain holds the task, and its saved answer waits for the captain's Done (`answerReady`) or its crewmate declared its work finished while a card of its own is on the stack or put aside by the captain (`finishedCardUp`), unless this wake already went out for the task (`answerHeard`, read from the inbox once-name `answer-up`; INF-8358) | the captain's to end; the first mate reads what it found | wake, saying where the answer waits | `rule:answer-up` |
| 1 | A **decision** card for the task, or a declared wait with any card about the task, where the card is on the stack or the captain put it aside (FI3-435), or a finished answer row 1f has already woken the first mate for (INF-731) | the captain's | no wake | `rule:captain-card` |
| 1p | A card of the task was put off by the captain's Not until choice or by its author's reply on the captain's words, the task has not moved on its own since the click or the reply, and the report declares neither finished work nor a filing the first mate reads (row 2; INF-3846, INF-13176, `docs/card-authoring.md` "Not until") | the captain's: the host raises the same card again when its awaited task closes, at its time, when its event arrives or on the captain's word; a close put-off whose awaited task nobody started falls through to row 2a; once the task moves on its own, its reports take the rows below as if nothing were put off | no wake | `rule:put-off` |
| 1q | Every task its waits reach that only a start begins is work the captain stopped or a step only they can do (`waitsOnStopped`, INF-6853), and the report declares neither finished work, a filing the first mate reads (row 2), an owed captain card, recovery findings nor an internal step's answer | the captain's: starting that work is theirs, and the Heartbeat lists the work it waits for once it stands ("The standing list" below) | no wake | `rule:waits-stopped` |
| 1a | The report declared its work finished: the captain has read its outcome and nothing is left (FI3-435) | the first mate's, which closes the task | wake | `rule:finished` |
| 2 | The turn filed a follow-up the first mate reads unasked, or started a program ("A filing the first mate reads", below) | the first mate's | wake | `rule:filed-followups` |
| 2a | The task waits on work nobody has started: a task its standing baseline wait names, or a blocker holding its close, that only a start begins (FI3-671) | the first mate's, which starts it, folds the fix in or asks | wake, naming that work | `rule:waits-unstarted` |
| 2b | The task is a running program's part and the report carries the answer its program waits for: its checked result, or, with no result shape, a report that hands the turn to nobody; a report that names a check-back carries no answer (INF-799, INF-2037, `docs/programs.md`) | the program's, which reads the answer and closes the part, on replay after a quit too | no wake | `rule:program-part` |
| 2c | This report declares a wait on the captain and no card is up (INF-11), and neither guidance its lane will still deliver that a turn would serve nor a captured settle will start its crewmate again | the first mate's, which owes the card | wake, whatever else of row 3 moves (#2004) | `rule:captain-gate` |
| 3 | A job running inside its bound, guidance its lane will still deliver that a turn would serve, inside its bound, a captured settle, a timed wait on its gate, the host watching its change's checks or a named run (`docs/forge.md`), the captain's kept merge approval waiting in the batch line, the host's merge queue, the review its host requires, its checks still running with none failed or the host working out the merge while its version is the task's current one (`mergeInLine`), or a wait on work underway (FI3-250) | the crewmate's | no wake | `rule:still-moving` |
| 4 | The gate holds it for the captain with no card up, and this report declares no wait itself, as while its reviewer's question card is still being written | the first mate's, which owes the card | wake | `rule:captain-gate` |
| 4a | A typed cut-off holds its account, or the computer that runs work it runs on is out of reach or not yet caught up (`docs/helper.md`, "The home's side") | the crewmate's, when the account serves again or that computer is back | no wake | `rule:still-moving` |
| 4r | None of the above, and the turn left a typed work stall or read-only recovery findings (INF-1550; "Self-resolving work waits" below) | the first mate's, which takes the next consent-free way | wake, with the stall and findings | `rule:recovery` |
| 4b | None of the above, and the first mate declared the task an internal step (`shape.internal_step`) | the first mate's, which decides the next step | wake on any backend | `rule:step-answered` |
| 5 | None of the above, and the host can see all of this backend's work | nobody's | **wake**, with the report's own words; it may ride the next turn | `rule:stopped` |
| 6 | None of the above, and it cannot | nobody's, as far as the host can see | **wake**, with the report's own words (INF-11); it may ride the next turn | `rule:cannot-tell` |

What the table turns on.

**An internal step's report is its answer to the first mate** (FI3-793).
The first mate declares `shape.internal_step`, and the app sets it on a step it files at a merge, because the merge card listed it and the captain asked for no result of it (`docs/task-graph.md`); the host never infers it from report prose, a title, deliverable, or a successor's basis.
After cards, declarations, the gate, moving witnesses and the account cut-off, row 4b wakes on any backend.
A Claude step's cardless final report therefore reaches the first mate without waiting for the idle ladder, even when no successor has been filed yet.
The first mate decides what follows; the row starts or closes nothing itself.
Ordinary client-side work without this declaration sorts row 6, which wakes as well (INF-11); row 4b keeps its own rule on the record, and its receipt and nudge speak of the step's answer.
The report receipt describes this hand-off without asking an internal step to misuse `needs_firstmate`.

**A current unanswered captain reply outranks the open card.**
Row 0 is cards-as-threads phase 1 (`docs/card-threads.md`): a card is the head of a conversation with its author, so the captain replying under it means the captain has spoken SINCE that card went up.
The card no longer holds the turn - the author owes the captain an answer - which is why row 0 sits above row 1 rather than beside it.
The persisted `answer` hold, not the newest historical message, is authoritative: withdrawal, resolution and same-id reopening retain the thread without retaining the old obligation.

**A crewmate asks the first mate to act; the host never guesses it** (FI3-710, grounded on FI3-703, captain-approved 2026-10-03).
Some captain decisions reach a crewmate that only the first mate can carry out: a build the captain approved by reply under an answer task's card, a merge, a discard, another model for the same work, a fresh try after a rejected result, unrelated work.
The crewmate relays the captain's words verbatim and declares it: `report`'s top-level `needs_firstmate`, a few words on what the first mate must do.
Row 0a wakes the first mate on any backend, above an open decision card, a declared wait and every moving witness, because each of those would otherwise hold the report quiet; a relay whose card was withdrawn also wakes at row 6, but without the request on the wake.
A relay is sorted when the report is made,
not when the crewmate's turn ends (INF-3926's finding 2:
a relay of the captain's decision waited an hour for its crewmate's turn to end,
while another task built the opposite change;
`ReportSorting.relayNow`).
The report call records the row 0a sort and sends the same wake the turn's end would, while the turn goes on.
The `needs_firstmate` wake excludes a held self-merge story note from its on-screen card line.
Its held-merge facts, including the way to ask first, also accompany a reminder of an unanswered request.
That wake says the crewmate's turn goes on, and when no card of the crewmate's is on the captain's screen yet, that its card is still coming unless it declared a wait with no card up or the wake names a held merge note (`midTurn` on the facts; INF-7157: a relay made 20 seconds before its crewmate's card woke the first mate, which put the crewmate's finding on its own card ahead of the crewmate's).
That wake carries the report's work wait, recovery ways and the stall they make, bounded by the same owner the record uses (`boundedRecoveryOf`), so a blocker report reaches the first mate once (INF-4497's finding 5: the relay went out without them and the turn's end sent the report again with them, a second turn with nothing new to do).
The turn's end sends no second wake for that relay when nothing came after it:
the same report,
request,
work wait and recovery ways,
and no filing the first mate reads,
withdrawal or check-back since;
anything new wakes it again with the whole report.
Wait or recovery facts too long for their band wake again at the turn's end, which names the file holding their full text.
The request stands on the record from the relay's wake (`delivery.needsFirstmate.at`), so an act of the first mate's while the turn still runs answers it and the idle ladder does not raise it again.
A captain reply still waiting for the crewmate's answer holds the relay to the turn's end (row 0), and a reviewer's or a repair assessment's report, which settles through its own owner at the turn's end, keeps its request for that owner.
It sits below row 0: the captain's reply is answered first (`HANDOFF`: one thread line naming who is next), and the report tool's receipt says so when that reply is still open.
The wake carries the request beside the report's own words (`needsFirstmate` on the facts) and says it authorizes nothing by itself: the first mate checks the captain's words and starts the existing successor once (`HANDOFF`).
The `report` event keeps the request, and so do the record's delivery facts (`delivery.needsFirstmate`) until the crewmate's next turn starts, as they keep a declared wait (FI3-714); the durable inbox's content dedupe keeps a repeated relay to one wake.
While it stands and the first mate has not acted on the task since, the idle ladder raises it again ("The idle ladder" below).
It may ride beside `finished` or `waiting_on_captain`; an empty one is refused.
A report without it sorts exactly as before, and the receipt no longer promises a wake: it says whether the first mate is woken depends on the task's state.

**A hold on a task's finding ends when that task reports it** (INF-735, INF-720's Fix 2: "file a fix so a hold on another task's finding ends when that task reports it").
A wait the first mate records on started work is a `blocks` link (`docs/task-graph.md`), and the waiter reads as waiting on work underway, which nothing nudges until that work closes (row 3).
When the wait is for the work's finding, its close can be days after the finding: PR #184's task waited 2,393 minutes after INF-621 reported what it was held on, because INF-621's report came while its own work still ran and woke no one.
So a report from a task that such a link holds active work on wakes the first mate on any backend, above a card on the captain's screen and every moving witness (`IdleLadder.heldOn`, `waitedOn` on the facts).
The sorter shares its synchronous task projection, and the held-work read selects active waiters before composing their records, leaving closed waiters' retained payloads unread.
Every report wake from that task names the work (`waiting` on the report's facts), and its words tell the first mate what to do: when the report carries what that work waits for, such as a finding or an answer, pass it on with `steer_crewmate`; then, when this task is a step whose report was all that work needed, `settle_task` done, why `answered`, closes it and ends the wait, and when only the finding was needed of a task that goes on, `link_tasks remove` ends it; every other wait ends when the task closes, since each holds the waiter's start and merge (INF-3167).
Whether it does is the first mate's judgment; the host reads the link, never the words.

**A waited-on task's closing text waits for what still moves** (INF-4667's finding 2).
Five waited-on tasks woke the first mate 57 times in a day, 46 of them with nothing to do; 29 of those were a turn's closing text, not a report call, and most came while the host already watched a run or job for that crewmate.
So row 0b reads one typed fact beside the link: whether the crewmate made a report call this turn (`closingText` on the facts when it did not).
A turn's closing text, while a row 3 witness moves (a job, pending guidance, a settle, a timed wait, watched checks or a named run, the batch line, or work underway), falls through the rows below and usually sorts at row 3: it stays on the task's record and wakes nobody, and what moves wakes the crewmate again.
A report call wakes the first mate under row 0b whatever moves, so a crewmate passes a finding on by reporting it.
A closing text with nothing moving, or held only by a cut-off or an unreachable computer, still wakes under row 0b, since it is all the first mate will hear.
A baseline wait and a planned waiter that has not started read as before; a must-merge-first mark sets no wait apart any more, since every wait holds the close (INF-3167).
The row sits below row 0, as the crewmate answers the captain's reply first, and below row 0a, which wakes anyway.

**A note never holds the turn.**
There is one card shape on the wire; the word comes from the actions alone (`cardPresentation` / `cardWord`, `src/shared/cards.ts`).
A note is one fact with no next step - nothing waits on it - so a crewmate may post an FYI and keep working.
Only a card with actions is an ask, and only an ask makes the next move the captain's.
The record: of 133 card-up reports, 24 had only a note, and in 12 of those the crewmate was mid-work.
Under an all-cards reading, a crewmate that later stalled behind its own note would have been watched by nothing.

**A crewmate declares its wait; the host never guesses it** (FI3-435, captain-approved 2026-10-01).
A finished crewmate whose outcome is a note says so in its report: `report`'s top-level `waiting_on_captain` (a reason, and the open card of its own the captain is to read, if one is up) stores `delivery.captainWait` and places the task's `captain` gate (`IdleLadder.syncCaptainGate`, ref the card, reason the crewmate's).
While a card of the task is on the captain's screen - the one the wait names, or any other, a note included - that gate is row 1, so nothing nudges the crewmate and nothing wakes the first mate.
A card held off the stack is not on the captain’s screen.
The sort, the wake’s card list and the idle ladder read the same stack hold as a card read; a story note waiting for an autonomous merge does not hold the turn.
A card the captain put aside still waits for their choice or acknowledgement, without counting as visible.
With no card up the captain has nothing to answer,
so the gate is a card the first mate owes (INF-11,
the captain's "make this missed escalation structurally impossible",
2026-10-18):
the report sorts row 2c and wakes the first mate,
its wake says what the crewmate waits on the captain to do and that no card of its is on the captain's screen (`captainWait` on the report's facts),
and the idle ladder reads the task as `owed` - no nudge,
since the crewmate already did its part,
and the owed wakes and the host's card if the first mate takes no act.
A job, a check watch, a timer or any other row 3 witness never keeps that wake back (#2004): it can run for hours, and none of them puts the card up.
Only guidance a turn would serve and a captured settle do, since either starts the crewmate's next turn, which ends the wait it declared.
A report that declares no wait of its own adds no wake here:
while a row 3 witness moves it sorts row 3,
and row 4 wakes only once none does,
before an account cut-off or a computer out of reach (row 4a).
With no card up as it reports,
the report's receipt tells the crewmate what this sort will do:
`ReportSorting.waitSorted` runs the sort over the facts as they stand,
and `unseenWaitReceipt` says whether the first mate is woken,
or that nobody is and why,
as for a task in the backlog.
Ongoing personal work that declares such a wait is sorted too, instead of only committing its turn.
A review's, plan check's or repair assessment's report is never sorted, so its receipt says the work it checks decides who hears it.
`reportIntake.waitReceipt.test.ts` holds the receipt and the sort to one answer over every combination of seventeen facts:
a job, watched checks, a timed wait, the batch line, an account cut-off, a computer out of reach and work underway;
pending guidance and a captured settle;
an unanswered captain reply, the backlog, a put-off card and a program part's answer;
and a `needs_firstmate` request, work that waits on the task, filed follow-ups and recovery findings.
A card about the task counts as the task's own here, in the idle ladder's witnesses and in the next-move check: one kept on it, or its reviewer's Review finding card, which stays on the review task while it asks about the builder (`asksAbout` in `reviewCard.ts`, INF-5004).
So a builder's wait may name its reviewer's question card, by its full id or the id the reviewer gave it; the card's arrival and departure move the builder's `captain` gate and restart its idle clock; and a `waits_on` naming the task's own review is dropped with a receipt line rather than recorded, since a delivery child is never a live wait.
The put-off witness and the report wake's list of the crewmate's cards still read only cards kept on the task.
A wait that names a card of the crewmate's own that is already closed, while no card of its is open, drops the card and names none, and the receipt says so (INF-3060, `ReportIntake.ownOpenCard`); with a card of its open, or a name that is no card of its own, it is refused with the full id of each card it has open.
Only a ready card lists the task under "waiting on you"; without one, its record shows the latest report as the reason it is paused (FI3-702, `docs/task-record.md`).
The idle-stall wake names a held self-merge story separately, never as its note on screen.
An undeclared note still holds nothing.
The ladder still climbs past it, but what it sends names the newest note up on the task rather than claim no card is up (FI3-438): the nudge (`idleNoteNudgeText`) asks a crewmate whose outcome it is to declare its wait instead of posting it again, and names where its kept merge stopped, with the red checks of the host's reading of that version, when it has stopped (`stoppedKeptMerge`, INF-12323; the plain, step and answer nudges name it too; a kept merge waiting in a line or resting on clean checks still running has not stopped), and the stall wake (`idle-stall` with `note`) tells the first mate the note is up and to steer it that way.
The wait lasts until the crewmate's next turn starts (`TaskService.turns.clearDeclaration` in `beginTurn`): a choice, reply or steer starts one, and that turn's report declares it again if it still holds.
Putting a decision or pending note aside, or reading a marked saved answer, starts no turn and preserves its wait.
Reading an ordinary note acknowledges it and starts its author's next turn through the existing durable path, clearing that declaration; the author reports finished if nothing remains.
A crewmate whose latest report already declared its work finished gets no such turn unless words rode the press (then the read and the words are one turn, and the close is asked after it): the read wakes the first mate for its close once no card of its own is up (`IdleLadder.finishedRead`, the rung-2 asked wake counted as its first; INF-2718).
The minimize corner itself never declares work finished.
A saved marked answer remains a captain-turn witness (`answerReady`) even after its note is read, until explicit Done on the note or its record; neither the idle clock nor a finished report takes that choice.
The first mate’s crew context row carries the saved answer’s creation time and explicit Done receipt, so reading the note removes no answer witness and elapsed time does not rewrite that row.
What remains after the acknowledgement is the crewmate's call, never the first mate's.

**A finished answer wakes the first mate once to read it; its close waits for an explicit acknowledgement** (INF-731, with the INF-1879 corner rule and INF-8358).
`finished` is the crewmate’s declaration that nothing remains after the captain’s acknowledgement, and on an answer task the first mate's `settle_task` done close is held while a card of the crewmate's is up (`DoneClose`).
A finding in a finished answer can show other fleet work falling short, so the first mate sees every finished answer (INF-8358, "Build the agent's reach, never its verdicts").
The first report that finishes work with its own note up, or that comes while a saved answer waits for the captain's Done, is row 1f: it wakes the first mate, and the wake says where the answer waits instead of "nothing is left for it" (`answerUp` on the facts).
A saved answer ends with the captain's Done; a note ends when the captain reads it, after which the first mate closes the task; the wake itself asks for no close.
A decision card or a declared wait on the captain keeps row 1 (`finishedCardUp` stays apart from `decisionCardOpen`, so a note alone never holds a report's turn).
The captain's replies under that card each bring the crewmate a turn and a report; once row 1f's wake has gone out, the host records the once-name `answer-up` on the task in its inbox, and every later report of the task reads `answerHeard` and stays row 1, so the first mate hears the answer once, not once per reply (INF-731's "once per task, not once per reply"); the receipt tells the crewmate so when no decision card holds the task.
An explicit message can reach the crewmate as its next turn, whose report declares `finished` with the card no longer holding a decision; a corner press never starts that turn.
A request beside it (`needs_firstmate`) still wakes at row 0a, so a reply that needs the first mate reaches it.

**A wait on work nobody has started is the first mate's turn** (FI3-671, captain-approved 2026-10-03).
Two typed waits stand on a task.
A `baseline-blocked` diagnosis at its change's current head, while the checks are not green, names its `dependencyTask` (`standingDependencyWaits` in `src/core/tasks/dependencyWaits.ts`: derived, never stored, so a new head or a passing reading ends the wait by itself).
A `blocks` edge from a task that has not closed holds the waiter's start and its close alike (`blockersHoldingClose`), whether a `blocks_me` filing, a required action's prerequisite or a link the first mate records wrote it (INF-3167).
When the named task is open and the ready sweep will not start it - on request, held, or waiting on blockers of its own (`TaskService.graph.awaitsStart`) - only the first mate or the captain can begin that work, so a report from the waiting task wakes the first mate on any backend, naming that work - which a moving witness would otherwise hold quiet.
An open named task that cannot start until its own blockers close stands for those blockers (the wait chain, INF-1428, the captain's Approve and build on INF-1670's piece 2): its blockers are read the same way, so a chain that ends in work underway is a wait on work underway, and a chain that ends in work nobody has started names that work.
An open task a dropped blocker holds is named itself, since nothing will free it.
So INF-785, waiting on an on-request task blocked by a task whose pull request was up for merge, is quiet until that merge; then the on-request task needs a start, and the waiting task's next report wakes the first mate naming it.
Closed dependencies, including dropped baseline owners, are not unstarted work and do not mask a wait on other work still underway.
The wake names each such task (`waits` on the report's facts, `IdleLadder.unstartedWaits`); the first mate's delivery guide, which it reads on a wait between tasks, says what to do with it: start it, steer the waiting crewmate to fold the fix into its own branch when that is smaller, or one decision card.
Host delivery machinery (a review) never counts.
The row sits after the filings, which wake anyway, and before row 3: a crewmate still moving does not start the work it waits on.
The idle ladder's turn ignores this witness.

**A wait on work the captain stopped is the captain's turn** (INF-6853, the captain's no-hold choice).
When every task the wait chain reaches that only a start begins is work the captain stopped or a step only they can do, whose own card asks them (`TaskStarts.startIsCaptains`; `docs/required-actions.md`, "A plan's steps"), it is theirs, so the task waits on them as for a put-off (`waitsOnStopped`, never also `waitsOnUnstarted`).
A report sorts `waits-stopped` with no wake,
unless it finished,
filed a follow-up the first mate reads,
owes the captain a card,
left recovery findings or answered an internal step,
and the ladder neither nudges,
wakes nor raises its card unless that card is owed;
its posture stays `dependency`,
so its row still reads as waiting on that work.
So a `blocks` link alone models a wait on work that waits for the captain's word, and the first mate needs no hold beside it: a hold is only for a time, an outside event or an app update.
The Heartbeat lists it instead ("The standing list" below), and the work's close resumes the task as for any wait.
A wait on stopped work beside other unstarted work is still `waitsOnUnstarted`: the rest is the first mate's to start.

**A wait on work underway moves on its own** (FI3-250).
When every task those typed waits name is live and not something only a start begins - underway, queued to start by itself, or a wait chain that ends in such work - the task waits on that work, not on anyone (`waitsOnUnderway`, `IdleLadder.underwayWaits`).
It is a moving witness like a timed wait: a report sorts row 3 with no wake on any backend, and the ladder neither nudges, wakes nor raises its card however long the work takes - the work's own crewmate is supervised on its own clock.
A wait on unstarted work beside it keeps the task out of this witness, so row 2a and the ladder still act.
The task reads as waiting: its posture is `dependency` ("Blocked by another task"), the record names the work (`blockedBy` includes a live task a standing baseline wait names), and its context-block row says `waits on KEY`.
When that work closes, done or dropped, the ready sweep's active branch ends the wait as it ends a timed one: one typed steer on the task's own lane (`dependency-closed`, actor supervisor), named by that work so the inbox queues it once even across a restart, and a new idle episode.
A task built on that work's approved version that closed without merging hears `base-closed-unmerged` in its place, named the same way, and that steer stands for the close when its wait moves (`docs/task-graph.md`, "Following the part under it").
It goes only for work that closed after the wait began (the link's `createdAt`, the diagnosis's host-stamped `at`) and after the task started - so a continuation its origin's close started hears nothing - and while the task has not gone idle since the close.
A wait moves with its work when a `replaced-by` link is written, so a waiter hears the carrier's close, not the drop of the task it first named (INF-1826).
When the link comes after the waiter already heard that drop, the sweep sends one `wait-moved` steer naming the task that took the work over, once per pair of tasks.
A wait also moves when a merge's after-merge step holds the waiter for the rest of the work (`holds`, `docs/task-graph.md` "After-merge steps"), so the waiter hears the step's close, not the slice's merge.
Only the close wakes: a pull request that merges while its task stays open wakes no waiter until the task closes (the captain's choice on INF-1826).
The words say what the close means, naming the work's pull request when it has one: a link's done or dropped work no longer holds the task, so it carries on, and a wait that moved to it names the task whose work it took over (the waiter's `unlinked` event with `movedTo`, `docs/task-graph.md` "A wait follows moved work"); a baseline wait's done work means bring the change up to date, and its dropped work means lead the report with it, which the ordinary report sort routes without treating the dropped task as unstarted work.
A baseline wait also hears the default branch before that close (`docs/forge.md`, "A main failure's wake"): one `main-check-observed` steer for each commit whose checks finished, for its crewmate to judge whether they clear the wait, and the close still resumes it.
A record cancelled from its record or stall card runs the sweep at once, as every close does.
A crewmate names a wait itself in its report: `report`'s top-level `waits_on` lists the keys of open tasks its work cannot go on without, and each is recorded as a `blocks` link from that task, actor crewmate, which holds its start and merge until that task closes (`TaskService.graph.linkWaits`, INF-1428, INF-3167).
A key whose work moved through `replaced-by` links is recorded on the task carrying it now, and refused, naming that task, when it is already done.
The report is refused, with nothing linked, when a key is unknown, closed, its own task, or would close a cycle, or beside `finished`.
The app never reads the report's words for a wait.
Removing a `blocks` wait through `link_tasks remove` clears both its graph edge and any standing baseline diagnosis reference to that owner, preserving the failed readings and diagnosis evidence.
Other dependency owners and historical diagnoses whose waits no longer stand remain unchanged.

**"Still moving" is decidable because only the host starts a turn.**
`CrewTurns.runTurn` is the one caller of `transport.prompt`, and what feeds it is the task's durable inbox lane.
So there are four in-process witnesses to "will this crewmate move again with nobody acting": `TaskRuntime.state`, the job registry (`hasRunningJobs`), rows pending on the task's lane, and `pendingSettle`.

**One witness set, one gatherer** (the primitives review's F10, captain- approved 2026-09-26).
The sort and the idle ladder read the same typed facts, gathered once by `IdleLadder.witnesses`: cards by task (any open card with actions on it, or the card its `captain` gate names - never an id pattern), guidance its lane will still deliver that a turn would serve, including a row waiting out the honest retry's backoff (`CrewFacts.servesTurn`), a job only inside its bound (`JOB_BOUND_MS`), the captured settle, and the gate.
A policy, override, allowance or kept-copy notice alone starts no turn, so it is not counted as guidance; nor is a row created, last tried or due more than 15 minutes ago (`SERVABLE_BOUND_MS`), a leftover the sweep is not serving.
A `captain` gate is the captain's turn while the card it names is up and the first mate's while none is - never the crewmate's - and a wait its crewmate declared is the captain's while any card of the task is up, the first mate's while none is; an `at-time` gate is a wait (moving).
A delivery child that still has work to run is a witness the ladder alone reads (`reviewOpen`, INF-1876): an idle retained reviewer does not count as moving work for the builder.
A review whose start was refused, left open and back on request with its start notice (`TaskStarts.returnStart`'s failed outcome; `refusedReviewStart`), counts as no open review here, for rows 0d and 0e or for the crew status: nothing retries it, and counting it open let a Careful change wait 32 hours unseen (INF-11397).
Row 0d and 0e's wakes, the crew status line and the idle ladder's stall wake then name that review by key, its newest refusal reason and how long it has waited since its start was first refused, and tell the first mate to start that review when it can rather than file another (`unstartedReviewWords`); the ladder skips the builder's nudge for it, as for a declared wait, since only the first mate's start moves it.
A review queued normally, waiting to start or running, still counts as open.
The host delivers routine handoffs directly, including the first unchanged report after a findings verdict, and an unchanged report it does not return still takes the ordinary sort so a dispute or blocker reaches an owner.
The next witness is added once.

**Whether those four are COMPLETE is a property of the backend**, and it is declared, not guessed: `ControlProfile.backgroundWork` (`src/core/session/session.ts`).
Pi says `host` - its crewmate's bash is the host's own tool, so a background job is in the registry and its exit is a lane row, and all four empty means nothing will ever start the next turn.
Claude says `client`: the client keeps its own work, so the host sees activity but never a provable stop.
So does a crewmate on a computer that runs work, whatever its backend, and a task whose transport is gone.
Such a backend's own count of its background work stands in for the job list where it gives one (`background_work_changed`: a Claude client's list, a computer's Pi job count), so a running background task is still a moving witness at row 3.
What is left at row 6 is a crewmate that stopped as far as the host can see,
and that report wakes the first mate as row 5's does (INF-11):
a blocker only the captain can clear,
reported with no card up,
reaches the first mate on every backend,
by the limits of "When a wake may wait" below at the latest,
since the host never reads the words that say so.
Not knowing is kept on the record, as the rule's name, and never makes a report quiet.

A review task's events go through the review owner,
which delivers routine findings and pass handoffs directly and wakes the first mate for decisions,
blocked verdicts,
failed handoffs and a filing they read ("A filing the first mate reads"):
they are never sorted,
so they record nothing here either.
The host returns a builder's changed head, evidence revision or validation state to the same reviewer before the ordinary sort, once per version: a report that names a check-back, or a turn's closing text while a row 3 witness moves, returns nothing at any version, and the next report without one returns the newest version.
After a findings verdict, a report with nothing changed since that verdict returns too, once per verdict, as the builder's answer at the same version, such as a dispute or a fix only the first mate can route (`Reviews.answerReturn`, INF-9867): a report that names a check-back, or a turn's closing text, while a row 3 witness moves does not, as row 0c's exception reads (a check-back sets the task's at-time gate, so a report naming one never returns), nor one made while the decision is the captain's: that verdict holds an ask-user finding (from the verdict on, so a report landing before the reviewer's card turn is not read early), the reviewer's own question card is up, or the builder's merge card is, or the captain's merge click came after that verdict, or the builder closed, as after the captain's words stop the review and the merge click takes the card down, read from the builder's record as it stands once the host has read the branch for the reviewer, so a click landing during that read counts too (an override alone does not stop the return, since its words may pass only holds the review never touches); its wake says the next decision is the captain's and asks the first mate not to steer the reviewer with it.
A later report against the same verdict is not returned, nor is one the builder wrote before that verdict's findings reached it, which answers none of them.
The report wake says which it was (`returned` on its `review`):
returned,
returned when a mid-turn relay's turn ends,
not returned because an answer against that verdict already went,
not returned because that reviewer was already handed this version since its verdict (`again`,
which asks the first mate not to steer the reviewer),
not returned because the builder wrote it before that verdict's findings reached it (`early`,
`Reviews.verdictHeard`,
which says its next report returns and asks the first mate not to steer the reviewer),
not returned because the report names a check-back or closes a turn while the builder's work moves (`held`,
which says the builder's next report without a check-back hands its newest version over and asks the first mate not to steer the reviewer,
at the turn's end and in a mid-turn relay alike),
not returned because the next decision is the captain's,
which asks the first mate not to steer the reviewer,
or not returned;
only the spent and plain not-returned outcomes ask the first mate to steer the reviewer when the report carries something it must read.
A delivered handoff with no other declared work needs no first mate wake; otherwise the report is sorted like any other, at every care (INF-1876).
Row 0c reads the open review's findings or blocked verdict only when the report was not returned, so the first mate reads the report for a blocker or decision without steering a duplicate review.
A report that declares a wait on the captain while a card about the task is up, such as its reviewer's question card, skips row 0c and sorts row 1 (INF-5004); a plain report is still re-read, so a builder's dispute the host did not return reaches the first mate.
A report that names a check-back, or a turn's closing text, while a row 3 witness moves skips row 0c too and usually sorts row 3, as row 0b's closing text does (INF-8303 finding 1, `checkBack` on the facts).
On one day 69 wakes during reviews with findings followed a report that named a check-back, and the first mate made no call in 61 of them: the builder's work still ran, and its check-back or the run that moves wakes the builder again.
A builder that needs the first mate while its work runs says so with `needs_firstmate`, row 0a, and the fix handoff's served words tell it so, and that a report naming a check-back returns to no reviewer (`REVIEW_HANDOFF_NEXT.fix`); with nothing moving, or held only by a cut-off or an unreachable computer, the report still wakes under row 0c.
Row 0d is recorded proof with no reader started (INF-6536 finding 3): the task's latest live validation run waits for an independent review at the version it last recorded validation for, never the version its checks last read, or at the run's own version while the task has recorded none, and no review of the task is open.
That is a typed fact the host holds, so the report that recorded the proof wakes the first mate, naming the run and its version, and the first mate starts the review; it sits below row 0c, whose open review already reads it, and above an open card, which a review the captain has not asked for never needs (`IdleLadder.proofUnread`).
Row 0e is Careful work committed with no review started (INF-7116 fix 3): the host starts no Careful review by itself, so only the first mate can, and a report that a pending notice or any other row 3 witness would file routine still reaches it.
A report whose work still runs does not (`workStillRuns`, INF-11936): one that names a check-back, or a turn's closing text while a row 3 witness moves, says its builder is not done with that version, so it usually sorts row 3, and the builder's next report without either wakes the first mate for its newest version.
A check-back counts on its own, as it does for the open review's return, since its timer becomes the moving witness only when the turn ends, after a mid-turn relay has read it.
When another row still wakes on such a report, such as `needs_firstmate` beside its check-back, the wake says the builder is not done with that version and asks the first mate to start no review until that next report (`held` on its `carefulUnreviewed`).
Unread proof is the exception: row 0d wakes on a check-back report too and asks for the review that reads the proof, so that wake keeps the plain words that ask for the review.
A Careful builder's report call reads the version its branch holds commits of its own at (`ReportIntake.noteCommittedVersion`: commits not yet on the default branch, at the commit its working copy has checked out, after carrying a passed review to it when it is the same change, as publication does) once the report counts, before the turn ends, so the sort at the turn's end stays synchronous; the version is kept on the crewmate's runtime only, so a restart forgets it until the next report, and a review started or a verdict recorded since that read leaves the kept version owing nothing until the next report reads it again.
Row 0e also owes a review for an exact effect asked at the builder's version, even where a pass carried from an earlier version covers it or the branch holds no commits of its own, as a release's does (INF-15068): only a review at that version clears the effect, so the captain's card, their click and its start stay refused until one does (`docs/delivery-rigor.md`, "Visible validation effects").
A review started or a verdict recorded since the newest such effect was asked has read it, so it owes nothing more until the builder asks again; an open review gets the builder's report returned with the effect to clear instead (`Reviews.returnToReview`).
The crew status names the same wait on the builder's row: `waiting for its Careful review: committed at <sha>, no review open and no pass covering it`, or `waiting for its Careful review: exact effect <id> asked at <sha>, which only a review at that version clears, and no review open` (`IdleLadder.carefulUnreviewed`).
While the builder's newest report said its work still runs, as row 0e reads it, the line says `not ready for its Careful review yet` instead, that the builder is not done with that version, and to start no review until its next report without a check-back (`carefulReviewStatus`, INF-11989).
The crewmate's runtime keeps that reading (`workRuns`): set when a report call counts, before any relay wakes the first mate, and again at the turn's end, where closing text while a row 3 witness moves counts; in memory only, as the committed version is.
Unread proof keeps the plain line, as its wake keeps the plain words.
Row 0e sits below row 0d, which asks for the same review with the proof named, and above an open card, as row 0d does.
An independent repair assessment's report is not sorted at all: it is the host's own verdict on a kept merge (FI3-663, `docs/delivery-rigor.md`), and the host reads it and closes the assessment.

## When a wake may wait

A wake starts a turn at once, or, for a report that asks nothing of the first mate, rides its next turn while it is busy (`docs/inbox.md`, "Routine reports ride along").
The sort decides whether a report wakes;
the wake's own facts decide whether it may wait,
never the rule that answered,
so a rule above marked "may ride" still goes at once when the report carries something to act on.

## Reports that woke nobody

A report call the sort leaves quiet, or one a later call in its turn replaced, still says something the first mate has not heard (#2004).
The task keeps count of them, and its next report wake names them, so nothing wakes for a routine report and nothing in one is lost.

- **What is kept.**
  Each `report` call is numbered in the same write that saves its words (`TaskTurns.holdReport`):
  `delivery.reportCalls` holds how many were made,
  the number of the last one heard and the timeline events of the newest four.
  The words stay in the timeline, so the record grows by nothing per report, and a restart loses none.
  A turn's closing text is no report call and is never counted.
- **What the wake says.**
  Its last lines name the calls made before it that no taken wake covered:
  the newest three in a line each with their time and headline,
  a count of the rest,
  and the `tasks` read that holds them whole (`unheard` on the report's facts,
  `unheardReports.ts`).
  Among the newest four, a call that said the wake's own words is left out, since the wake says them.
- **What clears them.**
  A report wake the first mate took, once the turn that read it ends well (`InboxStore.onHandled`, `TaskTurns.reportHeard`), clears every call up to its own.
  A wake still waiting, or one whose turn failed, clears nothing, so the next wake names those calls again rather than lose one.
- **No wake of its own.**
  What a wake only catches the first mate up on is no part of its content identity (`docs/inbox.md`), so the same report made again is still dropped as a repeat.

**An ended hold is named too.**
When a turn ends the first mate's hold ("The idle ladder" below),
the record keeps the hold's reason and time (`delivery.endedHold`),
and the task's next report wake says the hold ended and to hold it again if it still applies.
A taken wake that named it clears it, and so does a new hold; the host never sets one again by itself.

`unheardReports.bounded.test.ts` runs every order of five reports, wakes, reader turns and restarts, and `crewTurns.unheardReports.test.ts` drives both through the real supervisor.

## Self-resolving work waits

INF-1550 implements B and C from INF-1540's approved audit, as the captain's answers to its review (INF-1554, F1 to F7) shaped them.
A work wait is a typed report declaration, `work_wait`: `owner`, the `end` fact, the current `observation`, and `cheapestWay` around it.
`outside: true` says its owner is a person outside the captain and crew, or an event they cause: while that report stands the task's posture names the owner and it rests at Working's end under waiting on others (`IdleLadder.declaredOutside`).
Missing ownership or an end produces a stall fact rather than an accepted quiet wait.
Two successive reports with the same owner, end and observation produce `repeated-wait`.
The sorter reads only the current and previous normalized report entries through `TaskService.lastReportEntries`; it does not decode unrelated timeline events or older reports.
A new observation ends that comparison; the host compares declared fields, never report prose.
Captain waits keep their existing card and gate semantics.
A work wait that names its end takes no idle nudge unless a captain reply waits for the crewmate's answer (INF-2600, "The rungs" below): the ladder's first wake still goes to the first mate at its time, and the stall card still follows two ignored wakes.

A stall is the first mate's only when nothing else owns the wait (F3, "if any watcher owns the wait, it is not a stall").
Row 4r sits after every owner the table reads: an open captain card, a running job, guidance its lane will deliver, a captured settle, a watched check or run, work underway, an account hold and a computer out of reach all keep the report quiet.
A row above it that wakes the first mate on its own, such as the gate's row 2c, carries the same stall facts on its wake.
A crewmate's own check-back owns its wait, with or without a job running (INF-7775 part B): a crewmate that waits for time to pass names it as `check_back` and the app's timer wakes it, so it keeps no background sleep, and no Claude client, alive only to be woken.
With nothing running, the check-back counts as a timed wait (row 3) for `JOB_BOUND_MS` from when it was set, as a sleep counts as a job, and no longer (`checkBackPastBound`, `jobWakes.ts`); the sort and the ladder's witnesses read that one rule.
Past the bound, one wake names the check-back to the first mate (`check-back-bound`, under `rule:job-bound`), once per check-back even across a restart, and the ladder climbs from its first rung; a turn that starts, such as the ladder's nudge, clears the check-back as any turn but a quiet look or a priority notice's does ("The quiet look" and "The priority notice" below).
If it still stands at its time, the sweep ends it with one `timed-wait-over` steer that restarts the idle episode, as for a check-back on a running job; a due check-back is never past its bound, so the ladder's reconcile, which runs before the sweep on each tick, leaves it for that steer rather than nudging.
The report tool's `check_back` words and the report's reply say the app wakes the crewmate then and that it starts no background sleep to wait, one rule for Pi and Claude crewmates.
`claudeTimedWait.live.test.ts` (opt-in, `INFINITARY_CLAUDE_TIMED_WAIT_LIVE=1`) holds that a real Claude crewmate served those words waits by `check_back` with no sleep, lets its client go, and carries on at the app's wake with its conversation read from the cache.

These observations live on the task's existing timeline, so a restart retains the comparison.
Reports retain work waits and recovery findings on their durable entries, not a second store.
Empty recovery findings are absent and never change whose turn it is.
The report owner keeps recovery strings within the existing short declaration band and recovery lists within the shared message band, retaining full details through the existing overflow pointer.
Long wait facts keep a content digest so clipping neither merges different observations nor makes identical observations appear new.
Routing reads those kept facts, and a combined stall/findings wake serves the recovery procedure once.

The first mate lists ways forward, takes the cheapest consent-free move, records its choice through the existing task verdict, and reads the next fact before taking another.
When its own ways run out or fail, it commissions one bounded read-only internal step on that project, with the stalled task's goal, branch, refusals and named evidence.
The step reports `recovery_ways` to the first mate and stops, with no captain card or edits.
Each finding names an action, its `approach` (`workaround`, `pass-hold` or `stronger-model`), the hold, evidence and next fact; the host adds the hold's registry basis and `needsConsent` (`recoveryConsent`).
Only a declared workaround can be consent-free (F7): passing any hold or choosing a stronger model needs the captain whatever the hold's basis, and so does a workaround of a consent-basis hold or of sign-in, which rests on an outside fact only the captain can supply.
A finding kept before approaches existed declared none and reads as passing its hold.
A finding whose hold or approach this build does not know, from a work computer on another build or a report saved before that hold was retired, keeps its words with no basis and needs the captain; it never refuses the report (`keptRecoveryWaySchema`).
No label authorizes bypassing a hold, makes a physical impossibility possible, or permits repeating an unknown effect.
Signing, releases, merges, destruction and new access retain their existing consent requirements.
The first mate asks the captain only after every remaining viable way needs that consent.

When the same wait stays stuck after the idle ladder's two wakes, the ladder's last rung raises the host's stall card as for any idle task (F1, "Keep the card for you after the last wake"; "The idle ladder" below).
The card keeps the question it already asks - a declared captain wait's, or none - and adds what the task still waits on: the newest report's work-wait observation.
Beside it the card counts the attempts the first mate recorded as verdicts since that report and quotes the latest; an older verdict is not an attempt at it.
Work that resolved or has an owner gets no card: a new turn ends the episode (a quiet look or a priority notice's turn is no new turn here, "The quiet look" and "The priority notice" below), and any witness above keeps the ladder from climbing.

A crewmate blocked only by its own host record or a merged host fix absent from the running app files a takeover rather than polling for an alpha.
A takeover's title begins `Take over:`, distinct from a must-merge-first `Continue:` filing (F2).
The first mate reuses an existing takeover or starts this one immediately with `branch_from` naming the old task and the original goal and user words, hands files on with `steer_crewmate files_from`, and links the tasks as related and with a `blocks` link from the takeover to the old task, so the old author waits on its successor.
No blocking edge runs from the old task to the takeover.
A fresh task retains the evidence and consent requirements; it is not permission to retry an unknown effect or bypass failed checks.

## The quiet look

#414's ask, as the approved plan for a waiting crewmate's cache shaped it: a Claude crewmate whose wake comes more than an hour after its last request read its whole conversation again at that wake, since the provider keeps its prompt cache for one hour from the request that last read or wrote it.
While a Claude crewmate waits for a wake the app times, the host sends it one quiet look inside that hour, as the first mate's quiet beat does for its own conversation (`docs/automation.md`, "The heartbeat"); both read the window and the cold share from `cacheHour.ts`.

- The waits that count are typed facts on the record (`quietLookWait`,
  `src/core/orchestrator/quietLook.ts`):
  its change's watched checks at the current version,
  those running on past the watch's bound included,
  a workflow run the app watches,
  or an at-time gate - its crewmate's check-back or the first mate's hold - due at 58 minutes or later,
  since the gate sweep may bring that wake a minute late,
  past the hour.
  A wait on an event the app does not time gets no look.
- A reviewer that waits for its builder gets one too (#2533),
  since the app itself brings the builder's answer back to it (`docs/review-handoffs.md`).
  `Reviews.builderWait` is the one owner of that wait:
  the reviewer's newest verdict is findings or blocked,
  or it passed the code and the live proof is still owed at that version.
  There is no look before a first verdict,
  while a card of either task is up,
  for a finding only the captain settles,
  once the merge is approved,
  or while either task is stopped, in the backlog or closing.
  A stop of a running turn is read off the task's timeline and counts until the task's next model request.
  The looks end once the builder hands its work back:
  the reviewer's assignment moved past what its verdict read,
  the answer at the same version was returned,
  or the return waits for the builder's computer.
  The words name the builder and what it owes.
  A review keeps no other wait,
  and its builder gets no look for a review that runs.
- A look is due on the 60-second tick (`CrewWatch.sendQuietLooks`) from 50 to under 58 minutes after the conversation's last request began, when Claude served that request and the conversation's newest cache write was the one-hour lifetime (`quietLookDue`).
  The usage ledger keeps both per row, `cache_lifetime` from the provider's own split of its cache writes and `request_started_at` from when the home heard the request begin (`docs/claude-client.md`, "The prompt cache's lifetime"), so a task on a computer that runs work is decided at the home from the rows its events record there.
  A decision question asked about the task, such as an action review or Check existing tasks reading its tags, is booked under the task's id too, and can land after the conversation's last request; its row names the question (`question`), so the look reads past it to the conversation's own rows (`UsageStore.cacheReadings`).
- No look goes after a five-minute write,
  on any other seat,
  or while a turn or continuation runs,
  a steer is parked,
  a row waits on its lane,
  or the task is not work,
  sits in the backlog,
  its lane is held (`CrewFacts.laneHeld`:
  a cost limit,
  an account,
  a move,
  an update or a computer out of reach),
  or its approved builder rests (`CrewFacts.laneRest`).
- Looks rest after four in a row with no other turn among them (`LOOKS_IN_A_ROW`), or after a look whose first request read under half its input from the cache or wrote the five-minute lifetime, until a turn of another kind; each ledger row of a look names its lane row (`quiet_look`), so a restart counts the same run.
- The look goes once per request it keeps (`quietLookOnce`) as the supervisor's steer, which records no `steered` event (`CrewSteer.recordSteer`): nothing shows on the task's timeline and the idle ladder never reads it as the first mate acting.
  The look's one-line answer is no Now line either: the kept session tells a look's prompt by the host's own opening words (`QUIET_LOOK_OPENING`), and `CrewActions.said` reads past its answer.
  Its words name what the crewmate still waits for and when the app wakes it, and ask it to end the turn with no tool call.

A look leaves the task as it was (`CrewTurns.beginTurn`,
`endTurn`):
the turn that reads only the look's row keeps the idle episode,
its clock and rungs,
the check-back or the first mate's hold with the gate that times it,
its event rule and its wait for an update,
and whatever the last report declared.
That holds whatever rides beside the look,
as long as each row moves nothing by being read:
a standing notice,
a priority notice,
or the reason its conversation is new after an app update,
a move or a change of provider.
`leavesTaskAsItWas` (`src/core/orchestrator/crewFacts.ts`) is the one owner of which rows those are;
a turn's start and end,
the idle ladder and a put-off's witness (`PutOffs.noteRowsOut`) all read it.
A turn that may carry on work a new conversation interrupted is an ordinary one,
whatever it reads,
so its closing words are heard:
an ordinary turn ends every wait as it begins,
so a task carried on with no wait standing is taken as one still at work.
The lane row says so (`carriesOn`,
read by `carriesWorkOn`),
since a retry,
a relaunch or a restart that waited for a model delivers the same row later.
A task that was only idle when it moved carries nothing on,
so its row says nothing.
The closing words of a turn that leaves the task as it was are no report: nothing reaches the record, the sort, the first mate or the feed, and no check-back is asked.
A look leaves a review as it was too.
A quiet turn does not move the reviewer to its builder's newest commit,
which may be half done,
unless the look opens a new conversation (`conversation-restart`),
which has read no assignment.
A reviewer that answers a look with a plain report settles nothing and wakes nobody,
while a verdict it types, a `needs_firstmate` it declares or a high follow-up it files counts as in any turn.
The builder's idle ladder reads a reviewer in a quiet turn as idle (`IdleLadder.reviewOpen`),
so a look never holds back the builder's own nudge.
A look its provider failed,
or that an update or a stop cut,
is dropped rather than sent again past the hour,
and wakes nobody,
while what rode beside it,
such as the reason its conversation is new,
stays on the lane for the next turn:
an update's pause of a look keeps no lane row to carry it on and writes no note or restart watch (`CrewUpdates`).
A report in a look, or a row its turn read that moves the task, makes it an ordinary turn, which moves the task as any turn does.
`quietLook.test.ts` holds the due rule over every combination of its facts;
`quietLook.crew.test.ts` holds the turn under a real supervisor,
a work computer's included;
`quietLook.reviewer.test.ts` holds a reviewer's looks under a real supervisor and real git;
`quietLook.reviewer.bounded.test.ts` holds when one is due over every state of a reviewer and its builder;
`quietTurn.crew.test.ts` holds it in a new conversation;
`quietTurn.bounded.test.ts` checks that no wait ends over every order of up to four rows,
every wait and every way a turn ends;
`crewActions.test.ts` holds the Now line;
`claudeTimedWait.live.test.ts` holds,
on this machine's own login,
that the wake after a look reads its conversation from the cache,
and the same for a reviewer and its builder's handoff.

## The priority notice

A change of a started task's priority reaches its crewmate once, as a `task-priority-changed` row naming the old and the new level (`src/core/orchestrator/priorityNotice.ts`, INF-17214), so it can act on it, such as asking again for a check that still waits its turn.
`update_task` is the one path that changes it, and `CrewSupervisor.notePriority` queues the notice in that edit's own transaction; an edit that leaves the priority as it was, a task not yet started and a closed one queue none.

- **One notice.**
  Changes made before the crewmate reads the notice fold into it: it goes from the level the crewmate last read to the latest one, and a change back to that level takes it off the lane.
  A notice is read once its crewmate's conversation took its words in (`input_read`), however that turn ends, and its row keeps that (`markNoticesRead`); one whose turn failed or was cut before that is still unread and folds with any change made meanwhile before the next delivery (`foldPriorityNotices`).
  A read notice is never rewritten: a later change, a change back included, goes as a notice of its own from the level read, and a read one still waiting for its retry waits behind it (`withoutOlderNotices`): it leaves the lane once the new one's turn ends (`dropOlderNotices`), and gets its retry when a change back takes the new one off first.
  On a lane held as stuck or after a crash ("A turn the app stops under twice" in `docs/inbox.md`), a notice that carries the hold stays through a change back until the hold is answered, and then goes unsaid.
- **Between turns.**
  A running turn is never steered with it, since a steer cannot be taken back or rewritten: a crewmate at work reads it as its turn ends, and an idle one at once.
  A started task in the backlog reads it with its Start.
- **The wait stays.**
  A turn that reads only this notice,
  or this one beside rows that move nothing either (`leavesTaskAsItWas`,
  "The quiet look" above),
  such as the reason its conversation is new,
  leaves the task as it was,
  as a quiet look does:
  its idle episode and rungs,
  its check-back or hold and the gate that times it,
  and what its last report declared.
  Its closing words are no report.
  A report in it, or any other row its turn read, makes it an ordinary turn.
- **Never dropped.**
  Unlike a look, a notice its provider failed goes again by the ordinary retry, and one an update paused goes back to the lane and is read in a quiet turn of its own.

`priorityNotice.crew.test.ts` holds it under a real supervisor through `update_task`, `priorityNotice.bounded.test.ts` checks what the crewmate is told over every order of up to six changes, turns, reads, failures and cuts, with the held words of the honest retry and the crash hold, and `tests/e2e/priority-notice.spec.ts` reads what a waiting crewmate's model is sent in the running app.

## The idle ladder

Captain-approved 2026-09-26 (the idle crew recovery specification, board answers Q1-Q9; it continues FI3-83, which stranded when a provider outage parked the captain's reply under a decision card and nothing ever read it again).
The sort above answers whose turn it is at the moment a crewmate REPORTS.
The ladder is the same question asked of every idle crewmate on every tick, whatever left it idle - a report, a failed turn, a restart, a job that never ends - so the host never has to name the situation.
The only trigger anywhere is the absence of a witness.

**One durable clock per task.**
`TaskService` (the one writer) keeps `idle_since` on the record: set at every idle boundary (a turn ending clean or failed, a resume that went idle), cleared when a turn other than a quiet look or a priority notice's starts.
Beside it `recovery_rung` (0 none, 1 nudged, 2 woken, 3 card raised), `recovery_count` (wakes sent) and `recovery_at` (when the ladder last acted).
A new turn starts a new episode and resets all of it - except the turn the ladder's own nudge started, which is the ladder acting (the steer is recorded as the supervisor's, and `onlyLadderSteers` reads that off the timeline), and a quiet look or a turn that reads only a priority notice, which leave the task as it was ("The quiet look" and "The priority notice" above).
That turn stays the ladder's when it also carries a row that moves nothing by being read,
such as a priority notice,
a policy,
override,
allowance or kept-copy notice,
or the reason its conversation is new (`leavesTaskAsItWas`),
so the steps go on climbing behind it.
A report, a chat message, a restart or a wall-clock jump does not reset it.

**One reconciler, one order.**
The tick and every idle boundary call `CrewWatch.reconcileIdle` over every live idle record, with or without a runtime.
The boot sweep runs the same pass a page of tasks per turn of the main thread (`CrewWatch.reconcileIdleInTurns`; both in `src/core/orchestrator/idlePass.ts`).
A pass writes the idle clocks it starts in one commit as it ends, since no other task's reconcile reads them: the boot sweep after a quit starts one per idle task, and one commit each ran every task-change listener once per task (INF-15928).
The order is the rule's own:

1. Closed: nothing.
   A started task in the backlog (INF-2062, `inBacklog`): the captain's turn, nothing, whatever else stands - it waits for a Start, so the ladder gives it no nudge, no wake, no card and no stall line however long it stays.
   One the captain did not stop is still begun work with no next move, which the next-move check below reads.
2. An open card currently waits for its author's answer **and nothing is deliverable on its lane**, no cut-off holds its account, and its computer is not out of reach: nobody's turn.
   Before the card check, as row 0 outranks row 1 above - a reply hides its card on the captain's screen while the core keeps it open, so the card no longer holds the turn, and a reply that can no longer be delivered is a stranded task, not the crewmate's turn.
   Not while every such card is a merge card of the task's own change whose crewmate posted an interim line since the captain wrote (`threadReworking`, INF-8206) and its rework is in flight - a background job, watched checks, an open review or a declared check-back: its answer is the revised card, which the app holds until the revised version is ready (`docs/card-threads.md`, "A reworked merge card"), so the turn falls to the steps below.
   When the nudge does name a merge card of the task's own change, it repeats the thread steer's merge-card rule: one interim line, then the revised card once the checks on the pushed version pass.
3. Its crewmate's last report asked the first mate to act (`needs_firstmate`), and the first mate has not acted on the task since (`askedFirstmate`, FI3-714): the first mate's turn, whatever card is up and whatever still moves, as row 0a outranks them in the sort - and after an unanswered captain reply, which the crewmate answers first.
   Nothing nudges the crewmate, which already did its part, and no card goes up; "A request the first mate leaves unanswered is raised again" below says what the ladder does instead.
   Work its crewmate declared finished with no card of its own up asks for the first mate's close the same way (`finishedNoCard`, INF-1428): its crewmate has nothing left to do.
4. A card with actions is up on the task - a crewmate's, a first mate's, or a host card such as the crewmate's sign-in card, which carries its task (`cardWord` counts any card with actions, whoever wrote it; every such card places the `captain` gate, `docs/card-authoring.md`): the captain's turn, nothing.
   Such a task gets no nudge, no wake and no timer however long it stays (FI3-81 "Leave as is").
   So does a wait its crewmate declared while any card of the task, a note included, is up (FI3-435), and work its crewmate declared finished while a card of its own is up (INF-731), or with none once the first mate acted on it (INF-1428): a nudge would ask a crewmate with nothing left to do.
   So does a task with a card put off until a task closes, a time, an Automation event or the captain's word, by the captain's Not until click or by its author's reply on the captain's words (`putOff`, INF-3846, INF-13176): an Automation rule raises the card again then, so the task is stopped by the captain and nothing nudges or wakes for it, unless the task a close put-off awaits is one nobody has started, which counts as a wait on unstarted work (`waitsOnUnstarted`).
   The witness lasts only until the task moves on its own after the click or the reply (`PutOffs.witness`):
   a check-back its crewmate reports,
   a steer that carried no put-off card's choice or reply,
   a turn that ended with its job still running and no `check_back`,
   or another lane row reaching the task,
   such as a job's end or a batch's or pull request's news;
   the put-off keeps the last two (`PutOffs.noteOwnMove`);
   a standing or priority notice moves nothing.
   From then the ladder, its job and check-back bounds and the report's sort read the task as if nothing were put off, a close put-off's awaited task no longer counting among its waits, while the card still comes back at its moment; the turn that only hears the choice moves nothing.
   So does a task whose waits end only in work the captain stopped (`waitsOnStopped`, INF-6853), unless the first mate owes the captain a card for it (`captainGateOwed`).
   So does a task whose own browser is in the captain's hands - paused for the captain's help, being taken, or the captain's (`browserWithCaptain`, counted in `decisionCardOpen`; `docs/task-browser.md`, "Taking control"): the captain's Return control is the crewmate's one wake, so the card behind it may already be answered.
5. Moving, nothing: guidance a turn will serve (including a row waiting out its backoff, `CrewFacts.servesTurn`), a background job inside its bound, a captured settle, a timed wait on its gate (a due one is the sweep's, on the same tick).
   So is every standing merge approval on the task that waits at its current version on something that moves without its crewmate (`keptMergeRests`, `mergeInLine`; INF-4497 finding 2, INF-8759, INF-10951): this person's batch line (`queue`), the merge queue where the project lives (`host-queue`), the review its host requires (`review`), its checks still running with none failed (`checks`, read from the kept checks reading of that version: a failed check, a check that waits to be started by hand or no reading at all is not this witness), or the host still working out the merge (`computing`).
   The batch or the host merges it from there, and a send-back, a failed batch of one, a removal from the queue, a failed check or, while the Pull request comments runbook is on, a reviewer's changes request wakes its crewmate with its own words; otherwise the captain is told.
   Its builder rests (`CrewSessions.restBuilder`, from the ladder's reconcile at each idle boundary): the conversation ends, the task's timeline says so once, and the task stays open and idle with its branch, working copy, saved conversation, approval, story and reviews; nothing ends while a turn runs, a background job of its own still runs (it may still move the approved version, as a send-back's repair committed in the background does, and its end is the next turn of the conversation the record names), a lane row is due or in flight, a settle or hand-over holds the task, its lane is held, the captain stopped it, or it waits in the backlog.
   While it rests with no conversation open, a host notice that asks nothing of it goes to the timeline once and leaves the lane, opening nothing (`CrewFacts.keepRestingQuiet`, `quietWhileResting`): the merge-line notice, checks still running at a version an approval covers, a refused merge whose approval still waits on one of these, a batch trial that did not start, an ended base approval, a closed dependency, a passed run, a job's bound, and a cancelled batch rebuild.
   Every other host row - a failed check or any other kind - opens a fresh repair conversation at Normal, except a row answering the rested conversation's own work, such as the end of a background job of its own (its exit, or one an app quit, crash or client end cut off), or a priority notice, which reopens it (`OWN_WORK_ROWS`); the captain's words bring back the builder's own and the first mate's the one that worked last (`docs/forge.md`, "A repair of an approved change"), and once the version moves or the approval ends every row goes as before.
   A checks wait is read again on the kept merge's own timer, so the change merges once its checks pass; checks still running when the check watch stops at its bound wake the first mate once for that version instead of the builder (`longChecksWake`).
   The ladder tells a crewmate whose conversation is still open of a line's wait once,
   in the nudge's place (`merge-line`,
   `tellMergeLine`),
   only while the approval does not rest (`keptMergeRestsNow`);
   while it rests the notice is one line on the task's timeline,
   a resting one hears nothing,
   and no stalled line goes on its crew entry.
   An approval waiting on anything else, a failed check included, is not this witness: its crewmate is nudged and the ladder climbs as for any idle crewmate.
   Nor is an approval whose version is no longer the task's current one (`keptMergeRests`,
   `currentVersions`,
   INF-9867):
   once the pushed version the host last read,
   unless that change merged (INF-18094),
   the builder's checked-out commit the host read ahead of its push (`unpushed`),
   or an open review's assignment (the builder's checked-out commit at its last turn),
   is one no standing approval covers (its approved head or an accepted repair),
   the wait on that newer version is the crewmate's,
   so the ladder nudges and climbs as for any idle crewmate and sends no `merge-line` steer.
   A repair assessment names no version here: its repair's own declaration settles the approval.
   A streaming turn never reaches the reconciler; the quiet watchdog owns it, and after twenty quiet minutes it first asks the crewmate's live session whether the turn still works, ending one that no longer does as interrupted so it reaches the reconciler (`docs/helper.md`, "Whether a turn works there").
   For a crewmate on another computer the question goes first and the alert after: the "may be stuck" note and the first mate's quiet wake wait for that computer's answer, and go unless the answer ended the turn here.
   That pass also answers the app's own reads still open "ask again", and names the call and any unread steer the turn waits behind (`docs/helper.md`, "What a quiet turn waits on").
6. The gate holds it for the captain and no card is up - a wait its crewmate declared with no card of the task up (INF-11): the first mate's turn.
   The clock is read, but the nudge never fires (the crewmate cannot act): the first wake comes at the nudge's time plus ten and carries the gate's own reason (`held: captain-gate`).
   The repeat and the host's card follow as below.
   It sits below the moving witnesses here, unlike row 2c: the report's own wake has already asked for the card, and the ladder only reminds once nothing moves.
7. A typed cut-off holds its account (`accountHeld`), or the computer that runs work it runs on is out of reach or not yet caught up (`outOfReach`): moving, nothing - the crewmate's turn comes when the account serves again, or once that computer is back and its work caught up here.
8. Otherwise nobody's turn, and the clock is read.

**A gate change restarts the clock.**
A `captain` gate placed or released on an idle record is an act on it, so `idle_since` restarts there and the rungs start over rather than firing on the next tick.
An ordinary note read or duplicate closure notifies its live author; when that starts a turn, its idle clock runs from the turn's end.
Putting a decision aside neither releases its gate nor starts an author turn (its rest words say it still waits on the captain and that Decline ends it), whereas Decline ends the decision and releases its gate; reading a marked saved answer still waits for explicit Done.
Rung 3 stays terminal.

**The rungs.**
Constants beside `STALL_WAKE_MS`, never settings; each is timed from the rung before, so a clock that already ran long still gets its nudge and ten minutes to answer it.

| Idle for | Rung | What the host does | Ledger |
|---|---|---|---|
| 10 min | 1 | One typed steer to the crewmate, once per episode (`IDLE_NUDGE_TEXT`, `idleNoteNudgeText` naming the newest note while one is up, or `idleThreadNudgeText` in the step-2 case, naming each card whose captain reply waits so the crewmate answers that card rather than another of its own, INF-990 friction 4). A task marked an internal step (`shape.internal_step`) whose deliverable is not a change is asked for its answer and told it takes no merge card (`IDLE_STEP_NUDGE_TEXT`, or the note's words with `step`; FI3-801); a marked change, which still ends on a merge card, takes the ordinary nudge (INF-4574). Any other task whose deliverable is an answer is told it takes no merge card and asked for its answer card or a report with `finished` (`IDLE_ANSWER_NUDGE_TEXT`, or the note's words with `answer`; INF-1732). Skipped when the last turn failed at the provider: the retry owns that. Skipped in nobody's turn when the newest report declared a work wait with an end (INF-2600): the crewmate already said what blocks it and what ends that, so the next turn, when the end or any other change starts one, opens a new episode with its own nudge. | `rule:idle-nudge`, routine |
| 20 min | 2 | One wake to the first mate carrying the ways out as a hold does (`holds.ts`, `idle-stall`: steer, link it to the task whose close it waits on, park in the backlog, hold until a time, cancel, discard), as typed facts rendered where served (`docs/inbox.md`, "The wake envelope"); while a note is up it names the note, never "no card up", and in the step-2 case it names the cards whose captain reply waits; after a nudge skipped for a wait with an end, it says so and carries that work wait (`wait`). | `rule:idle-wake`, captain |
| 50 min | 2 | The same wake again, "the second time", if the first was ignored. | `rule:idle-repeat`, captain |
| 80 min | 3 | The host raises its own card on the task, in place of any further wake, when the captain owns its wait or nobody does ("Who owns a wait" below). Another task, a timer, a job or someone outside owns it: nothing. The first mate owns it: the wake again, each time it is ignored, never a card, and that wake says nothing of one. | `rule:idle-card`, captain |

A wake is **ignored** when thirty minutes pass with no first mate action on the task, read from its timeline: a steer, an interrupt, or a card of its own (a settle that went through closes the task).
The thirty minutes count from the later of the wake's delivery and the first mate's last such action.
A wake still waiting on the first mate's lane - its seat paused on a cut-off, or the lane backing off after a failed turn - is not ignored: nothing has read it (the owner's Q2 a, W1 S9, backend-neutral).
The ladder holds its clock at each tick the wake still waits (`InboxStore.holdsUndelivered`), so the thirty minutes start at its delivery, and a paused seat's one card speaks for the pause instead of a stall card per idle crewmate.

**The host's stall card** (`card-stall-<task>`, author host, so it presents as attention): a captain decision of 2026-09-26 that revises the card rule
- the first mate let two wakes go, so the work cannot move without the captain.
  Its title says how long ("<title> has been stuck for 1h 20m"), its body what the crewmate last said or the problem its last try ended in, what the ladder already did, what each button does, and that anything else goes in a reply.
  When its newest report declared a work wait, the body also says what it still waits on and the recovery attempts the first mate recorded since ("Self-resolving work waits" above).
  When the task's record knows its current pull request, both its number and its page (`currentChange` and `delivery.prUrl`), the body names it as a link ("Its pull request is PR #412."), since the words it repeats from the crew name a pull request only as plain text (outside issue #407).
  **Nudge** is the nudge again with the captain's authority (host op `continue-task`, naming a note up as rung 1 does), **Back to backlog** parks the task where its wait shows (host op `backlog-task`, `HostOps.moveToBacklog`; `docs/task-board.md`, "A started task in the backlog"; it took Keep waiting's place, the captain's pick on INF-3143's build, since a card holds three buttons), while the minus only puts it aside with its gate still held, **Discard** is the host's `settle discard` with the unlanded-work guard, whose refusal names its ways like any settle refusal (INF-1670: the captain removed Drop task and left nuanced operations to the reply).
  A task held after the app stopped under its turn twice gets the card without Nudge, Back to backlog its default, since Nudge would run that turn again; the host refuses `continue-task` on it from any button (`HostOps.continueStuckTask`; `docs/inbox.md`, "A turn the app stops under twice").
  A reply under it goes to the first mate, which answers in its thread (`docs/card-threads.md`, "Who answers a card").
  While it is up the task is the captain's turn and nothing repeats.
  It leaves on a choice (putting it away keeps its card minimized, and the task's standing line stays), when the task moves (a new turn retires it, unless a reply under it still waits on the first mate's answer), when the task goes back to the backlog, or when the task closes.

**Parking an unchanged blocker** (INF-3143, the captain's direction A, "Park it where it shows up"): every Nudge or steer starts a new episode, so a blocker no steer can change would run the ladder again and again.
The backlog is where such a task rests: the stall card's Back to backlog and the stall wake's park way (`update_task` `start_policy` on-request) both run `HostOps.moveToBacklog`, which takes the stall card down, and no rung of the ladder reads a task in the backlog.
The first mate parks a stalled task on its own judgment when the blocker is one no steer will change, as well as when the captain asks.
News from the app that reaches it there wakes the first mate once per stay (`backlog-news`), so a blocker that changes is not missed.
A park the captain did not ask for is still begun work with no next move, which the next-move check below reads.

**Holding a started task until a time** (INF-5145): a task that only waits on something no message speeds, such as a long run on another computer, is held rather than parked, so it stays started and no reminder or stall card counts against it.
The first mate's `update_task` `hold` takes the latest time it ends and one line of what it waits for, and writes the task's `at-time` gate (`TaskService.turns.hold`); the stall wake offers it as a way beside the park way, and `hold` null lifts it.
Its reply gives the time in this computer's zone, never UTC alone, and names each task a `blocks` link already holds the task on (`TaskGraph.waitingOn`), so the first mate sees a hold that would repeat a link; the host judges nothing about the hold's words.
The hold owns the task's next move, as a park does: it replaces any check-back the crewmate set, so its end is never read as the crewmate's own check-back, and it starts the ladder's rungs over, so a task held after a stall wake no longer reads as stalled.
It is refused, with nothing written, for a task not started, a task in the backlog (nothing reaches it there, so the hold could never end), a task whose turn is running, a task whose gate waits on the captain or an allowance, and a time already past.
While it stands the gate is a timed wait (row 3), so the ladder neither nudges, wakes nor raises its card, except for an unanswered captain reply, as the next sentence says; if it still stands at its time, the sweep clears it into one `timed-wait-over` steer, as a check-back's end is.
A captain reply the crewmate has not answered still outranks the hold ("A current unanswered captain reply outranks the open card" above): the hold is written and its time still ends it, but the ladder keeps nudging and waking for that reply until it is answered, since the captain's words come before any wait.
Any turn of the task ends it at the turn's start, with no steer at the time it would have ended, so a hold never hides a task that is working again; the task's record names the hold's reason with its time.
A hold can also end sooner on an event (INF-5145 part 2): `hold`'s `on_event` names one as an Automation event rule does, and a one-run rule tied to the task ends the hold with one `timed-wait-over` steer naming what arrived, on its own (`docs/automation.md`, "A rule that ends a hold"); an event nothing connected tells is refused with the hold, and whatever ends the hold first takes the rule away.
A hold can also end on the app update it waits for (INF-5578 finding 4): `hold`'s `on_update` names the version, or none for the next newer one, and the hold keeps the computer the task runs on, the version that computer ran when held and the version named (`TaskGate.update`).
Each time a computer says which version it runs - the home computer at each start, a computer that runs work at each welcome - every started task held for an update there that this version meets hears one `timed-wait-over` steer naming what was installed, and its hold ends (`HoldRules.appRan`).
It is refused, with nothing written, when no version is named and that computer's version is not known, when the version named is not one, and when that computer already runs it.
A row waiting on such a task names its hold where the wait stops ("Naming a wait" in the design skill's NowPanel), so the captain sees what the line of work waits for without opening each task.

**The first mate's closing note** (INF-547, the captain's choice of 2026-10-19) is another card the host raises about work: started work the first mate closed without the captain's click, when it is the answer to the captain's message, at most one for each message (`docs/task-capture.md`, "How a message ends").
It carries the first mate's own sentence, has no actions, places no gate, and no rung reads it (`docs/card-authoring.md`, "Work that closed without the captain's click").
Work no message of the captain's covers gets it only for a merge or a release (INF-1467).

**A request the first mate leaves unanswered is raised again** (FI3-714, filed from FI3-710).
A crewmate's request that the first mate act wakes it once, when the report is made (row 0a).
A woken turn that ends without acting on it used to leave the request with the crewmate's open card holding the turn, which nothing climbs past.
So while the request stands - from the report that asked until the crewmate's next turn starts - and the first mate has not acted on the task since, the reconciler reads the first mate's turn (step 3).
The first mate has acted when an event of its own lands on the task's timeline after the request - a steer, an interrupt, a card, an answer, a change, a link, a close - never the `decided` record each of its turns about the task leaves, or when a task built on it (its basis, by key or id) or under it (its parent) is created or started since, whether that task is still open or has merged or been dropped (`IdleLadder.firstmateActedSince`, INF-976), or when a task it waits on (a `blocks` link, which a report's `waits_on` records) is started since (INF-8303's finding 2).
A task created or started before the request answers no later one.
What the act was is never judged, only that one took effect, as answer delivery judges a captain message (`docs/task-capture.md`).
Work declared finished with no card of its own up is raised the same way, from the report that declared it, its `idle-asked` saying it waits for the first mate's close (INF-1428).
The report's own wake (row 0a, or row 1a for finished) counts as rung 2's first wake, sent when the crewmate asked, and the rung's rules run from there.
The clock holds while a wake about the task waits on the first mate's lane.
Each thirty minutes without an act bring a reminder, `idle-asked`, which says the request again in the crewmate's words beside its report (`rule:idle-repeat`), two in all (`ASKED_WAKES`).
The report's wake and each reminder name the work already built on the task, open or closed, with its status, closing reason and change (`TaskService.graph.builtOn`), so the first mate reconciles them before it files or starts more (INF-976).
Nothing nudges the crewmate, and no card goes up: the captain chose on 2026-10-10 that the app reminds the first mate itself rather than ask the captain to send what it can send.
After the last reminder nothing more is sent, and the task's crew line carries its `stalled` fact, as it does from the first reminder on.
An act of the first mate's ends all of it: the next reconcile restarts the clock, once, read off the record - the ladder's last act fell after the request and before the act (`endAnsweredAsk`).

**Finished work still open an hour on** (INF-4072, finding 4).
An act that is not the close ends the reminders, and nothing else would say again that the work is finished and open.
So an hour after its crewmate declared it finished (`FINISHED_OPEN_MS`), a task still open gets one wake to the first mate, `finished-open`, once per finish even across a restart (`docs/inbox.md`, "Once per fact").
It names how long the task has stood finished and each message still waiting for its crewmate, which holds the first mate's close, with the `drop_waiting` way to drop one (`docs/task-record.md`, "One close as done").
It does not go while a reminder is still owed (step 3), a card with actions or the crewmate's own card is up, a settle is under way, a put-off still holds the task, or the task waits in the backlog: each is someone's turn already.
It nudges no crewmate and raises no card.

**Every captain turn sees it.**
Once the ladder has acted and while the turn is nobody's, `crew_status` carries `stalled 1h 20m · 2 wakes`, and the task's crew row in the first mate's context carries the time the idle began and the wake count.

**Restarts and sleeps.**
The clock is the saved `idle_since`; a record from before the clock, or one a quit interrupted mid-turn, starts its clock at the first reconcile that sees it.
A record overdue when the app opens acts at the boot sweep, coalesced with its siblings into one first mate turn (`WAKE_COALESCE_MS`); the rung and count survive, so there is no storm.
The boot sweep runs on turns of its own once the timers due as the start finishes have run (`recoverAtBoot`), and the core's start waits for it.
On one turn with the start, the two are one stretch of the main thread that comes near the freeze line on a slow processor (INF-15995, `docs/freeze-recorder.md`).
On a turn of its own, the whole sweep still held the main thread about 0.15 s on a record of 1,600 live tasks (INF-17647).
So it takes a few started tasks a turn, then the parts the next-move check reads, a page a turn.
Each page reads its tasks as they stand on its turn, and the check's last turn reads again the parts whose card is up before it takes a card down.
The rows it reads are read on the database thread first (`docs/task-record.md`, "The kept copy").

**A bound on background jobs as proof of life** (the captain's Q9): a running job counts as moving for `JOB_BOUND_MS` (the turn's own two-hour bound) and no longer.
Past it, one wake names the job's command (`rule:job-bound`), once per job even across a restart (`docs/inbox.md`, "Once per fact"), and the job stops counting, so the ladder climbs from its first rung.
Nothing kills the job - the bound demands inspection, never an automatic kill.
The job registry exposes the oldest running job per owner (`JobManager.oldestRunningJob`).
The home also considers the oldest declared run in a task's fresh heavy-run line, whether waiting or running; while the task has one, its bound counts that run rather than the older shell or client job that declared it and wraps it.
While a run of the task waits in its line, no job of the task gets this wake, though the task stops counting as moving all the same: its computer's line wake tells the first mate when the task could move (`docs/heavy-runs.md`, "Capacity and pressure").
A waiting run counts from when it joined the line, and a running one from when the line admitted it, so its wake means it held the line past the bound; both use the elapsed age on the computer that owns the line rather than comparing the two computers' clocks.
A bound wake for a declared run names the hold, so a new age sample cannot repeat it.

**A check-back on a running job** (INF-1244): a silent job counts as moving for its whole bound, so a crewmate whose turn ends with one running names when it looks again.
Its report's `check_back` carries the minutes until then and what it waits for; the host keeps it on the record (`delivery.checkBack`) and sets the task's `at-time` gate, so the task reads as moving until then (row 3) while its job runs.
At that time the sweep ends the wait with one steer that names the task's oldest running job, its command and how long it has run (`timed-wait-over`); a check-back with no job behind it ends with the same steer, without a job ("Self-resolving work waits" above).
While the heavy run that job declared still waits in its computer's line, the job runs but its program has not started (#516).
The steer then says so, how long the run has waited in which computer's line and how many runs wait ahead of it.
It names what the run starts once, its line's `reason` or the disk holding its work (`crewJob`, `jobWakes.ts`).
It asks the crewmate to stop the job if it no longer needs it, rather than to judge its progress.
A check-back reported while a card of the task waits on the captain still wakes its crewmate at its time (#1318):
the gate is one slot and stays the card's,
so the sweep reads the check-back's time beside it from `delivery.checkBack` and sends the same `timed-wait-over` steer,
saying the card still waits on the captain and asks nothing of them (`TimedWaits.endCheckBackUnderCard`).
The card, its gate and the task's Waiting on you stay as they are: a check-back hides no card.
A card can also leave before that time without starting a turn on the task,
as the first mate's own card about it does when answered;
the slot then goes back to the check-back's `at-time` gate (`IdleLadder.syncCaptainGate`),
so it is a timed wait like any other from then on.
A check-back's steer goes once,
whichever gate stands at its time and even across a restart (`checkBackOnce`,
`docs/inbox.md`,
"Once per fact"),
and one that cannot be delivered is tried once per launch.
A job that ends first, or any other turn, clears it with the rest of the report's declaration.
A turn that ends with a job running, no `check_back` and no wait on the captain or finished work leaves that moment on the record (`delivery.jobLeftAt`).
Fifteen minutes after it (`JOB_ASK_MS`),
the idle reconciler sends one steer asking for a time,
once per job (`check-back-ask`, `TimedWaits.askAboutJob`),
if the job still runs.
It counts from the turn's end rather than the job's start,
because the job's own end or other news starts a turn within that time most often,
and any such turn clears the moment.
A restart keeps it,
so a job on a computer that kept running is still asked about.
The question waits while something else will wake the crewmate or holds its lane:
a hold,
a put-off,
guidance a turn will serve,
a browser in the captain's hands,
a withheld account,
a computer out of reach,
a settle or a stay in the backlog.
It names a waiting run's wait in the same words, in place of how long the job has run.
A check-back later than the bound never silences it: the job bound stays the backstop.
`crew_status` and the first mate's crew line carry the oldest job's age and command (`job`), how long ago the crewmate last reported (`reported`) and the check-back (`check_back`).
So the first mate reads durations rather than guessing them; a job whose heavy run still waits in its line reads `waiting in line` there instead of `running`.
A job this Mac cannot see is named as its runner names it: a computer that runs work names its Pi shell's oldest job with the count (`docs/helper.md`), and work no one named is a Claude client's here or that computer's by name (`unnamedBackgroundWork`).

**A provider outage is not idleness.**
A turn the provider failed releases its guidance for the honest retry (`docs/inbox.md`), so the row stays deliverable and the task reads as moving; the retry's own wakes (the first failure, fifteen minutes still down unless the plan's allowance ran out, recovered) are the first mate's news of it.
A lane stuck at its provider is the exception (`docs/inbox.md`, "Stuck at its provider"): its kept rows are not deliverable, so the task reads as idle and the ladder climbs from it while the first mate has not answered its `provider-stuck` wake.

**Nor is a cut-off.**
A lane whose account a typed cut-off holds keeps its guidance (`docs/inbox.md`, "A lane on a withheld account"), and the hold is its own witness (`accountHeld`), read after the gate: the crewmate's own turn reads as moving, so nothing climbs - not even the thread nudge, which nothing could answer yet - while a card the first mate owes is still owed and its reminders still come.
The account speaks for its lanes: one `provider-cut-off` wake when a typed cut-off pauses them and one `provider-back` when it ends, each once per cut-off even across a restart, each recorded as a `sort` row per task it names (`rule:provider-cut-off`, `rule:provider-back`) with its facts.
The still-down wake stays quiet while a cut-off stands.

**Nor is a computer out of reach.**
A task whose crewmate runs on a computer that runs work, while that computer is out of reach or back and not yet caught up, is its own witness (`outOfReach`, `CrewFacts.outOfReach`), read where `accountHeld` is: its turn goes on there unseen, so nothing climbs and the quiet watchdog skips it, while a card the first mate owes is still owed.
The feed says once that the computer is out of reach and once that its work caught up (`docs/helper.md`, "The home's side").

No model is in the loop (Q5): every step is code over typed state, and the ledger rows are the evaluation set any later model question is measured against, in its own captain call.
Nothing here closes, lands, merges or discards anything.

Two edges carried from the specification: the card map and the card store are written by adjacent synchronous calls, not one transaction - a crash between them is the window the gate sweep already tolerates for first mate decision rows.
A crewmate declares a wait with `report`'s `waiting_on_captain`, which stores `delivery.captainWait` (`TaskService`); a typed wait on work nobody has started is row 2a.
The host does not parse a free-text "I am waiting on X until Y".

## The next-move check

INF-3846, the captain's ask to find why a workstream paused half way and broke continuity, and to avoid it by design.
The ladder's rungs read started crewmates; a part of begun work that waits for a start had no reader, so a workstream whose next part was filed on request, or whose started part was parked, stopped with nobody told.
The check (`NextMove`, `src/core/orchestrator/nextMove.ts`) is the same pass widened to those parts, with no queue, timer or scheduler of its own.
It runs at the end of `IdleLadder.reconcileIdle` inside its projection, and at the end of the boot sweep on turns of its own.
Any write clears what the pass read ahead, even one that changes nothing, and the check would then read every open part again row by row.
So the check reads ahead again just before it runs, which reads only what a write earlier in the pass cleared (INF-16413), and it runs before the pass writes the idle clocks it started (INF-15995).
Each task's start go is read through an index whose rows are the go lines alone (`task_events_start_go`), never by testing every note and status line of the task.

It reads live work that waits for a start: open work on request, and started work in the backlog.
A delivery step, a review task and a parent whose parts do the work are not read (a task that delivers an answer is read itself, since its parts are never read in its place).

Each part is read through its wait's owner ("Who owns a wait", below), the same for open work and for started work in the backlog.
A part whose wait another task, a timer or a job owns is not read, since that owner's own move wakes whoever comes next; one the captain owns is held for them.
A wait the first mate owns, or one someone outside ends, is read on, but never reaches the captain.

The first mate's `update_task start_now` of started work in the backlog with a wait not closed done is refused as open work's start is, naming that work (`HostOps.startRefusal`); the captain's own Start still starts it.
Such a part is begun work when, at its own level or at any level of its live parents above it:

- that parent or another part under it started building work (a task that delivers an answer, `shape.deliverable` `answer`, is not building work, and a dropped part does not count), so a part under a sub-task of begun work is begun too;
- started work waits on that level through a `blocks` link, or through a put-off of the captain's until that level closes (`docs/card-authoring.md`, "Not until"), directly or through open work that is begun itself; or
- it started itself and went back to the backlog.

A part whose first start already had a go (`TaskStarts.hadGo`: the captain's Start or queue, the first mate's start, or the start as is) is begun before any walk, whatever its parents' state (INF-16076, part failed-start-nets).
A start that failed and put it back on request is then read like any begun part: held while it waits on live work, and once that wait closes it stands, so the first mate hears and the captain's card follows as below, even when the plan that filed it has closed.

Work the captain stopped is never the reason: a started part or a waiter they parked, or one under a parent they stopped, makes nothing begun.

Ideas filed for later stay exempt: on-request work on its own, or under a task that delivers an answer, is not begun, whatever started above that task - the walk up through live parents ends at a task that delivers an answer, as it ends at a closed parent - unless its own start already had a go.
A crewmate's filing the first mate reads is read anyway until they judge it ("A crew filing nobody judged", below).

Begun work is always in one of three states, and a part in none of them stands still:

1. Moving: open work when-ready, open work held at a gate (a wait for a time, a quota reset or a computer starts it by itself, and a captain gate naming a card holds while it is on the stack or put aside), or started work out of the backlog.
2. Waiting on the captain with a card up: a decision card of the task's that is not the check's own, a first mate decision of its own that names the task in `related` (its decision record, open while the card is up, links to the task; INF-4165 finding 3), a marked saved answer, a declared wait on the captain with a card of the task up, or its browser in the captain's hands.
   A card the captain put aside keeps their turn.
   A card waiting for a merge, an answer or a writer’s close-out does not.
   A card of the task's, or of a parent above it, put off by the captain's Not until choice or by its author's reply on the captain's words counts too (`putOffsOnTasks`, `PutOffs.onTasks`): the host raises the same card again at its moment, so no wake or card about the work comes before then.
   A put-off is not a stop: work put off is still a reason other work is begun, and the task a close put-off waits for is read as begun through it, as a `blocks` link's is.
3. Stopped by the captain (`TaskStarts.stoppedByCaptain`): the newest line that stopped or started it is the captain's own move to the backlog or to on-request, or the first mate's record that the captain asked for the wait (`captain_stop` on `update_task`, or on `create_task` when the captain chose to file the work for later, `TaskStarts.declareCaptainStop`); a started task's line counts only from its current stay in the backlog, and a later line that sets its start policy, whoever wrote it, ends the stop.
   Only the captain's words, or a card choice that says to keep the work waiting, ask for that wait: a Not now or other declines choice with no words of theirs is no pause, since it changes nothing about the part, and every text that tells the first mate when to record `captain_stop` says so (`CAPTAIN_WAIT_WORDS`, `src/core/prompts/captainWait.ts`; #1466).
   The stop and its time both seek the newest qualifying line in the stop-line index, not the full timeline, and timeline compaction never folds such a line (`docs/task-retention.md`).
   A part under a parent the captain stopped is stopped too.
   A part they stopped that is left as its parent's last open part asks them once whether to start it ("The last part the captain stopped", below).

A standing part's stay begins at the newest typed fact that left it standing, read from the record and never stored: its creation, its newest line that stopped or started it (a board move, an edit of its start policy, the first mate's record of a captain stop, or a failed start that put it back on request), its move to the backlog, the close of the last work it waited on, and the start of the work that made it begun or the moment a put-off that made it begun was kept.
The end of another card about it, a first mate question naming it included, begins no new stay: an answer that left it waiting changed nothing about the part, so the wake and card that stay already had do not come back (#1001); it only restarts the settle time, so the first mate's turn on that answer is never raced.
Once it has stood for `STALL_WAKE_MS`, counted from the newer of its stay's start and the end of another card about it, and no news about it waits on the first mate's lane, the first mate gets a typed `next-move` wake (`rule:next-move-wake`), the first once per stay (`docs/inbox.md`, "Once per fact"), naming why it is begun, telling it to read the task's history for a pause the captain asked for in words or by such a card choice and record that stop, and otherwise only the moves the tools take for its state (INF-15889's plan, part wait-owner): a start; a `link_tasks` blocks link from the task whose close ends its wait, which on open work is `update_task` `start_policy` when-ready with `blocked_by` naming that task in the same call; a close when it is no longer needed, which is `update_task` drop with `replaced_by` on open work and, since a drop is refused on started work, `settle_task` done why `carried_on` or discard there; and a card to the captain naming it in `task_id` only when the captain owns the wait.
Started work in the backlog whose wait was on work that closed without finishing names that work (`dropped`), since no close will end that wait and its start stays refused while that edge stands: the wake names moving the wait onto the work's carrier with a `link_tasks` replaced-by link, or removing the dead edge.
When started work in the backlog stands again because the last work it waited on closed done, its wake names that work (`cleared`) and says that `update_task start_now` with reason naming that close starts it, which its line records as the reason (#357's "first mate citing your words or a cleared reason"); the backlog's own news of the close reaches the first mate only once per stay (`docs/task-board.md`, "A started task in the backlog").
A part its crew stopped (`docs/task-board.md`, "A stop the crew declared") is not stopped by the captain, so it stands still too: its wake and card name who stopped it, why and until, the wake tells the first mate to start it only on the captain's words or once what it waits for has cleared, and the card says nothing returns to review until it starts.
The wake leads with the stop's owner: work it waits on, which reaches the wake only once that work closed; the first mate, which does what the stop waits until and starts it naming that; someone outside, which ends the wait before a start naming it; or the captain, the one owner whose wait the wake sends to a card for the captain.
The wake asks for one outcome (INF-15889's plan, part owner-first): start it, link it, settle it, or, only when the captain alone can give what it needs - a choice, consent, a sign-in, money or a device - put that question on the first mate's own card naming it in `task_id`, or on the task's crewmate card when one is up (the first mate revises it or steers the crewmate to ask there, since a second card beside a crewmate's is refused), and record which with `update_task` `captain_part` (`TaskStarts.declareCaptainPart`, a note line on the task with ref `captain-part`).
The tool refuses `captain_part` while no decision card - the first mate's own or the task's crewmate card - asks the captain about the task; while that card is up the captain holds the part, and its close counts as another card's end, so the wakes before it count as answered.
When a wake goes unanswered for `IDLE_IGNORED_MS` and the part still stands, the first mate is woken again, each wake a once-name of its own (`next-move:<stay>:again:<n>`), with no news about it waiting on its lane between them.
A wait the first mate owns is only ever woken this way, each repeat time while it stands, and its wake says so; one someone outside ends is told once a stay.
Any other part that still stands after `NET_WAKES` (two) unanswered wakes gets one host card, the captain's safety-net answer on the plan: `card-next-move-<task>` (`rule:next-move-card`), saying the first mate was told twice and did not answer; Start it starts the task (host op `start-task`), Leave it only closes the card, and a reply goes to the first mate.
The card's raised line on the task's timeline keeps it to one per stay, so Leave it does not bring it back until a new stay begins; timeline compaction never folds that line, however long the timeline grows (`docs/task-retention.md`).
A state answers it, never a turn ending: the card comes down at the next pass once the part moves, the captain holds it, the captain stopped it or it closes, unless a reply under it still waits on the first mate.

### Who owns a wait

INF-15889's plan, part owner-first, on the captain's words that the first mate resolves such gaps itself rather than letting a meaningless decision reach them: a question reaches the captain only when the captain owns the wait.
One reader names each task's owner (`WaitOwners.ownerOf` in `src/core/orchestrator/waitOwner.ts`), and the next-move check, the idle ladder's third rung and the repeats of the waits on the first mate's go read it; the close refusals count a captain gate as the captain's only while its card holds their turn, as `gateOwner` does (`gateOwnerWords`), while their other gates keep the shared hold reading (`taskHolds`), and the start refusals read its chain end (`chainHead`).
Each owner is read in this order:

1. The captain: they stopped it or a parent above it, a card of it asks them, a first mate question names it, they put it off, a marked saved answer waits, or their hands hold its browser.
   Open when-ready work whose every unfiled plan was saved for later is theirs too: an open build on request names the plan as its basis, and only their Start on it files the parts.
   The first mate's go (row 6) is read next, before the waits, since the waits of work that awaits it closed or merged apart.
2. Another task: it waits on other work (`TaskGraph.waitingOn`), any wait on open work and only a live one in the backlog, since on open work a wait that can never clear has its own wake (`dead-gate`), which reads no started work.
   The owner names the chain's end (`chainHead`): following the first live wait at each step to a task that waits on none, so a waiter behind a chain is read through to the one task whose move ends every wait behind it (#1250).
3. A gate's owner (`gateOwner`): a time, an app update or a quota reset on open work is a timer's, which the gate sweep ends; its crewmate's check-back is the job's inside the bound a job has; a captain gate naming a card held from the captain is theirs.
   On started work outside the backlog, the idle ladder's own work, a check-back past that bound with nothing running has no owner, so the ladder's backstop for it still reaches the captain after the first mate's silence (`checkBackPastBound`, INF-1244); in the backlog a timed gate keeps its owner.
   Nothing ends a quota-reset gate on started work, and a captain gate naming the host's own next-move or last-part card is the question this reading decides (the ladder gates started work on every decision card about it), so neither has an owner.
4. A job running for it inside the job bound (`IdleLadder.jobInBound`), whose exit is news the first mate hears.
5. Its crew stop's owner (`docs/task-board.md`, "A stop the crew declared"): the first mate, or someone outside.
   A stop naming the captain is not theirs until a card asks them (row 1), so until then it has no owner and the first mate is woken to put the question up.
6. The first mate: a task assigned to it (`docs/task-graph.md`, "A task assigned to the first mate"; #1799), or open when-ready work that waits for its go (`TaskGraph.awaitsFirstmateGo`).

No owner means nothing will move it until the first mate gives it a move, so the first mate is asked first and the captain only after its silence.
The waits on the first mate's go have wakes of their own (`carryWaitsOn` in `startWakes.ts`: `nothing-merged`, `tag-projects` and `plan-parts-wait`), and each comes again every `IDLE_IGNORED_MS` while the reader still names the first mate's go and nothing about the task waits on the first mate's lane (`firstmateRepeat`), never as a card; once a card asks the captain, or every plan it waits on was saved for later, it is told no more.
The first mate's start of a waiter behind a chain is refused naming the chain's end and its state, so the start goes to that task (`HostOps.startRefusal`).

### A filing the first mate reads

`firstmateReadsFiling` (`src/core/tasks/filingPriority.ts`) says which filings the first mate reads without being asked:
one at high or urgent priority,
and every one an unsafe data reader files,
since a reader sets no priority of its own (`docs/task-graph.md`,
"A filing's priority").
Its three readers are the report's sort, the next-move check and the filing's wait words.

A report whose turn filed one always wakes the first mate (row 2).
Where a quiet row would answer first,
such as an open card on the task (row 1) or a reply its crewmate owes (row 0),
the filing still wakes:
those rows say whose turn this task is,
not the one it filed.
The result names the row it woke past (`outranked`), and a program's part held there stays open.
A report the app takes itself never reaches the sort - a review's,
a plan critique's, a repair assessment's or a finding's advice - so the filing wakes them once the app is done with it (`ReportSorting.wakeForFilings`),
in a wake that names the task the report was for and says only what it filed needs them (`filedOnly`);
a review's report that already wakes them lists its filings in that wake instead.
Ongoing work in the personal workspace, whose reports are quiet, is sorted when its turn filed one.
A normal filing alone never wakes the first mate: the report is sorted as if it filed nothing, a relay already made sends no second wake, and a fix returned to its reviewer sends none.
Any wake the report makes lists every filing of the turn with its priority and whether it blocks the task (`filedText`).
A turn that ends with no report, or whose provider failed it, sends no wake; the check below brings such a filing back.

### A crew filing nobody judged

#690's plan, part 2: a crewmate's filing waits on request until someone asks for it, and nothing read it again once the first mate left it without a verdict, so it could stand unstarted with nobody saying why.
The same pass reads it (`unjudgedFiling` in `nextMove.ts`) when it is not begun work and all of these hold:

- it is a crewmate's filing (`TaskService.crewFilingOrigin`, a `discovered-from` edge a crewmate wrote), open on request and never started;
- the first mate reads it unasked (`firstmateReadsFiling`, "A filing the first mate reads"): a normal filing waits for a Start with no wake;
- it has no verdict (`update_task verdict`), no gate and no uncleared wait, and is neither a task assigned to the first mate nor a side-effect task;
- the captain holds it in none of the ways above and did not stop it; and
- its first mate could have judged it: its origin closed, or the origin's turn that filed it ended, recording the report naming it or a provider-failed turn's failure, and no row from the origin waits on the first mate's lane, so that news was handled; a running turn, or one a restart cut, has recorded neither, so its filings wait for its next end.

Its stay begins as any part's does, except that the filing itself is read at the origin's first turn end at or after it, a report or a failure (`TaskTurns.firstTurnEndAtSince`), or at the origin's close when the close came first, so every filing one turn made, however far apart, comes due at the same pass, and a later turn's end never moves the stay.
Once it has stood for `STALL_WAKE_MS` and no news about it waits on the first mate's lane, the first mate gets one typed `next-move` wake (`stands` `filing`, `begun` `filed` naming its origin, `rule:next-move-wake`), once per stay, naming the four outcomes: start it now, queue it when-ready behind the work it waits on (`blocked_by`), leave it for the captain's Start with a verdict and priority, or drop it.
Filings that come due at the same pass wake together, and the first mate's drain serves them as one turn (`docs/inbox.md`, the wake diet).
No card follows: leaving a filing for the captain is one of the outcomes, so the host decides nothing and drops nothing, with no queue, timer or count of its own.

### The last part the captain stopped

INF-6663: a captain's stop has no expiry, so one that matched their words when the work was filed can hold the whole parent once every other part closes, and nothing else reads that.
The same pass reads each part the captain stopped itself (`TaskStarts.stoppedByCaptain`) and asks the captain once when it is left as its parent's last open part (`lastPart` in `nextMove.ts`, `lastPartCard.ts`).
It goes to the captain, not the first mate: the stop is theirs, so only they lift it.

A stopped part is its parent's last when all of these hold:

- the parent is live, does not deliver an answer (its parts are ideas for later) and is not stopped by the captain itself;
- every other part of the parent, a delivery step aside, is closed, done or dropped, and there is at least one;
- the last of them closed after the part's newest line that stopped or started it, since a stop recorded once the parent already waited on the part alone says nothing new;
- no owner other than the captain holds it: no first mate assignment, gate with its own owner, uncleared wait or running job ("Who owns a wait" above); and
- the captain does not hold it, as above: a decision card, a first mate question naming it, a put-off, a marked saved answer or its browser in their hands.

Once the last close has stood for `STALL_WAKE_MS`, the host raises one decision on the part, `card-last-part-<task>` (`rule:last-part-card`), saying the parent waits only on this part, which waits in the backlog because the captain asked.
Its title is the same for every such part, so a figure names the tasks: the parent, and under it the other parts counted as done or dropped and this part lit as in the backlog.
Start now starts it (host op `start-task`), Keep it waiting only closes the card, and a reply goes to the first mate, which can change or drop it, since dropping is not a card effect.
Its words are catalog facts (`cardLastPart*`), so each view words it in its own language.
Its raised line on the part's timeline keeps it to one per last close, so Keep it waiting keeps it down until another part, filed later, closes after it.
It comes down at the next pass once that no longer holds, such as when the part starts, closes, is no longer stopped or has a sibling open again, unless a reply under it still waits on the first mate.
A part left last behind other stopped parts is not its parent's only open part, so it raises nothing.

## The standing list

INF-6664 piece 1: the work that no wake reports to the first mate, read from typed facts the record already holds.
A wake answers one event; a task can stand still with every watcher satisfied, such as behind a leftover inbox row, a hold whose reason ended, or a plan that ran out.
So the list names no kind of wait:
it is every begun,
unfinished task whose standstill clock is due,
each wait followed to its end (`docs/automation.md`,
"The standstill clock"),
and only the Heartbeat serves it.
`standingInventory(host, now)` (`src/core/orchestrator/standingWork.ts`) only reads, through the idle ladder's witnesses (`IdleLadder.witnesses`, `unstartedWaits`, `underwayWaits`).

## What it writes

Every sort is one `sort` row of the decision ledger (`decisions`, migration 50; `docs/decision-models.md`, "The decision ledger"), with the rule that sorted it in `rule` and the wake's typed facts beside its served text, written through the `CrewTurns.recordSort` seam into `DecisionStore`; the wake rides the store's own transaction, so a decision and its effect still commit together.
Read through `supervision_outcomes`, the view over those rows, a rule's sort still names its rule where the triage model's name used to sit (`model = "rule:<id>"`).
The verdict vocabulary is unchanged: `routine | captain`.
So `flag_missed_escalation` (C3), the miss deriver (C2), the supervision-turn extractor (G1) and the replay scorer all keep reading one ledger - a rule-sorted row simply has no transcript to join, which G1 already reports as a miss with a reason, the way it always did for a host-sorted repeat.

There is no user surface.
No card, no setting, no second feed line: a report is one line, its own.

The supervision session is retired.
Its ledger rows live in `decisions`; Observe does not open the retired session, and that removal deletes no history.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The whose-turn rule (S7c, captain call C7 A "heuristics only", 2026-09-20; `docs/report-sort.md` is the one home; `src/core/orchestrator/reportSort.ts` + `CrewTurns.sortReport` and `CrewWatch.reconcileIdle`).
  A crewmate's report is sorted in CODE from typed state at its call site,
  never by reading its prose:
  (0) the captain wrote the newest message in one of the task's card threads - the crewmate's turn,
  above the card branch because the captain has spoken since that card went up - no wake;
  (1) an open DECISION card for the task is the captain's turn - a note never holds it,
  since `cardWord` derives the word from the actions alone - no wake;
  (2) a filing the first mate reads wakes,
  past rows 0 and 1 too;
  (3) a running job,
  rows pending on the task's lane or a `pendingSettle` is the crewmate's turn - no wake;
  (4) none of those and the host can see ALL of this backend's work:
  nobody's turn,
  wake with the report's own words,
  which may wait for the next turn while the first mate is busy ("When a wake may wait" above);
  (5) it cannot:
  wake the same way (INF-11),
  the rule's name keeping that the host could not tell.
  Observability is DECLARED, not guessed - `ControlProfile.backgroundWork` is `host` for Pi (its crewmate's bash is the host's own tool, so a job is in the registry and its exit is a lane row) and `client` for Claude, as it is for a task whose transport is gone.
  The stall check it once armed was replaced by the idle ladder (2026-09-26, "The idle ladder" above): one reconciler over every idle record, on a durable clock.
  Every sort is one `supervision_outcomes` row through the `recordSort` seam with `model = "rule:<id>"` where the retired model's name sat - verdicts stay `routine | captain`, so C3, C2, G1 and the replay scorer keep reading one ledger - and the wake rides the store's transaction.
  A review task still bypasses it entirely and records nothing; its builder is sorted like any task, with its open review's verdict one more witness (INF-1876).
  No user surface: a report is ONE feed line, its own.
  RETIRED with the model: `SupervisionAgent`, `supervisionSession.ts`, `buildSupervisionSystemPrompt`, `createSupervisionTools`, the rolling transcript, the supervision lane, the `supervision_note` event, and the per-task claims (`claimForSupervision`, the claim-queued lane parking, `steerForSupervision`, the bounded settle/interrupt wait) - never bring back a "try again in a moment" refusal.
  Observe no longer lists the retired session; its historical files and exporters remain.
  The replay had to learn two recorded facts for this: the job registry is reconstructed from a crewmate session's own `Still running as background job <id>` / `[job] … finished` pair (without it branch 3 is unreachable and the wake count is an upper bound), and an escalation is scored from the rule's `captain` verdict with one ref alias (`reported:X` also matches the retired prefix's `escalated:X`); an escalation the recording cannot answer stays out of `escalation_precision`'s denominator.
  `reportSort.test.ts`, `crewTurns.whoseTurn.test.ts` and `tests/e2e/report-sort.spec.ts` are the binding tests.
