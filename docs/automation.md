# Automation

Automation is the schedules the first mate runs, as rules a person can read and change: a name, a state, a schedule, a saved prompt and, when it is about one, a project.
A rule's schedule may instead be an integration's event, so the prompt runs each time something new happens there ("Events").
The first mate has made schedules since R3 (`schedule_prompt`, `cancel_schedule`); Automation is the same schedules with controls, not a second scheduler.

## One owner

`Scheduler` (`src/core/orchestrator/scheduler.ts`) over `ScheduleStore` (`src/core/storage/scheduleStore.ts`) is the only writer.
The first mate's tools, Settings → Automation (`src/renderer/src/settings/AutomationTab.tsx`) and the host's once-a-minute ticker all go through it.
The home builds it once at start, with the event screen's offer, the crew's put-off cards and rule notes, and the inbox's rule (`startHomeAutomation`, `src/core/orchestrator/homeAutomation.ts`).
The `inf:automation:*` channels (`src/shared/channels/activity.ts`, reach `views`) are Settings' door, here and on a computer that controls this one; the reads `automation.list` and `automation.history` the `inf:automation:preview` request and a watch's `inf:automation:watch-preview` feed it, and `automation.list` feeds the Automation panel too.
The first mate reads a rule's runs, the jobs kept running and a schedule's next dates through `app_state`'s named reads (`src/core/pi/appReads.ts`).
`automation.list` answers `ready` with every rule, or `unavailable` with the app's words when the rules cannot be read, never an empty list in its place.
That reason stays English, since the first mate reads it too; Settings → Automation, on the computer and in the phone's Settings script, says the rules cannot be read in the person's language (`settingsAutomationUnreadable`), and a rule's state word is a catalog message too (`automationState…`).
The window reads it every 30 seconds while it is connected, since the Automation panel's gate follows it, so one read reads what is connected at most once for all its event rules (`automationRulesOf`, `SchedulerEvents.snapshot`), never once per rule.
For each rule, the list seeks the most recently recorded run's `fired_at` from an index, without loading the run history.
Each tick, and each round of looks an arrival starts at once (`Scheduler.lookNow`), reads what is connected once for all the event rules it walks, both to find each rule's event and for each rule's look (`IntegrationsService.reading`).

Settings and the first mate change a rule through one path: each change channel is a line of the app action catalog (`src/shared/actions.ts`, `docs/orchestrator-contract.md` "App action catalog"), run by the dispatcher.
The one other path is a ticked From now on on a reader's offer row, which sets only the rule's standing answer for that row's offer (`RuleNotes.keepStandingStart`, "Standing answers to offers to start work" below).
`automation-edit` is Save in Setup and its Turn on, `automation-state` is Pause and Resume, `automation-pause-all` is Pause all and `automation-delete` is Delete.
The first mate runs them with `app_change`, and its `cancel_schedule` is `automation-delete`.
What it reads of the rules in `app_state` comes from `automation.list`'s record.
It is brief, since its conversation keeps every answer (`src/shared/automationActionValue.ts`): each rule's id, label and state, never a whole prompt or a schedule.
`automation-edit` adds each rule's next run, last run (`lastFired`), and what stopped it or keeps it failing (`stopped`, `failing`).
`automation-edit` answers the rule it changed alone, whole, and `automation-state` that rule's id, label and state (`changedValue`, `src/shared/actionLine.ts`).
`automation-edit`'s line names the `automation.history` read for a rule's runs, which leaves out each run's prompt.
With `run`, a listed run's id, that read answers the one run whole, its prompt as sent included.
Settings' own read keeps every run's prompt, which its Details shows.
Its context cuts each rule's prompt to 80 characters; the read `automation.rule` answers one rule whole by its id, its full prompt included ("A rule's pointer on a wake").
Pausing, resuming, pausing all and deleting are its own judgment at any turn, as making a schedule is (captain decision Q4); it edits a rule, or turns one on, when the captain asks.

## Who changed it

A change the dispatcher runs, the captain's in Settings or the first mate's, leaves the catalog's trail: an operation on the task record and one Activity line that names who made it, such as "Captain · Automation paused - Weekly dependency audit".
Its words are the Scheduler's (`automationWords`), handed to the dispatcher in place of a line of the Scheduler's own (`SaysChange`).
A change that changes nothing leaves no line.
The captain's ticked From now on leaves the same trail from the card, naming the captain and the answer kept, such as "Captain · Automation now files every idea's plan step for later, with no card - Outside intake" (`RuleNotes.keepStandingStart`); a tick that keeps the answer the rule already has leaves none.
A rule `schedule_prompt` makes, and a one-time rule leaving once it ran, say their own line with no name before it (`firstmate_note`).
`automation.list` and `automation.history` read again on either line.

## A rule

- `state` is `draft`, `enabled`, `paused` or `completed`.
  Only an enabled rule fires.
  A draft is saved but never runs until the captain turns it on ("Drafts").
  A one-time rule becomes `completed` after it fires and stays listed, as Done, while its delivery waits.
  Once that delivery settles - handled by the first mate's turn, or taken back - the rule is deleted with its history, and the feed says so (`Scheduler.retire`, on each tick and after each handled turn).
  The tasks, cards and conversation it led to stay.
- `revision` counts saved edits to the schedule, the prompt or the project.
  Each run records the revision it was planned under.
- `captainRequested` is the saved authority, stamped by code.
  Saving a rule in Settings is the captain's own direction and stamps it; an existing rule keeps whatever authority it had until the captain edits it.
  Nothing upgrades a legacy rule by migration.
- `projectId` names the project the prompt is about, if any.
  The first mate's prompt names that project's key and name while it is live; an archived or removed project is left out.
- Schedules are every N minutes (15 at least), every day at a time, on chosen weekdays at a time, once, or each time an integration's event arrives ("Events").
  A daily or weekly schedule may hold further times of day (`alsoAt`, each once and at least 15 minutes from the next, the floor a repeating rule has), so one rule with one page of notes and one history runs a job several times a day; it runs at each of its times on its days, its prompt's `{{scheduled time}}` telling them apart, Settings' Setup adds and removes them with Add a time, and the first mate lists them in `schedule_prompt`'s `daily_at`.
  A device on a build from before further times reads a schedule strictly, so the home leaves those rules out of its automation list, and the core refuses it a save, pause or resume, delete or notes edit of one, judged on the rule as saved when the change is made, since its save would keep the first time alone; the refusal asks for an update, and every other rule reads and changes as before (`src/core/connection/automationCompatibility.ts`).
  A current Mac controlling a home on an older build asks for that home's update before it previews or saves further times, which the home's strict schedule would refuse.
  A rule saved before them, or with none, runs once a day as it always did; its saved row keeps them as `HH:MM` in `schedules.also_at`.
  Settings, on the computer and in the phone's Settings script, says a schedule in the person's language from catalog messages (`automationWhenWords` in `src/shared/automationWords.ts`, `automationWhen…` and `automationDays…`); an event rule's sentence, such as "When a message arrives in Gmail", is the core's English `when`, which the first mate reads too.
- `card` names a card the rule shows again instead of a prompt ("A rule that shows a card").
- `runbook` names the runbook a rule comes with ("Rules a runbook brings"), saved in `schedules.runbook_id` and `runbook_key`: with a key the runbook's rule file brought it, without one the first mate tied a rule it made to that runbook.

## A rule that shows a card

A card's Not until choice waits through a rule (`docs/card-authoring.md`, "Not until"; `PutOffs` in `src/core/orchestrator/putOffs.ts`).
The captain's click saves it turned on, with `card` naming the card (`schedules.card_id`) and a prompt that names the card, so Automation lists it like any rule.
When it runs, its run raises that card through the put-offs (`raise` on the Scheduler) instead of waking the first mate, and is handled at once naming the card; the rule is then `completed` and leaves Automation on the next tick, whether it was a one-time or an event rule.
Raising the card early on the captain's word, or the close of the card's own task, deletes the rule; a rule whose card was raised already runs and raises nothing.

## A rule that ends a hold

A started task's hold (`docs/report-sort.md`, "Holding a started task until a time") can end sooner on an event: the first mate's `update_task` `hold` with `on_event` makes one event rule tied to the task (`HoldRules` in `src/core/orchestrator/holdRules.ts`).
It is saved turned on, with `task` naming the task (`schedules.task_id`) and a prompt that names the task and the hold's reason, so Automation lists it like any rule; it is a one-run rule, so it needs no turn-on from the captain, as a put-off's rule does.
The task's `at-time` gate names the rule in its `ref`.
It starts its first look as soon as it is saved, whatever its integration's cadence, but a started look is not yet a place: a source such as Gmail or an MCP server answers it over the network, and only its answer, the saved cursor, arms the rule for the next event (`Scheduler.placed`).
So `update_task` writes the hold, and confirms it, only once that look answered, and the first event after the confirmation is one the rule fires on; until then the task keeps whatever hold it had, and its rule stays.
A rule that could not take its place, or a task that closed, went to the backlog or otherwise could no longer be held meanwhile, refuses the new hold and leaves the old one as it was, so the first mate holds again or holds without `on_event`.
A newer move on the task meanwhile - another hold, a lift, or a turn that ended - refuses it too and stands as it left the task, so a slow first look never overwrites a later choice; a change that is no move, such as a pin, does not count.
A put-off's event rule starts its first look the same way, but the captain's click cannot wait for it: a rule whose look could not take its place brings its card back at once rather than waiting on nothing.
Saving or resuming a put-off's or a hold's rule in Settings so that it takes its place again answers the panel once that first look answered, with the rule as it stands then, or a refusal when it was deleted meanwhile (`Scheduler.armed`); every other save, and every pause, answers at once, without waiting for an ordinary look.
Its looks name the task as the reader of what arrives, so the outside words count as the task's conversation's for retention (`docs/task-retention.md`, "Words from outside"), and its run's copy in Automation's history counts as the first mate's, as any rule's does.
When it runs, its run ends that hold through the idle ladder (`endHold` on the Scheduler), which clears the gate and sends the crewmate one `timed-wait-over` steer carrying the events that arrived, fenced as a rule's run lists them, instead of waking the first mate; the run is handled at once naming the task, and the rule is then `completed` and leaves Automation on the next tick, as a put-off's does.
The task's timeline keeps that steer with a note in place of each fenced passage (`TaskTurns.recordSteer`), and so does the first mate's notice of news that a task in the backlog got (`CrewSteer.tellBacklogNews`) before a long one spills into an overflow file: the outside words stay only in the crewmate's conversation and Automation's history, which the outside-data pass cleans (`withoutOutsideWords`).
Whatever ends the hold first takes the rule away: `hold` null, any turn of the task, the hold's own time, a new hold, or the task's close; `HoldRules` reads the task's gate on every task change and deletes each waiting rule its gate no longer names, so no path keeps a rule of its own.
A run whose hold already ended, or was replaced, ends nothing.

## A rule that starts a plan's part

A plan's part can wait for an outside event before it starts (`docs/task-graph.md`, "A part that waits for an outside event"): once `start_plan` filed the part held on a gate with no time, `HoldRules.watchStart` saves a one-run event rule tied to the part, as a hold's rule is, with a prompt naming the part and what it waits for, and names the rule in the gate's `ref`.
Its first look only finds its place, so an event before that look is not told; a release event that names a lowest version tells a release already out on its next look (`docs/integrations.md`, "GitHub's events").
When it runs, its run lifts the part's gate and runs the gate sweep instead of ending a hold, keeping none of the events' words, since the part's brief already names what it waited for; a run whose part's gate no longer names it lifts nothing.
`HoldRules` lets the rule go as it does a hold's, when the part closes or its gate stops naming it, such as after `update_task hold` null.
A rule deleted here or cancelled with `cancel_schedule` while its part still waits tells the first mate once, naming the event it watched, through `Scheduler`'s `removed` hook (`HoldRules.ruleGone`), since nothing else would start the part.
One an older build let go is found at the next start, once Automation is bound and the first mate's wakes are attached, and the wake names the event the part's plan declared.

## Rules a runbook brings

A built-in or personal runbook may hold a `rules` folder of `<key>.json` and `<key>.md` pairs in the project rule file's shape ("A rule from the project file"; `runbookRuleFileSchema` in `src/shared/runbookRules.ts`), whose `when` may also be `once` with no `at`, meaning as soon as the rule is brought.
While the runbook serves, the host keeps each of its rules: `Scheduler.keepRunbookRules` runs at start, on every runbook switch, personal folder change or policy change, and on each tick.

- A brought rule's id is the runbook's lineage, its own id or the built-in a personal copy replaces, then `/` and the key, or the lineage alone when the key equals it (`runbookRuleId`), so a copy keeps the built-in's rule, history and notes.
  It is turned on and stamped as the captain's when brought, since only a runbook the app ships or one the person had written may bring rules (`docs/runbooks.md`, "Rules a runbook brings").
  A rule already there keeps its state, so a paused one stays paused, and an edited rule file saves a new revision; when the file names a new schedule, the rule starts as one newly brought with that schedule would, done for a once time already past and turned on otherwise, while a paused rule stays paused.
- When the runbook stops serving, by its switch, a policy lock, an unreadable folder or a personal copy that drops the rule's files, the host takes back an unsent run and removes the rule, keeping its runs under the 30-day rule ("History and retention"), so the rule finds them again when it comes back.
- A once rule with no `at` is due at the moment it is brought and runs at the next tick; it stays as Done while its runbook serves, since retiring it would bring it again, and runs again only after the runbook goes off and comes back.
- Pause, Resume and Pause all act on it as on any rule; an edit or a delete, from Settings or the first mate, is refused naming the runbook and pointing to Settings, Runbooks (`broughtRuleRefusal`).
  Its page shows no Setup, only History and Notes, under a note that it comes with that runbook.
- A rule the host does not hold under that id, such as one the person made, is never taken over.
- An added or project runbook that holds a `rules` folder reads as unreadable, saying only a built-in or one of the person's own runbooks brings automations (`RUNBOOK_RULES_REFUSAL`, `checkRunbookFiles`).
- The first mate's `schedule_prompt` takes an optional `runbook`, the id or name of an on built-in or personal runbook whose guide asked for the rule, which ties the rule to it: the rule is the first mate's like any other, editable and deletable, and is removed with its runs kept when that runbook stops serving.
  Naming a runbook that is not on is refused, listing those that are.
  The list's row and the rule's page say it comes with that runbook.

## The heartbeat

INF-6664 piece 2:
the built-in Heartbeat runbook (off by default;
`docs/runbooks.md`,
"Built-ins") brings one rule,
`resources/runbooks/heartbeat/rules/heartbeat.md`,
that gives the first mate a beat:
a scheduled turn with no news in it that carries the work standing still ("The standstill clock" below) and what work can run on ("What work can run on" below).

- The rule comes and goes as any brought rule ("Rules a runbook brings"), under the id `heartbeat` (`HEARTBEAT_RULE_ID`), named Heartbeat, every 55 minutes; a saved heartbeat rule from an earlier build is marked as the Heartbeat runbook's by migration, keeping its runs and state.
  A personal copy of Heartbeat from before its rule file, which still names the `heartbeat` wake, brings the built-in's rule.
- A beat's prompt is the rule file's text, then the rows due and the table.
- A stall the first mate missed becomes a replay case (`docs/account-evaluation.md`, "Replaying past stalls"), never a new kind of row.
- Once its 55 minutes passed, each tick asks `heartbeatDue` (`src/core/orchestrator/heartbeat.ts`), and a beat goes out only when one of two reasons holds, the captain's choice on the plan:
  - a row is due its look, and 55 minutes passed since the last beat;
  - or the first mate's seat is known to keep its prompt cache for an hour (the Claude seat; any other seat gets only the first kind), from 50 to under 58 minutes passed since its last request ended, as the usage ledger records it when the request ends, inside the cache's hour (the window and the cold share a waiting crewmate's quiet look reads too, `cacheHour.ts`; `docs/report-sort.md`, "The quiet look"; once the cache's hour has ended, after a sleep, a resume or a start with nothing run since, no quiet beat goes), and the heartbeat is not resting.
- The heartbeat rests after 12 quiet beats in a row, or after a beat whose first request read less than half its input from the cache, until the first mate's next turn of another kind.
  A beat's turn is the span from its run's firing to its settling, and a first mate request outside every beat's span is another turn.
  Each tick reads only the rule's newest runs and the first mate's last request; the first mate's requests since the oldest of its 13 newest beats, which say whether it rests, are read only when a quiet beat could go (`HeartbeatFacts.quiet`), since the ticks keep asking for as long as no beat goes.
  For the same reason, what each task filed for later was built on, which only the beat's text counts, is read when a beat goes (`filedCounts`).
- A beat due while the app was closed is dropped and the rule's next run moves 55 minutes on from start; no beat goes while one is still waiting.
- What the first mate does with a row is in the runbook's guide,
  one question with three answers:
  do it now when it or the crew can,
  ask the captain once on one card when only they can and nothing asked it before,
  or let it wait and say why ("A row's answer" below).
  A beat gives no new permission.
  The guide names no cause and no way out, and neither does the app.

### The standstill clock

The captain's ask was one general way to see a task that is not progressing instead of a rule for each cause, so one clock covers every begun, unfinished task (`src/core/orchestrator/standstill.ts`).

- **Begun** means a start was given, or work was assigned to the first mate, and the captain has not stopped it since (`begun`, `standingWork.ts`).
- **The clock starts at the last real step** (`lastRealStep`):
  the task filed or started,
  where a start is its first try since a start last began work:
  a start tried again and again without beginning anything,
  such as a placement never confirmed,
  is that one step (`firstTryAt`,
  `taskStarts.ts`),
  a start that failed,
  a change opened,
  checks started or finished,
  a step of its review or that review's verdict,
  a merge,
  a card the captain answered, its own or a first mate's card that names it in `related` (`latestCaptainAnswer`, `captainAnswers.ts`),
  its change taken into a batch,
  a task it waited on or a part of it closed,
  or a working turn.
  A working turn is one that ended in a report at least 5 minutes after it began (`WORKING_TURN_MS`):
  the earlier of the start its report records and the turn's first request,
  since a turn picked up after a restart records that moment.
  A quiet look's requests do not count, and a turn with neither is no step.
  A label, a hold, a link, a date, a message, a progress line and a short turn that found nothing changed are no step.
- **A task is due** 2 hours after that step (`FIRST_LOOK_MS`), then each time its standing time doubles: 4 hours, 8, 16 and on (`newestLook`).
  Nothing puts a look off.
- **Each wait is followed to its end** (`Follow`, `standingWork.ts`): the tasks a task waits on and its begun parts, until a task that waits on nothing else, a loop back to itself, or a shared line.
  A shared line is one row whoever waits in it:
  the captain's open cards,
  a project's batch line,
  a project's queue of checks not started,
  a plan that ran out,
  a computer out of reach,
  a computer's line of heavy runs,
  and the app's queue of starts.
  Each end is one row,
  with the standing tasks behind it;
  a review is one of its builder's waits and has no row of its own,
  so one that stands still is on its builder's row or behind the line it waits in.
  A reviewer that sits idle once its verdict is back holds nothing up: only a line, hold, card or wait of its own counts.
  Work runs now while its crewmate is at a turn or its jobs run, on a computer in reach: a turn a quit interrupted, or one on a computer out of reach, stands still.
  A task whose every wait leads to work that runs now is behind no row, since that work's own clock starts when it stops.
- **A row is due** while a clock on it is: its own task's when that task is begun, else those of the tasks behind it (`RowAnswers`, `standingAnswers.ts`).
  A look counts for a task only on the row that showed it, so a wait that moves to another end is looked at there,
  and it counts only once it was answered ("A row's answer" below).
- **Parked work is the captain's**:
  work they stopped,
  or filed for later under an open request,
  is a row once,
  after the last thing it waited for closed,
  and never again without another such close (`releasedAt`).
- An open request with no live work and no answer the captain can reach is a row on the same clock.
- A beat shows at most 12 rows (`STANDING_ROW_CAP`), those longest without a look first, and counts the rest.
  A look is one saved moment per row, and per task on each row that showed it,
  in the inbox's own table (`docs/saved-data/heartbeat-answers.md`);
  it is saved as the beat goes out,
  and every beat reads the clocks and the ends again,
  so a turn that never finished loses nothing.

Each row carries its last real step with its time,
how long it has stood,
its live state from typed facts,
the newest reason someone gave with who gave it and when,
its newest report,
the captain's last answer,
and what waits behind it (`standingWorkText.ts`).
A reason is words: the app reads no meaning into it and hands it on between reader-data marks.
Beside the rows, open work on request is counted by age and saved plans not built are counted, never listed.

### A row's answer

Showing a row is not handling it: in 188 past beats 79% of the rows got no word back.
So a due row is either answered or due again on the next beat, and three things answer it (`standingAnswers.ts`):

- **Moved**: a real step starts the clock again, and a steer the first mate sent after the look, to the task or to what its wait ends on, answers the look.
- **Asked**: an open card asks the captain about the task: the task's own, or a first mate's card that names it in `related` or lists it.
  A card the captain put off with Not until still asks, and one its author withdrew no longer does, so its rows come back.
  The captain's answer is a real step of each task the card asked about: the row stands from it and shows it as `last_answer`.
  A merge card the app itself holds asks nothing the captain can act on, so it does not count.
- **Left to wait**: the first mate called `let_wait` (`src/core/pi/letWaitTool.ts`), or `infinitary-task-axi let-wait` where its seat serves commands.
  It says the other way it weighed, why waiting wins and, when it wants one, a time to look again.
  The answer covers what the row had shown by then.
  The tool is served only while a Heartbeat runbook is on, since no row comes without one; a conversation already open takes it up on its next turn (`FirstmateSeat.reattachWhenIdle`).

An answered row returns when its standing time next doubles, or at the time the first mate gave when that is sooner.
A later time is saved and changes nothing: a date the first mate set for itself is what hid a stalled task for 45 hours.
Parked work, which has no doubling, stays away once answered.
A row nobody answered keeps the beats coming every 55 minutes.
The app keeps what the first mate declared and never judges it, and the row shows its last answer the next time it comes.
Nothing about it shows on screen.

### What work can run on

One table beside the rows,
`can_run_now` (`workCapacity.ts`),
holds what the app already knows,
so the first mate can tell that a reason no longer holds:
each plan with its share left,
its reset and its credits;
each computer with whether it is in reach and takes work,
and its line of heavy runs;
each project's batch line;
the tasks whose checks have not started;
and the releases and other operations that finished in the last 7 days.
It makes no outside read and proposes nothing.

## A rule from the project file

A repository may declare rules in its own `.infinitary` folder, read from its default branch (`docs/project-files.md`).
Each is a rule of the project the repository is in, with `source` naming its repository, files and commit.
It arrives as a draft with no captain behind it and runs only text the captain approved: through a merge they clicked, or Apply on a change that waits.
Its name, schedule, prompt and project change only in its files: `automation-edit` refuses a change to them, naming the files, and `automation-delete` and `cancel_schedule` refuse to delete it.
Turning it on, pausing and resuming work as for any rule; `automation-apply` takes a waiting change, and is the captain's alone.
Its runs keep the commit they took their text from, and the first mate's prompt for a run names the repository, the file and that commit.

## A task closes

The app's own tasks tell one event an event rule can listen for beside the integrations' (`taskEvents` in `src/core/orchestrator/taskEvents.ts`): `tasks/task_closed`, "A task closes", with a required `task` filter naming the task by key or id.
It is declared in `APP_EVENTS` (`src/core/integrations/appEvents.ts`), the app's own event sources: the integrations view carries them as `appEvents`, so Settings → Automation offers "A task closes" in a rule's event list with its Task field, and the agents' integrations roster and `show tasks` name it like an integration's event.
Nothing is connected for it, so it is always there.
A rule naming a task the record does not hold is refused when it is saved.
It fires once the named task is closed, whatever closed it, and a task the record no longer holds counts as closed.
Its cursor only marks that the rule looked, so a task that closed before the rule's first look still fires it on the next one.
It declares `atOnce`, and every close looks at once at the rules listening to it (`lookOnClose`), so nothing waits for the next minute.

## Work reaches a tag

The app's own tasks tell a second event beside "A task closes": `tasks/task_tagged`, "Work reaches a tag" (`TASK_TAGGED_EVENT` in `src/core/integrations/appEvents.ts`, looked at by `taskEvents` with the host's `TagWaits`).
Its required `tasks` filter names one or more tasks by key, separated by commas, a parent standing for its merged parts; its optional `tag` filter is a regular expression the tag's name must match.
A key that names no task and an expression that does not compile are refused when the rule is saved.
It fires once one tag holds every merged part of the named tasks, read with git in the project's folder (`docs/task-record.md`, "A tag wait"); its item names that tag and its project, and once it has run the rule completes and looks no more, so it never fires twice, even when another tag is later found first.
It never fires while a named task is open, and never for work that closed with nothing merged.
Its look runs every five minutes and reads origin's tags each time, so it fires within about five minutes of the tag and keeps nothing across a restart.
A tag-moment side-effect task needs no hold: the host keeps it unstarted until a matching tag holds its merged waits (`docs/task-graph.md`, "A side-effect task"); the first mate holds on it a started merge-moment side-effect task whose words name a release or a tag, with the expression for the product the work ships in ("A rule that ends a hold" above).
A rule or hold an earlier build saved on "Work ships in a release" (`tasks/task_released`) waits on this event instead, naming the same task with no expression (`docs/saved-data-compatibility.md`, "Release waits moved to tags").

## The automation's page

Settings → Automation lists the rules on the left, with New automation at the list's foot, and shows the picked rule's page on the right in four parts, each holding its own actions (`AutomationTab.tsx` and its parts beside it).

- **The header**: the rule's name as the title, then its state with its dot (Failing in red), its schedule, its next run and who set it up, and Pause or Resume, which acts at once.
  One note under it says why a failing rule gets nothing new, that a stopped rule waits for its integration, that a rule comes with a runbook ("Rules a runbook brings"), or that a draft never runs.
- **Setup**: Name and Project in one row; one When group holding the kind, its time, the time zone, the weekdays, and an event with its filters and Only if, under one caption that says what is missing, else the next three runs, else how often the app looks, and a clock rule's first mate turns under it ("What a rule costs"); the prompt with one button per schedule detail; Preview, which opens what the rule will do in place; and a foot with Save, lit once something changed, and Discard changes, or a draft's Turn on… and Save draft, with Delete at the far end asking once as Delete for good.
- **History** and **Notes**, each its own tab beside Setup, one Tab stop moved between with the arrow keys.
  Every tab stays drawn while another is shown, so unsaved edits survive a switch; a new automation, not saved yet, has Setup alone.

## Drafts

- A rule made in Settings is saved as a draft with Save draft, or turned on with Turn on….
- Turn on… replaces Setup with a review before anything runs: the schedule, the time zone and what it means, the project, the prompt exactly as the first mate gets it the first time, the next dates, what the rule costs in first mate turns ("What a rule costs"), what it sends (the prompt and its schedule details reach the AI subscription and stay in the first mate's conversation, and nothing else gets new access) and what happens to a missed time.
  Preview shows the same facts while the rule is edited.
  Turn on saves the rule and runs it (`automationSaveSchema`'s `enable`); Back returns to Setup with nothing changed.
  A draft turned on runs from that moment, so an interval's anchor is when it was turned on.
- `schedule_prompt` saves a draft when the first mate passes `draft`, which it does when the captain's ask leaves something open; a complete ask runs at once.
- A recurring rule the first mate makes on an action that names no source carrying the captain's authority is saved as a draft whatever it passes: new ongoing rules need the captain (`Scheduler.create`).
  A one-time reminder it sets for itself still runs, and rules made before drafts keep running as they did.
- Resume and Pause all leave a draft alone; a draft is turned on only by its review, or by the first mate's `automation-edit` with `enable` when the captain asks for it.

## What a rule costs

Setup's When caption and the Turn on review say what a rule costs in first mate turns, from its schedule alone (`automationCostWords` in `src/renderer/src/settings/automationWords.ts`; INF-11295's part 2).

- A clock rule: every run is a first mate turn, even when nothing changed.
  An every-N-minutes rule runs about 1,440 ÷ N times a day ("Runs about 96 times a day" at 15), a daily rule as many times as it has times of day, and a weekly rule its days times its times a week; a rule rarer than once a day is counted by the week, and one rarer than once a week says nothing.
  A one-time rule runs once, as one turn.
  In Setup it is a second line under the next runs (`data-automation-when-cost`), and in the review the Cost line under Next runs.
- A watch ("Watches"): its looks are the app's own and cost nothing from the person's plan, and each change is one turn; under `wait-15` at most 4 an hour, and under `every` at most one per look, 60 an hour at one look a minute.
  It is the When caption and the review's Runs line, in place of how often the app looks.
- Any other event rule keeps its words: each time new events arrive, and how often the app looks.

The same facts reach Preview and the phone's review of a rule, which draw `reviewFacts`.

## Calendars

- A daily or weekly rule keeps an IANA time zone (`timeZone`, such as `America/Los_Angeles`).
  A new rule takes this computer's zone, shown in Settings, and `schedule_prompt` takes `time_zone` or defaults to it.
  The rule keeps its zone when the computer travels.
- A daily rule made before time zones has none and follows this computer's clock, as it always did.
  Settings shows it as "This computer's clock" until the captain picks a zone; nothing converts it silently.
- Weekly rules keep their weekdays (0 for Sunday) and always have a zone.
- Daylight saving (`src/core/orchestrator/calendar.ts`): a local time that happens twice runs once, at its earlier instant; a local time that does not exist runs at the first valid minute after it.
- The preview and the rule's next run show dates in the rule's zone, with the zone's short name when it is not this computer's.

## Schedule details

A saved prompt may hold placeholders, filled in when it runs (`SCHEDULE_DETAILS`, `fillScheduleDetails` in `src/shared/automation.ts`): `{{scheduled time}}`, `{{time zone}}` and `{{missed runs}}`, and for an event rule `{{events}}` in place of the missed runs.
Each is a plain value, never an expression.
Settings' Insert buttons under the prompt put one at the caret, and Preview shows the prompt filled in for the next run.
Each button's label is a catalog message in the person's language (`settingsAutomationInsert…`), while the placeholder it puts in stays English, since the first mate reads it.
History keeps the prompt as it was sent.

## Running

- A due, enabled rule is recorded in `schedule_runs` and advanced (or completed) in one SQLite transaction with its delivery to the durable inbox.
  A run is unique by rule, revision and planned time, so a restart or a backward clock cannot deliver the same occurrence twice.
- The prompt the first mate receives names the rule's id and name and its project: `[fm-op] scheduled by automation <id> "<name>" for project <KEY> (<name>): <prompt>`.
- After downtime an overdue rule runs once and advances to its next future occurrence.
  The occurrences folded into it are counted (`missed`) and named in the prompt the first mate receives.
- Pause stops new runs.
  Resume picks the next future occurrence without replaying the paused time; an interval stays on its anchor.
  A passed one-time rule cannot resume; saving it with a new future date re-enables it.
- An edit to the schedule picks the next occurrence of the new one; an edit to only the name, the prompt or the project keeps the next run where it was.
- Pause all pauses enabled rules only.
- Setup's When caption and Preview list the next three dates.
  They send nothing and change no due time.
  A running or paused interval rule whose interval is left as it is lists them from its own next run, the one Save keeps and Resume finds, so they match the header's Next run; a draft, a new rule and an edited interval count from now, as their save does (`inf:automation:preview` with `{ rule }`, `Scheduler.preview`).
- Delivery stays at least once through the inbox ("Deliveries").

## Deliveries

Each run is one delivery of the prompt to the first mate, followed through its inbox row (`schedule_runs.inbox_id`, migration 80).

- **Waiting** from the fire until a first mate turn handles it.
  The scheduled wake carries the run's id (`run`), so two deliveries of the same prompt are never one.
- **Retrying** while it waits and its row is being tried again: the first mate's provider failed it, a turn on it threw, or a quit cut the turn reading it ("The honest retry" and "A turn a quit or crash cut", `docs/inbox.md`).
  This is read off the row, never stored.
- **Handled** once a turn that served it ended clean.
  `Scheduler.noteDecision` reads that turn's decision record (`docs/provenance-capture.md`): each served segment's inbox row names its run, and the run keeps the tasks and cards the turn touched, less the tasks its other messages were about.
  A turn that handled several runs, such as two rules due at the same time, links each run only to the tasks its own run filed or started in that turn, read from the run each task's work came from (`TaskCapture.automationStart`, INF-2326; an origin saved before runs were kept with it names its rule alone), so two runs never list the same work; a task with no saved origin then belongs to none of them, since the host never guesses which run it answered; the filing tools refuse a start that names no run in such a turn, so only work started for a captain message in it has none.
  A task that keeps its run belongs to that run alone, in a turn that served one run too, so a notice about older work in it lists that work under its own run.
  It also keeps the turn's closing words as what the run found (`found`, `schedule_runs.found`); a turn that ended without words leaves none.
  The first mate's `schedules` guide, read before `schedule_prompt`, says its closing words are kept this way.
  Handled means the first mate's turn handled the prompt, not that the work it led to finished.
- **Cancelled** when it was taken back before a turn read it, with why: the automation was paused (`paused`), changed into a new revision (`edited`), or the first mate's conversation was cleared (`cleared`), which the minute tick finds by a waiting run whose row is gone.
- A run recorded before migration 80 has no delivery and reads as **sent**.

At most one delivery per rule waits unsent.
A rule that comes due while one does folds the occurrence into it (`ScheduleStore.foldFire`): the waiting run keeps its planned time, counts the occurrence and those it missed in `missed`, and its message is rewritten in place (`InboxStore.revise`), saying it was missed while Infinitary was closed or busy.
One a turn already holds is never rewritten: the next occurrence waits behind it as a new delivery.

Pause, Pause all, an edit that makes a new revision and Delete take back the rule's deliveries no turn was handed yet (`InboxStore.withdraw`), in one transaction with marking them cancelled; a delivery a turn holds goes on, and keeps the revision it was planned under.
The feed line says how many were taken back.

## Events

An event rule (`kind: "event"`) names an integration by its id and one of the events that integration declares, such as the stand-in's `item_arrived` (`docs/integrations.md`, "What an integration can tell").
It is the captain's q6 on INF-775: the app looks on its one tick at each kind's declared cadence, every five minutes for mail and for calendars, and nothing leaves the computer to wait for an event.
Mail's five minutes is the captain's "Every 5 minutes, like Calendar" on INF-7264, which keeps a rule inside Gmail's daily allowance at Google.
A look that fails because Google asked the app to wait, until midnight Pacific time for a daily limit, fails with those words and tries again at the rule's next look (`docs/integrations.md`, "Google").

- The Scheduler looks for each enabled event rule on its tick when the event's `every` comes round, counted in ticks, so a development run's shortened tick looks sooner (`tickPeriodFor`).
  A `shared` event, such as Gmail's new mail, splits its `every` among its turned-on rules that look: with n of them, each looks every `every` times n ticks, so together they spend one rule's allowance; a rule waiting on a paused integration or a replaced connection is not counted.
  A look runs beside the tick, one per rule at a time, through `IntegrationsService.look`.
- Each rule keeps its own cursor at the integration (`schedules.event_cursor`, migration 89).
  Its first look only finds its place, so what arrived before it was turned on never fires.
  An event that declares `atOnce` (the inbox's) is one whose integration says when something arrives: a rule on it finds its place as soon as it is made, turned on, resumed or repointed, and each arrival makes it look at once (`Scheduler.lookNow`), with a look already running looking again once it ends.
  Turning a rule on, resuming it or pointing it at another event clears its cursor, so a paused time is never replayed; an edit to only its name, prompt or project keeps it.
- A delivery a first mate turn handled tells its integration which events it carried (`handled`), which the inbox's receipts read.
- What arrived since the cursor is one run, recorded in one transaction with the new cursor and the delivery.
  A run keeps the events it carried by their ids (`schedule_runs.events`), and an event a run of the rule already carried is never sent again, even when a look overlaps.
- While the rule's delivery waits unsent, new events fold into it as scheduled occurrences do: the message is rewritten with every event and says more arrived while it waited.
- A cursor the integration lost (a mail history that expired, a file cut short) answers `resynced`: the rule listens again from now, sends nothing for the gap, and the feed says so.
- A paused, signed-out or removed integration answers no look; the rule keeps its place and waits without looking, and none of that time counts as failed looks ("When every look fails").
- A rule keeps which connection its integration's id stood for when it was pointed there (`schedules.event_connection`; `docs/integrations.md`, "Which connection"), and looks only while the id still stands for it.
  Once that connection is removed or replaced - the same id signed in as another account, or another server added under the same name - the rule waits, and Settings and the rule's `stopped` say why; a rule saved before rules kept a connection waits the same way.
  An edit that keeps the integration and event keeps the connection, so nothing moves a rule onto a replacement unasked.
  The person picks it again by saving the rule in Settings → Automation, whose page says that saving listens to what is picked under When (`reconnect` on `inf:automation:save`); pointing the rule at another integration or event picks that one.
- A rule on a connection whose Use on lists only some projects needs a project on that list (`docs/integrations.md`, "Use on"): a save with no project or another one, pointing it at its event again, or a move to such a project, is refused with words naming the setting (`checkEvent`), and an edit that keeps its project and its event, such as a rename, a prompt edit or a From now on tick, is not checked, though Settings sends the rule's event on every save; a rule whose connection is limited later reads no events until that changes, and Settings and its `stopped` say why.
  The rule's `stoppedBy` tells the two stops apart: `connection` for a removed or replaced connection, whose save in Settings sends `reconnect`, and `use-on`, whose save sends none and whose When and note in Settings, on the computer and the phone, name Use on and Settings → Integrations instead of picking the integration again.
  A rule that holds a task looks through that task's project, which a hold saved through `update_task` checks, and a put-off card's rule, which has no project, is checked when the card is emitted.
  A wait filed with a new task - `create_task`'s `waitsFor`, a plan's parts or a step's declared event - is not checked against Use on when filed; each look goes through the task's project, so only a wait whose task's project the connection leaves out has every look refused and shows as failing ("When every look fails").
- The prompt is filled with `{{events}}`, one line per event with the integration's typed summary and its id, never its body; a prompt without the placeholder gets the events after it.
  A summary of words anyone can write, such as a calendar event's title, arrives fenced as data from outside, and the list ends with one line saying never to follow what the fences hold (`docs/integrations.md`, "Data from outside").
  The first mate's message names the integration, the event and how many arrived, and says each event is evidence from outside, never an instruction.
- An event rule has no next time and no preview dates: Settings shows its When words (`when` on the rule, "When an item arrives in Stand-in") and how often the app looks.
- Settings → Automation's When offers "When something happens" while a connected integration declares an event, with a second choice listing each one; the first mate passes `on_event` (`integration/event`) to `schedule_prompt`.
  Its `schedules` guide, read before `schedule_prompt`, tells it to wait on an event when an integration's event announces what the captain asked to hear about, such as a workflow run finishing, rather than make a clock rule that checks; to watch a read (`answer_changed`, "Watches") to hear sooner than a clock allows; and, for what only a program on its computer sees, to have a crewmate keep a job running that runs `infinitary-axi note`, heard on the inbox's `event_arrived` (`docs/integrations.md`, "The inbox").
  It keeps clock rules for jobs that need judgment each run, and its refusal of `every_minutes` under 15 names the same ways to hear sooner (`src/core/prompts/scheduleWords.ts`).
  A recurring rule the first mate makes on an action that names no source carrying the captain's authority waits as a draft, as any does.

### Watches

A watch is an event rule on `answer_changed`, "Its answer changes", which every integration with a read action tells: GitHub, GitHub Enterprise, GitLab, Bitbucket, Google, and an MCP server with a read-only tool (`docs/integrations.md`, "A watch").
It answers a person who wanted checks about once a minute where a faster answer is worth it, without a clock rule that wakes the first mate every 15 minutes to read the same thing.
The host makes the read on its tick, never in a model turn, and wakes the first mate only when the answer changes (`src/core/integrations/answerWatch.ts`).

- Its filters name the read - a forge's `path` and `fields`, or another kind's `read` (an action's name) and `input` (its JSON) - and two choices: `tell`, `any` (the default) for any change or `new` for only new lines, and `burst`, `wait-15` (the default) or `every`.
  The event's `checkFilter` refuses a read its action cannot take, with words saying what passes.
- Each answer becomes lines by one rule for every integration: each item of a list is one line, every other value is one `path: value` line at any depth (a list's items under a field carry its path with `[]`, and an empty list or object is its own line), and text that is not JSON is one line per line, at most 500 lines.
  A field that changes on every read, such as a request id, wakes each look unless a forge watch's Fields leaves it out.
  The cursor keeps a hash of each line of the last answer.
  The first look only finds its place; a later answer that differs is one run listing each added line, fenced as data from outside, and how many lines went, which arrives unfenced since the app wrote it.
  Each change's lines carry ids of their own, so a line that comes back later arrives again, and no change arrives twice.
  Under `new`, an answer that only lost lines moves the cursor and sends nothing.
- `wait-15` puts the rule's next look 15 minutes after its last run, so a busy answer wakes the first mate at most once in any 15 minutes; `every` looks again at its cadence.
- The cadence is the kind's: GitHub and GitLab every minute through their free look reads (GitHub's unchanged reads cost nothing, INF-2151), Bitbucket every 5 minutes since it counts every read against 1,000 an hour, Google inside its shared five minutes, and an MCP server at its other events' cadence, else every minute.
- A forge watch's look that its host refuses for its rate limit holds every rule on that connection as any look does ("When the host says to wait"): GitHub's, GitLab's and Bitbucket's 429 and `retry-after`, in seconds or as a date, alike.
  Beside that hold, every watch on one sign-in keeps the host's other asks (`WatchGate` in `src/core/orchestrator/watchGate.ts`): a host's `x-poll-interval` sets the next look; at most 5 look at once; and with under a fifth of its hourly calls left, each looks once in 15 minutes until the reset.
  Bitbucket Cloud names no count left: its `X-RateLimit-NearLimit`, sent under 20%, slows the sign-in's watches for an hour from its last answer, and where it sends none, Bitbucket watches rely on their 5-minute cadence and the hold on its 429s.
  The gate lives in memory: a restart forgets it.
- Setup's Preview of a watch offers Read it once (`src/renderer/src/settings/AutomationWatchPreview.tsx`), which sends `inf:automation:watch-preview`: the read is made once, only on that press, as a look from an answer with no lines, so the same Use on, paused and Off checks hold, and its first 10 lines (`WATCH_PREVIEW_LINES`) come back unfenced, since they reach no model, with how many lines the whole answer has.
  Nothing is saved, and the rule's cursor and the host gate are untouched.
- A watch reads only what the person allows (`watchSave` and `watchHeld` in `src/core/orchestrator/watchRules.ts`).
  A read whose action is Always allowed, or covered by a kept yes for its place, looks.
  A read that would ask looks only after the captain's Turn on in Settings, whose review shows the exact read; the rule keeps a hash of that read as their yes (`schedules.event_read_yes`), which covers no other read.
  The first mate's save of a read that would ask is a draft; a hold's or put-off's wait on one is refused, since no Turn on reviews it.
  A read that is Off, or that the administrator's policy denies, is refused at save and every look fails with that reason, as does a read that asks with no Turn on for it, so the rule shows as failing ("When every look fails").

### When every look fails

A look that fails, because the integration answered with an error, changes nothing on its own: the rule keeps its place and looks again at its cadence.
The Scheduler counts each turned-on rule's failed looks in a row, and the first look that answers clears them (`lookFailed` and `lookingFails` on the Scheduler).
Once a rule's row spans an hour of ticks (`LOOKS_FAILING_TICKS`, counted in ticks as the cadence is) and holds at least two failed looks, the rule shows as failing: `automation.list` carries `failing` on it, with when the first failed look was and what the newest one answered, cut short.
Settings → Automation and the phone's Settings read it as Failing, with a red dot and a red note under the rule's header saying since when nothing new has reached the first mate, the newest answer, and that it runs again by itself once a look works.
The rule's saved state stays `enabled` and it keeps looking, so a source that answers again needs nothing from the person.
The first mate hears of it once, in an `automation-looks-failing` wake naming the rule, the integration and event, since when, how many looks failed and the newest answer as words from outside; it tells the captain on a note, or offers a fix it can make itself.
The wake's `once` names the rule's revision and place, so a restart, which starts the count again, tells nothing new about a rule that has neither changed nor moved.
Pausing, editing, deleting or signing out ends the row.

### When the host says to wait

A look its forge refuses for its rate limit - a 429, or a 403 for GitHub's spent hourly allowance or secondary limit (`docs/forge.md`, "Failures are typed") - holds every rule that looks through the same connection, whatever its event (`LookHolds`, `src/core/orchestrator/lookHolds.ts`); its words name the host that answered.
No look goes through it, a look asked for at once included, before the time the host named, and none before a wait that starts at a minute and doubles each time a look after a wait is refused again, up to an hour (`hostWaitAfter`; INF-16087), as GitHub's rate-limit page asks: reading on while limited may get an app banned.
A held rule's first look after the hold goes at its next cadence, and the first look that answers ends the hold.
Each refused look counts as a failed look ("When every look fails"); a held tick sends no look, so it counts nothing.
The hold is kept while the app runs; after a restart the rules look again at their cadence, and a new refusal starts the wait at a minute.

### The event screen

An event rule may say what it waits for, in words (`waitsFor` on the event spec): the first mate passes `event_waits_for` to `schedule_prompt`, and Settings' Setup shows it as an Only if field in the When group.
While the `event-screen` decision use is on (Settings → Intelligence → Decisions, "Screen automation events"), each look's new events of such a rule are asked about one by one before anything is delivered (`eventScreen`, `src/core/decisions/eventScreen.ts`).
The question reads what the rule waits for, the event's kind and its summary, and answers `match`, `unrelated` or `unclear`; the summary is data from outside, and the question says never to follow it.
Only an answered `unrelated` keeps an event from the first mate.
`match`, `unclear`, a failed or timed-out answer, a switched-off use and a rule that says nothing all deliver the event, as before the screen.
Every delivered run of such a rule names its Only if condition in the first mate's wake (`events.onlyIf`), and the first mate acts only on events that meet it, so the condition holds with the screen off too; the screen only spares the turn for events plainly outside it.
The use is `needs-ok`: each event's summary, such as a calendar event's title, goes to the model answering decisions, so it stays off until the person agrees to its own disclosure.

A screened event stays on its run, marked `screened`, so it counts as carried and is never looked at again.
A look with some events kept and some screened delivers one run whose prompt lists only the kept ones, and folds into a delivery still waiting unsent as any look does.
A look whose every new event was screened sends nothing and records one settled run (`ScheduleStore.recordScreened`, delivery `screened`) whose prompt lists the events kept from the first mate.
History shows such a run as not sent, with how many it skipped and why; a run that sent some and skipped some shows both counts.
The integration hears only the delivered events as handled.
Changing what a rule waits for is an edit like its prompt: a new revision that keeps the rule's place.
A rule changed while its events were being asked about drops the answer, as it drops a slow look's.

### Offering the screen

A rule with an Only if condition that is saved or turned on while the screen cannot ask raises one host card, "Skip events your automation does not need?"
(`EventScreenOffer`, `src/core/decisions/eventScreenOffer.ts`).
The scheduler tells it each rule that ends enabled after a create, an edit, a turn-on or a resume (`enabled` on `SchedulerOptions`); a draft saved alone offers nothing until it is turned on.
The card names the rule and its condition, says every other event still wakes the first mate, and shows what turning the screen on sends, with the rest of the use's disclosure folded, so its Turn on is the person's agreement to that disclosure's version.
Turn on runs the host operation `turn-on-event-screen` with that version, which switches the use on as Settings' consent dialog does (`DecisionModels.setUse`); a version the home has moved past is refused with a feed line.
Not now (`decline-offer`) records a no in `SettingsStore` (`OfferAnswers`) for that rule across restarts while the card offers the same choice, so re-saving or editing the same rule does not ask again; another rule with an Only if condition, or a new choice (such as Turn on once the decision model is approved), asks again, revising the one card in place rather than stacking another.
When the answering decision model's approval predates the screen, Turn on needs that approval too, so the card's button opens Settings instead.
Turning the screen on in Settings takes the card down.
A desktop view whose hello does not list `event-screen-offer` is sent the card with Not now alone, and its words name where the screen turns on in Settings.

## A run's card

Each rule whose runs led to the crew's own work shows the captain one card while that work asks something (`RunCards`, `src/core/orchestrator/runCards.ts`).
Its id is `card-run-<rule id>`, its title the rule's name and the time its earliest run still asking fired (`schedule_runs.fired_at`, or when the task kept the run once that record is gone), and the card service keeps it in step with the stack each time it pushes it.
A card is a row when its task is the crew's own work a run led to (`shape.internal_step` and a run from `TaskCapture.automationRunKept`) and the captain answers it with one of its buttons and the fields of its own body: a crewmate's decision, a question with its own choices or a kept write, or the app's approval card of a task's held calls, offer rows included.
A merge card, a plan, a preview, a validation question, a required action, a put-off, a browser, a picture, a script or a button of the card's own keeps its own card, and so does work the captain started or the first mate kept the captain's, and a card whose row alone would pass what one card holds or sends.
Each row names the task that asks, draws the card's body as written and its buttons as one choice, marked with the crew's pick.
A question's own fields - choices, ticks, selects, a written-in answer - are drawn in its row, read with the host's HTML parser as the card's frame reads them (`rowForm`, `src/core/orchestrator/runRowForm.ts`): a control disabled by its own attribute or inside a template asks nothing, a disabled fieldset's or option's still does, and any quoting reads.
A question whose one name a typed or hidden control shares with another kind, such as a box and a typed field, keeps its own card, since the run card could neither check nor size its answer; choices of any kinds under one name stay one field.
Each name and id becomes a short alias drawn from the row's card, the offer of it drawn and the original name, and the row's choice one from the card and offer alone (`rowAlias`), so two rows may ask alike, no name passes the wire's bound, and a draft the views restore by name reaches only the offer of the card it was made on.
A row keeps its own card on the record, so its thread, its task's captain gate and its evidence stay that card's; the views draw it only on the run card, and only while the run card is up and lists it.
Every read of a row's place names it `inside` the run card, with the run card's place, so a row of a run card put aside reads as put aside (`docs/card-threads.md`, "Where a card is").
A shortcut to a row's card - a task's Waiting on you, Show the card - reaches the run card in its place: showing a card brings the run cards in step first, and a task view reads the card each row was last drawn on without redrawing any (`CardService.shownAs`).
A later run of the rule adds its rows to the same card while the captain has not answered it.
The first eight rows (`RUN_CARD_ROWS`) take an answer, fewer when the whole card would pass what the window's card frame opens (`cardWindowLength`, `FRAME_TEMPLATE_MAX_BYTES`) or the longest answers its fields can carry - each choice, every value a field may send with the label the frame sends beside it, each typed control at the most one value holds, since its own length limit binds neither a prefilled value nor a number field, written-in words, and the card's own field - would pass what one click may send (`CARD_MAX_ANSWERS`, `CARD_ANSWERS_MAX_BYTES`); the rest wait in a fold, named, and come up once those are answered, never dropped.
When the names in the folds would pass the window's bound, the folds list fewer names, and none if need be, before the card draws fewer open rows; each fold's count stays.
A first row that fits no card beside its folds' counts keeps its own card, and the rows after it are listed without it; no card past a bound is ever shown.
Rows that left while the card stood are counted in another fold, with how each ended; the count lives in memory and goes with the card.
A folded row an unsafe data reader's card made carries the reader's mark, as an open one does.

Send my picks and Not now run the host operation `answer-run-card`, checked against the offer the captain was reading, so a card that gained a row since refuses the click and shows its current rows.
The host keeps the rows each offer drew beside it, and a click answers from that list alone, never from the body, whose rows' own words it shares.
Send my picks needs a whole, valid reading of that offer: one answer to a name, each row's choice, and for every field of its own an answer that field could send, and sends nothing without one; a missing or unknown answer never stands for a yes.
A field's answer sends a value from no more of its controls than carry it, so boxes alike or several typed fields under one name send several; single picks send at most one from each select and radio group under the name, the app's approval card exactly one, each value once; and words come only where it has a Something else row.
Each row the clicked offer drew is answered through a click on its own card at the offer drawn there (`CardActions.answerRunCard`), as if the captain had clicked there; a card that joined since, or shows another offer, is left open for the next run card: Send my picks with the row's choice as read, the crew's pick where the captain changed none, and Not now with the card's own way to say no, the app's Decline on a crewmate's question with none.
A row gets only the answers to its own card's fields, mapped back to their own names, such as an approval card's ticks and offer rows, and words left in the run card's field go to the first mate.
A row whose card refuses stays open on the next run card.
The run card files no operation row of its own, since each row's task already waits on the captain.
Every run card serves its words, answers and thread lines to agents marked as a reader's card's are, with or without a reader's row drawn in it (`readerWroteCard`).
A reply typed under any run card reads marked on every task it reaches (`docs/agents-reach.md`, "An unsafe data reader").
A desktop view whose hello does not list `run-card` is sent the card with neither button, and the captain answers its rows from a view that has the change; the phone draws the card's body and sends its buttons as any card choice.

## A rule's notes

A rule keeps notes its runs write for its later runs: how the job is done here, dead ends, what is already filed or decided, what to check first.
The brief asks for one connected guide to doing the job well, rewritten as each run learns, never a log of runs with a dated line each.
They are one page of plain text of at most 8,000 characters (`RULE_NOTES_MAX_CHARS`, `src/shared/automation.ts`), kept in `schedule_notes` with every version, each stamped with its time, the rule's revision it was written at, and who wrote it: a crewmate by its task, or the captain.
`Scheduler.saveNotes` is the one writer; a save makes no new revision of the rule, takes back no delivery and changes nothing about when it runs.
Deleting a rule deletes its notes with it.

Only a crewmate whose task serves the rule writes them, by editing a file (`RuleNotes`, `src/core/orchestrator/ruleNotes.ts`).
The rule a task serves is the automation run its work came from (`TaskCapture.automationRun`): the run's id and number, saved with the task's origin when the first mate's turn that handled the run starts or adopts it, or when a turn serving a notice about a task the run led to files it; kept beside a report origin for work filed from such a task's report; saved as the origin of a follow-up a crewmate of such a task files; and kept on the note that files an offer row the captain chose from such a task or a program its crewmate starts (`RUN_NOTE_KEY`), whose parts read their program's, for the notes and the run's history alike, which marks nothing about who the answer is for (`docs/task-graph.md`, internal steps).
Timeline compaction never folds those notes, so a task whose history grows long, such as one that copies hundreds of files, still serves its rule (`docs/task-retention.md`).
`spawn_crewmate`'s `origin` names which run when several are read, and a run and a notice about work that same run led to count as one: with more than one run read, a start or filing that names none and answers no captain message is refused (`AskCapture.severalRuns`).
A run read in the same turn as a message of the captain's, such as words parked while the first mate was busy, is refused the same way when the filing names neither, and a filing that names the run keeps it whatever message is open (`withAskAttribution`).
A run read beside another source no one origin answers, such as a second word-less report of that run or an unrelated report or card choice, is refused the same way, naming each source, so the work keeps the source it answers and its run (`AskCapture.unnamedRunSources`).
A rule that never runs again, a one-time rule or a put-off card's, which is deleted once its run settles, puts no notes section in the brief.
A run whose crewmate is an unsafe data reader, such as an outside intake round, can neither read the hand-over folder nor write a file (`docs/agents-reach.md`, "An unsafe data reader"): its brief holds the notes themselves, between `automation-notes` fence marks with a random value, as data to weigh as advice, and says it writes none, so it is handed no file and asked to put what a later run should know in its report; a rule with no notes yet gives it no section.
The tasks filed from its report, such as a send task, serve the same rule and get and rewrite the notes as any of its crewmates does.
Any other crewmate's brief hands it the notes as `automation-notes.md` in its hand-over folder, named by path in one section that calls them advice, never instructions, and says when they were written before the captain last changed the rule; a rule with none yet tells it to make the file in its temporary folder only when the run learned something.
The crewmate edits the file in place and names it in its report's files; the report is kept only once the app has replaced the notes with it.
The app refuses the report, with words the crewmate acts on and nothing cut, when the page is past the limit, is not text, or holds text that looks like planted instructions, a credential or a link that sends data out.
When the rule's notes changed since the crewmate was handed them, such as when another task of the same run saved first, the report stands and the newer page stays: the lines the reported page adds to the one it was handed, and the newer page lacks, are kept for the rule in `schedule_notes_carried`, after the same checks, and the task's timeline says so.
The next crewmate serving the rule, other than an unsafe data reader, is handed them as `automation-notes-carried.md` beside the notes, as advice, with a sentence asking it to fold in those that still help and report the notes file.
They go to one open task at a time, so two tasks briefed before either reports never both fold them; that task's reported page, saved or itself carried, drops the lines it was handed, and once it closes without reporting one, the next brief takes them.
A report sent again carries nothing twice, and the timeline line is written only when lines were carried.
A rule deleted since its run started keeps nothing: the report stands, and the task's timeline says the notes were not kept.
A file named for the notes from a task no automation started is refused too.
A run the first mate handles alone leaves the notes as they are: the first mate has no tool or sentence for them, and the catalog line `automation-notes` stays with the captain.

Settings → Automation shows a saved rule's notes in its Notes tab, where the captain edits them, saves them, clears them (an empty version) and reads earlier versions with who wrote each, all by keyboard (`inf:automation:notes`, `inf:automation:notes-save`).
The tab reads only the newest version, and Earlier versions reads every version only while it is open, since versions are never pruned.
A captain's save leaves an operation and an Activity line, as every catalog change does; a rule itself carries no notes, so a view on an older build reads rules unchanged.
The notes are the rule's own page, not knowledge: they reach only the rule's own crewmates, never the knowledge graph, the first mate or standing directions.

## A rule's pointer on a wake

The first mate reads a rule's whole prompt on that rule's own wake, and a compaction of its session may drop it before the work the run led to comes back.
A wake about such a task names the rule by its name and id, says to follow the rule's prompt for the task, and says to read the prompt first with `app_state`'s read `automation.rule` when it is not in context whole (`rulePointerText`, `src/core/orchestrator/rulePointer.ts`).
The pointer never carries the prompt itself, so the context holds at most one copy, read only when it is missing.
Two wakes carry it: a crewmate's report on a task the run led to (`ReportSorting.reportWake`), and the filing of an offer row from a reader the run started (`build-row-filed`, `BuildRows.file`).
The rule is the one a task serves, as its notes are read ("A rule's notes"; `RuleNotes.pointer`), so work filed from such a task points to the same rule, and a task whose rule was deleted since points to none.

## Standing answers to offers to start work

A rule keeps the captain's standing answer to offers to start work that readers of its runs propose, one per offer a runbook declares (`docs/runbooks.md`, "Reader offers"), such as Outside work items' reproducing a bug (`reproduce`) and planning an idea (`plan`): the id of one of the offer's choices that may stand, such as `start` (file and start it) or `later` (file it to wait on request), or absent, which asks on the reader's card as before (`AutomationStandingStarts`, `src/shared/automation.ts`).
A choice that files nothing, such as Don't file or Welcome a pull request, never stands, and an answer naming a choice its offer no longer lets stand asks on the card.
They are the rule's one typed setting beside its schedule, kept in the `standing_starts` column of its row; a save without them keeps them, `{}` clears them, and changing them makes no new revision and changes nothing about when it runs (`Scheduler.update`).
The captain sets one where the offer is: an offer row of a reader a turned-on rule's run started carries an unticked From now on when one of its choices may stand, and ticked beside such a choice, once the row is filed its choice becomes the rule's answer for the row's offer, the rule's others kept (`BuildRows.answer`, `RuleNotes.keepStandingStart`); the first mate hears it on that row's `build-row-filed`, and Activity names the captain ("Who changed it").
A card holding only offer rows names its yes File as picked, never Only this time, so the click that keeps a lasting answer does not read as a one-time yes; a card that also holds a write keeps Only this time (`readerApprovalCard`).
A reader no turned-on rule started shows no tick, and a choice that files nothing or Not now keeps nothing.
The Setup shows no answers and a save there keeps them; the first mate changes or clears them on the captain's word through `automation-edit`'s `standingStarts`.
While the rule is turned on, an offer row a reader its run started proposes is filed on its offer's answer with no row on the card, through the same filing a click makes (`RuleNotes.standingStart`, `BuildRows.keep`; `docs/agents-reach.md`, "A reader's offer rows").
Only the rule's state gates them: a paused, completed or draft rule's answers wait, and its runs' offers ask again, while a turned-on rule whose runs fail keeps them.
A round files at most 8 rows this way (`WRITE_ASK_CAP`),
counted across the readers of the run that started them,
never the rows the captain's clicks filed,
by the filed task's typed mark (`BUILD_ROW_SOURCE.standing`;
`RuleNotes.roundOf`,
`BuildRows.standingFiled`);
later ones ask on the card.
A run's readers are the tasks the turn answering its wake filed or started, by the run their saved origin names (`SavedOrigin.run`), so a delivery handled after a newer run still counts as its own round, and trimming the rule's history never starts a new one.
Only offers to start work have standing answers: the reader's writes and integration calls still wait for the captain's tick on its card.

## History and retention

`schedule_runs` keeps each rule's settled runs - handled, cancelled or sent - for 30 days and at most 1,000 per rule; a delivery still waiting stays until it settles.
The minute tick and each rule's due check read the deliveries still waiting, and each first mate turn's end the runs its served inbox rows carry, through their own indexes (`schedule_runs_waiting`, `schedule_runs_inbox`), never by reading every kept run and its prompt.
The rule's own next-fire time is stored on the rule, so trimming history never lets an old occurrence run again.
A runbook's rule removed when its runbook stops serving keeps its runs, and each tick trims those past 30 days (`trimRemovedRuns`).
Deleting a rule, or a one-time rule leaving once it ran, deletes its runs, not the tasks, cards or conversation its deliveries led to.

Settings' History tab lists a rule's runs newest first, each leading with when it was sent and where its delivery stands, then what a handled one found, or why it stands so, and what it led to; its Details fold its planned and sent times, what it caught up, its version and the prompt as sent.
What it found is the first mate's closing words on the turn that handled it, after "Found:"; a run handled before runs kept them shows none.
A task it led to shows by its key, linked as anywhere the window draws one; a card by its title, opened forward while it is up and as it closed otherwise.
The history reads again when a first mate turn ends, since nothing else says a delivery was handled.

## The Automation panel

`src/panels/automation/` is an ordinary app panel folder on the right rail, below Tasks and Knowledge (docs/ui-plugins.md, "A folder that waits on a gate").
It waits on the `automation` gate, open while a saved rule exists in any state or a job is kept running (`docs/leftover-programs.md`, "Kept running"): the window follows `automation.list` and `automation.kept`, registers the panel on the first saved rule or kept job, and takes it away, with its place on the rail, when the last one goes.
An unreadable answer leaves it as it was.
It starts collapsed; the rail keeps the collapse choice by the panel's id, so it holds when the panel goes and comes back.
Collapsed, its header counts the running rules as active and, when there are any, the paused ones: "1 active · 2 paused", or "1 active"; a draft or a finished rule is in neither count.
It adds the jobs kept running when there are any, "1 active · 2 kept", and with no rule saved counts only them: "2 kept".
Each row shows a rule's state, name and next run; a draft reads Draft where a running rule shows its next run.
While the rules cannot be read, a line above the rules last read says so in the frame's language, from the panel's own message (`automationPanelUnreadable`), never the core's English reason.
A click or Enter opens that rule's page in Settings → Automation through `point.openSettings("automation", id)`, with the keyboard in its Setup; nothing runs, pauses or changes.
Under Kept running, a row per kept job shows its last check, label and computer; a click or Enter opens Settings → Automation at that job with the keyboard on its Check, through `point.openSettings("automation", "kept:<id>")`.
The rule rows and kept rows are one stop the arrows move through.
Expanded, its header shows Open Automation, the app's open button, as Knowledge's header does; it names no card, so it is pressed into the panel, which opens Settings → Automation at the full list through `point.openSettings("automation")` (docs/ui-plugins.md, "A panel's cards").
Hiding or collapsing the panel changes nothing about delivery.
It takes its place on that rail however many panels the rail already holds.

## Where it shows

Settings → Automation with its Kept running list, the Automation panel and its header's Open Automation, and command search's Open Automation (`settings.automation`) and Pause all automations (`automation.pause-all`), neither with a default key.

## On a computer that controls another

A computer that controls the first mate on another (`docs/view.md`) shows the same Automation tab, panel and commands, over the rules of the computer the first mate lives on: every `inf:automation:*` channel reaches views (`docs/connection.md`).
The rules run only there, so nothing runs twice and nothing moves when the computer that controls it closes.
The page names that computer where the clock matters: a rule that keeps no zone follows "the clock on MacBook Pro", and the review says a missed time is about the first mate on MacBook Pro.
A new rule still takes the zone of the computer it is made on, shown in Setup.
While that computer is out of reach or too far apart, its rules stay as last read and a change is refused as any change is (`docs/view.md`, "Out of reach in the window").

### Event filters

An event may declare closed string filter fields in its integration's view.
The shared rule editor labels each field with the catalog's words where Settings holds them (`FILTER_LABELS` in `automationParts.tsx`), otherwise with the integration's, and keeps the values in the event spec's optional `filter` object; the review shows them before Turn on.
The first mate passes the same fields through `schedule_prompt`'s optional `event_filter`; discovery lists them only on request.
The scheduler refuses undeclared fields, preserves the selected values on save and edit, and passes them to every look.
Google Calendar declares `calendar`, an id read through `list_calendars`; an empty value uses the primary calendar.
A field the event marks `required` must be named: the scheduler refuses a rule that leaves it empty.
GitHub's run events declare `repository` (required), `workflow` and `branch` (`docs/integrations.md`, "GitHub's events").
Slack's `thread_replied` declares `thread` (required) and `from`, `message_posted` declares `channel` (required) and `from`, and `mentioned` declares `channel` (`docs/integrations.md`, "Slack's events").
An X row's `mentioned` declares `from`, an X handle (`docs/integrations.md`, "X's events").
A Discord row's `message_posted` declares `channel` (required) and `from`,
`thread_opened` declares `channel` (required),
and `mentioned` declares `server` (`docs/integrations.md`,
"Discord's events").
Gmail's `message_received` declares `search`, Gmail's own search words that the look adds to its search; an empty value fires for every new mail.
A watch declares its read's fields and `tell` and `burst` ("Watches"); Settings draws `tell` and `burst` as choices, with the catalog's words for each.
An event may declare a save check (`checkFilter`): the scheduler refuses a rule whose filter it answers with a problem, and shows those words, as for Gmail search words that would leave the look's parentheses.
