# The orchestrator contract

The first mate's served prompt and its tools.
Each revision is one file in `src/core/prompts/contract-revisions/`, and the version counts them (`src/core/prompts/contractVersion.ts`).
Card authoring is `docs/card-authoring.md`; threads are `docs/card-threads.md`.

## Notes

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Contract revisions live in `src/core/prompts/contract-revisions/`, one file each; `FIRSTMATE_CONTRACT_VERSION` counts them, and that folder's README keeps the ledger through 4.72.
  The first mate persona's pin lists its tools (`FIRSTMATE_TOOLS` in `src/core/session/tools.ts`,
  which `scripts/generate-self-source.mjs` reads and its test holds to the live tools),
  and a seat serves exactly those - no bash,
  no read/ls/grep/find.
  The seat serves them as commands through one tool,
  and the prompt,
  the tools' words,
  wakes and refusals name those commands (`docs/axi-commands.md`,
  "The first mate's commands");
  write served text with the tool's name,
  through `seatTool` or `inSeatCommands` where it is built as it is sent.
  The tools come from the one tool spec (`src/core/session/tools.ts`, runtime-neutral): each factory returns a bound tool (name, label, description, parameters, `run`, and optional `refusalHints`: words by top-level parameter that the shared argument check, `validateToolArgs`, adds when it refuses that parameter, so they cost the served schema nothing), `buildFirstmateTools` (`src/core/orchestrator/firstmateTools.ts`) binds them to the host, and each runtime generates its own tool from that one list - `piToolOf` (`src/core/pi/toolSpec.ts`) at the Pi session factory's boundary, `claudeToolsOf` (`src/core/claude/claudeTaskTools.ts`) for a Claude seat - so a new first mate tool is one entry both seats and the pin pick up.
  The offline readers keep their own lists of those tools, which the same change updates (`docs/dispatch-extractor.md` "Tests", `docs/replay-harness.md` "What it replays").
  The self-source test reads the live agent's list (`tests/helpers/firstmateTools.ts`) and holds both runtimes' generated names to the pin, and the stamp's `toolsSha` fingerprints every tool's name, description and schema (`firstmateAgent.provenance.test.ts` holds that each moves it), so a change to the tool words always shows in the record.
  A first mate tool rule lives in a tool description or a top-level parameter's, never only a nested one, because none of its tools describes a nested parameter (`docs/claude-client.md`).
  The seat itself is backend-neutral (`src/core/orchestrator/seat.ts`, `docs/architecture.md` §2 "The seat seam"): the spec carries the binding, the spec tools and a per-backend resume, and a seat speaks `FmEvent`s plus `turn_closed`, so nothing in `src/core/orchestrator/` reads a Pi event.
  The answer move is answer-with-default: an answer that leaves the captain a step is ONE `decision` whose proposed step is its `default` action; one that leaves them none is a `note` naming the crew's next step; an active crewmate shows what the captain must see or decide on its own card, and the first mate acts on its report rather than relaying it; there is no seventh move, no propose tool, no recommendation kind.
  The first mate also reads a project's folder itself,
  through two read-only verbs,
  `infinitary-project-axi read` and `search` (`src/core/pi/projectReadTools.ts`;
  `docs/axi-commands.md`,
  "The first mate's reads").
  When it reads rather than hands the ask on is its judgment, said once in the read verb's description: an ask that names its files, or that a few reads settle, it answers itself; a wider survey, anything that changes a file and anything that needs a program run is an investigation or a build spawn.
  With the switch off it holds no read, and anything needing code, files, logs, git history, builds or reproduction is an investigation spawn (the standing rule in the prompt).
  On a task whose crewmate has a card open, the first mate's new `emit_card` is refused with "write on that card instead of a second one beside it", unless it is declared `answering` in a turn that read a message the captain typed in the main message box, and every emitter writes on an overlapping open card in place, its own or someone else's (`docs/card-threads.md`, "Shared cards"; no one-card-per-topic cap).
  Thinking is medium for a captain turn, low for an `[fm-op]` drain (`FIRSTMATE_CAPTAIN_THINKING_LEVEL`).
  A home sets another level for its captain turns in its settings file, `settings.json` in its data folder, which the person writes and the app only reads, as it starts: `{ "firstmateEffort": "high" }` takes `low`, `medium`, `high`, `xhigh` or `max`, each backend maps it onto its own effort knob, and an `[fm-op]` drain stays low (`readFirstmateEffort`, `src/core/orchestrator/firstmateEffort.ts`).
  The app has no control for it; a file it cannot use keeps medium and says why in the app's log.
  An emote is visual only and motion only: it takes no words (INF-772), and it is a mark in the first mate's words, never a tool call, so it costs no model request of its own; the host plays each mark as it streams and strips every mark from the words the captain reads (`src/core/orchestrator/emoteMarks.ts`).
  A turn ends with one plain sentence of about 40 characters saying what took effect, never the answer; on a captain turn it is the reply line beside the captain's message, and the typed line fills in when it is empty (`docs/composer.md` "The last turn").
  The first mate has no CI tool: `ChangeChecks` (`orchestrator/changeChecks.ts`) computes the PR-8 green rule in code and records per-task readings (the crewmate's `check_change`, the check watch and the merge card's gate take them), the host's settle-facts line renders them, and the first mate reads the latest in `crew_status`'s `ci` and at the end of a crewmate's report wake (`orchestrator/ciFact.ts`); a merge rechecks fresh whoever asks, and the first mate authors no merge card; `locate_project` (`workspace/projectLocator.ts`) replaces bash lookups.
  `spawn_crewmate` carries a structured intent (goal, verbatim user_words, typed constraints, delivery_note), with its work-shape facts in `shape` and its waits in `start_after`; the HOST renders the fixed brief template (`orchestrator/intentBrief.ts`) and the crewmate self-briefs on turn 1.
  Builder and reviewer briefs put the captain's verbatim words before the goal so their precedence over every elaboration below includes the goal.
  A check the project requires before a push holds the push, never the reviewer's code clearance: a code round names it owed and the read before the push confirms it at that exact head (`docs/delivery-rigor.md`, "The review").
  One plain fix or change in a known project is one `spawn_crewmate` call,
  which the core shows whole and which stands in for the plans and sequences guides;
  `spawn_crewmate` is its command rather than `create_task` because a spawn is its own go,
  while filed work waits for one (`docs/task-graph.md`,
  "A queued task's go").
  A call that leaves `user_words` out and names messages with `ask_id`, at least one of them held by the running turn, carries every one it names,
  in the order they were sent, whole and unchanged (`carriedWords`,
  `src/core/pi/handOver.ts`),
  on `create_task` too and on a step of their ask,
  so the first mate never retypes them;
  the app's own line to the first mate about an attached file is left out (`withoutFirstmateHint`);
  an ask from an earlier turn is so copied beside its correction in this one,
  while a call that names only earlier messages copies none and its answer says so,
  so work begun from a report never borrows their words;
  a call naming no message of the turn passes the captain's words itself;
  a review and a retry are never filled,
  and empty `user_words` say the captain gave none.
  `user_words` holds only the captain's words for that task or the ask it is a step of: a step the first mate started on its own omits it, and its brief opens with the plain fact that the captain gave no words for it and its goal stands in (`NO_WORDS_FOR_THIS_TASK`), never with another task's words (INF-1939 friction 5).
  A brief with the captain's words also says when its task was filed, in the captain's time zone (`renderFiledAtLine`), since a resumed crewmate's wakes carry no times and a card resuming the captain's ask names when it was made.
  A program's parts carry no words either: each part's own goal is its ask.
  The served prompt is `FIRSTMATE_PROMPT_CORE` plus `FIRSTMATE_CARD_AUTHORING` plus `CARD_REPLY` plus `FIRSTMATE_HANDOFF`, with the runbook guide index as Pi's appended section after it (`docs/runbooks.md`, "Serving and switches"; the captain's sequences are its Common workflows guide, `docs/sequences.md`) (the core stays byte-stable, six-way classify-first, no interpolation; the authoring constant is appended by `buildFirstmateSystemPrompt` exactly as `crewmateBackendNote` is on the crewmate side; the style appendix was folded away at v2.0, its one kept rule - a settle effect is run by the host, which reports the outcome - now lives in the first mate's emit_card addendum); a redline is a contract revision: add a file to `src/core/prompts/contract-revisions/`, and the session records the served prompt's sha itself (`recordContract`).
  The card lint (`src/core/pi/cardLint.ts`, `docs/card-authoring.md` "The shape lint") asks for SHAPE through htmlparser2, never for the absence of words - never bring back a progress-phrase ban list: `lintCardShape` (each rule a typed fact, consent for an effect, a physical limit or a product fact: a card with actions is a decision with 2 or 3 actions and exactly one default, figure text at 11px or more, an entity-escaped body - `&lt;p&gt;` with no real element - is refused as such, an action whose id or label reads like merge/land carries a `settle` effect, no `host` effect from an agent, and a required question arrives unpicked with a Something else row; the wording, length, lead, headings, voice and button labels are the author's since INF-484 move 5) runs at BOTH boundaries (crewmate cards in `CrewmateCards.addCrewmateCard`, any backend); the settle-needs-task rule, attach-first, the closed-task choice refusal, and the carded-task refusal are first-mate-only, and G-1 and the PR-link rule are gone.
  Supervision persona, brief close, output cap, watchdog, and inbox mechanics are unchanged.

## Guides read when their moment comes

A passage only some turns need is a guide the first mate reads when its moment comes, never text every request carries (INF-10098, part firstmate-instructions of INF-10069's plan, which the captain approved).
Its prompt keeps one line naming each guide and its moment, and every rule a turn always needs; the guide's text moved out word for word.
It reads one whole with `app_state`'s named read `firstmate.guide`, by name, the way it reads anything else on demand: the captain's answer on that plan was that the first mate's reads go through commands as much as possible, so a guide adds no typed tool, and once the first mate's commands are on, the same read is a command's.
A summary of its conversation drops what it read, so the prompt tells it to read a guide again after one.

- **Its own guides** (`src/core/prompts/firstmateGuides.ts`):
  `plans`,
  the hand-over's parts for a plan's choice,
  a saved build and authorized work to file or start (`FIRSTMATE_PLANS_GUIDE`,
  the `plans` reader of `HANDOFF_PARTS`);
  `escalation`,
  how a rejected result or a stronger-model click is answered and offered;
  `follow-ups`,
  a crewmate's filings,
  takeovers,
  `Continue: …` filings and covered work;
  `tradeoffs`,
  the tradeoff chart (`FIRSTMATE_TRADEOFFS_GUIDE`,
  the `tradeoffs` reader of `CARD_AUTHORING_PARTS`);
  `questions`,
  a question's fields,
  `figures`,
  how a figure is drawn,
  and `composition`,
  a card's own script,
  style,
  canvas,
  motion,
  demos,
  pictures and previews,
  with where a first mate card's files and reads come from (the readers of the same names);
  `delivery`,
  holds (including `update_task`'s `hold` and `override` fields and wake rules,
  and the link a filing takes when its close ends held work's wait),
  reviews (including `spawn_crewmate`'s `review_of` fields),
  waits between tasks and the rules of `into`,
  a branch the captain names for one piece of work,
  and that it wins over the project's working branch,
  beyond the core's checks,
  merge and rigor rules, and how standing directions set merging at start (`DELIVERY_GUIDE`);
  `outside-actions`,
  an outside action that waits on work finishing (including `create_task`'s `side_effect` and `moment` rules),
  a side-effect task whose waits closed with nothing merged,
  a tag wait and whether merged work shipped (the `outside-actions` reader);
  `start-plan`,
  what `update_task`'s `start_plan` files and the shape of its `changes` field;
  `task-settings`,
  a model the captain names for work or a switch to another (`override_model_id`),
  what `update_task`'s `crew_speed`,
  `decision_cards` and `cost_limit` take,
  when a model override takes effect or clears,
  the `runs_on` automatic placement order,
  the fields of `placement_requirements`,
  how `update_task` moves a task to another repository in its project,
  when to choose an unsafe data reader and what it can read,
  and what `move_task` waits for and keeps and its `from_card`, `keep` and `stay_from` take;
  `required-actions`,
  what declaring a required action needs beyond the field names `emit_card`'s `required_actions` keeps:
  the check of access,
  tools and the criterion before declaring one,
  the `terminal` and `site` fields,
  a step's wait and its own card (`src/core/prompts/requiredActionWords.ts`,
  which a crewmate's `required_actions` serves whole),
  and what `update_task`'s `revise_required_action` takes to correct a step's words;
  `schedules`,
  when a clock is the wrong rule and what hears sooner (`src/core/prompts/scheduleWords.ts`,
  which the refusal of an interval under the floor carries too),
  what a rule's runs do,
  and `schedule_prompt`'s event screen and runbook rules;
  `directions`,
  one direction kept for several projects,
  what goes in a project's instructions instead,
  the Retire or Keep offer for an expired or built-in direction,
  and where a skill for every crewmate is kept.
  HANDOFF keeps the consent lines every turn needs: what acceptance authorizes, the latest answers, whom to steer and that nothing grants merge permission.
- **Its runbooks' guides**: every enabled runbook's first-mate section, Common workflows included, under one index line each (`docs/runbooks.md`, "Serving and switches").

`src/core/prompts/firstmateGuides.test.ts` holds that each guide the prompt and the index name is answered whole, and `tests/firstmate-fixed-context.test.ts` holds each moved ledger sentence in its guide, while every protected sentence stays where it was.

## Diagnosed check failures

FI3-237 pairs persona clarification with the crew's repair judgment; the host counts no repairs or reruns.
An initial failed reading requests the failed-step/log diagnosis, not a captain card.
The first mate coordinates an own repair, one evidenced failed-job rerun, or a confirmed separately owned baseline wait/resumption.
Unknown needs one bounded investigation.
A crewmate's blocker report, or a real captain-only decision or access gap, earns a question on its task; waits and raw failed versions hold nothing.
The typed declarations, persistent ledger and strict all-current-checks-success completion gate are specified in `docs/delivery-rigor.md` and `docs/forge.md`.
Existing recorded captain holds are not silently lifted.
Model changes still require the captain.

## App action catalog (4.54, pieces 1–4)

`app_state` reads the shared catalog in `src/shared/actions.ts`: area, strict value schema, current value, tier, and consistent static `captainAllowed` / `firstmateAllowed` flags, plus `allowedNow` for the current code-stamped wake.
An `area` answers a line for each of its actions (`actionLines`,
`src/core/pi/settingsLines.ts`):
the name,
the tier and whether the first mate may act now,
the first sentence of its words,
and its current value.
A value past `LINE_VALUE_MAX` gives its length instead,
and a long one an earlier line of the area shows gives that action's name (`SAME_VALUE_MIN`);
`action` answers one action whole,
every word,
its value schema and its current value.
`app_state` with `area: "reads"` lists the named reads with their args, and with `read` it answers one of them on demand (`APP_READS` in `src/core/pi/appReads.ts`): what Settings shows beyond the lines' current values - usage, an automation's runs and next dates, kept jobs, the update, the computers' readings, one of the person's own ambient styles or color themes whole, the keyboard keys, copies and moves, a runbook's crew part (`docs/runbooks.md`, "Reading a runbook's crew part"), a guide the first mate reads when its moment comes (`firstmate.guide`, "Guides read when their moment comes"), and the offered models in no level, which the model list only counts (`docs/model-lists.md`, "What the first mate knows of models in no level").
A read the window's read catalog names runs through that entry's own request,
and through its own args except where the first mate's read takes others,
as `computers.resources` takes one `computer`;
nothing a read answers joins the context a turn builds.
`app_change` takes a top-level action enum, value, and evidence.
The dispatcher enforces actor permissions independently.
`asked` and `own-words` are the first mate's at any wake, with the captain's ask as evidence; the dispatcher refuses a change that gives none (INF-751).
`asked` takes the captain's ask in any form: the captain's message, the captain's choice on any card, or a schedule the captain set.
`own-words` takes only the captain's typed words.
The captain's ask reaches the first mate wherever it arrives: in the captain's own turn, in a message the captain sends while a turn runs, or in a crewmate's report that relays the captain's choice or the captain's reply.
Whether an ask is the captain's, and whether it is the captain's typed words, is the first mate's judgment; the host does not read the turn's wake for it, because a report or a scheduled turn can carry the captain's ask and the host cannot tell when one does not.
This follows the captain's ask to fix the rigidness, the same way INF-638 lets the first mate keep the captain's directions on its own judgment.
A message typed on a paired view is a captain message (the captain's pick on FI3-709, `docs/devices.md`).
`hands` delegates to the captain, and `yours` is captain-only.
`judgment` is the first mate's at any wake too, on its own judgment: its evidence is its reason, which the change keeps, never the captain's ask.
`direction` (INF-638, `judgment`) adds, revises and retires one of the captain's standing directions through `inf:knowledge:direction:set`, and lists them as its current value from `inf:knowledge:directions`.
The captain's ruling made it the first mate's judgment rather than a tier of the captain's words: "why not just give first mate a tool to freely read and write standing directions, and then rely on the agent's judgment on when/how to do it?"
Its line names the three scopes and who reads each: everywhere (Everywhere, the first mate and every crewmate, for how work is done), captain (First mate only, for how the first mate runs the work, such as routing, merges and starts) and a project; a revise may move a direction's scope, and widening one to everywhere needs the captain's words cited with `from` (`docs/knowledge.md`, "Collections and who reads them").
A direction is a setting like the rest, not a second store of its own: each change leaves the same feed line and operation, and `record_knowledge` refuses one (`docs/knowledge.md`, "Directions are the first mate's to keep").
Sharing switches and purge stay the captain's.
Panels and plugins gain no change ability.
`show-card` (`asked`) brings a card forward when the captain asks: `inf:cards:show` restores an open minimized card or shows a closed card read-only.
The first mate reads its id from `tasks` by key; it has no action to minimize cards itself.
The existing `inf:cards:show-past` read-only closed-card door remains compatible.
It is no tool of its own, raises no card and runs no effect; see `docs/card-evidence.md` "The past card".
`show-whats-new` (FI3-932, `asked`) takes the What's new door, `inf:release-notes:show`: with no value the newest release note that listed changes, or the one for a `version` its current value lists, an open note to the front of the stack and a closed one read-only; it needs no card id (`docs/release-notes.md` "Reading a note again").
`allowance-reader-offer` (INF-8894's part 3, `judgment`) keeps the first mate's offer to have a crewmate write an account's allowance reader as offered, started or declined, and its line is the one home of the card and what the crewmate is asked; the `quota` section lists each account on Claude Code access or enabled custom connection with a token command and no reader beside that offer and says when to offer, and `show-settings` opens the reader sheet or custom connection Edit dialog with the item `reader:<account id>` (`docs/quota.md`, "Offering a reader").
`device-invite` and `device-remove` (FI3-679 at 4.72, `hands` since FI3-683) make a pairing link and remove a paired device, and `device-address` still answers and no longer chooses an address.
They stay the captain's own on the home Mac's window: words typed on a paired view reach the first mate as the captain's, and a link never enters a conversation (`docs/devices.md`).
Asked for one, `app_change` files a card the host writes from typed facts - "Connect your MacBook Air" with Make a link, or "Remove Mac mini?" with a danger Remove Mac mini - whose click opens Settings -> Devices and acts there.
`project-setup` (FI3-1532, INF-9448, `hands`) proposes: any wake may call it for one project or a batch of 2 to 24 projects (`kind: "batch"`), it changes nothing, and the host puts up its own setup card, whose Add project (or Add projects on a batch card) alone adds each ticked project with the settings chosen there; the first mate hears the answer as a `project-setup` wake (and a follow-up `project-setup` wake if a clone failed with not-signed-in and later resumed once that host's sign-in became ready; `docs/fleet.md` "Asking the first mate to add a project").
Settings → Automation's changes are four lines over `inf:automation:list` (INF-752, `docs/automation.md` "One owner"): `automation-edit` (`asked`) edits a rule by id and turns a draft or a paused rule on with `enable`, and `automation-state`, `automation-pause-all` and `automation-delete` (`judgment`) pause, resume, pause all and delete, as making a schedule is the first mate's judgment (captain decision Q4).
`cancel_schedule` is `automation-delete`; `schedule_prompt` stays the one way the first mate makes a rule.

Piece 1 covers projects folder (own-words), notifications, window wash, crew labels and panel collapse (asked).
Folder paths expand `~`; existing projects never move and missing folders are refused, not created.
Each applied catalog change leaves a feed line and an operation attributed to whoever acted, never a card: one per change the first mate makes, and one per run of the captain's own steps on one setting ("Settled runs" below); unchanged values and refusals leave no success trail (usage refresh records each successful refresh even when unchanged).
A captain choice can request asked settings, but is not own words for the projects folder.
Scheduled authority is persisted when an action naming the captain's authority creates the schedule and travels as a typed wake fact.
An action on a captain-set schedule's run is stamped `scheduled`, and one on an autonomous or legacy schedule's run is stamped `other`; neither refuses an asked change, and the first mate never quotes a schedule it set itself as the captain's ask.
The stamp is each action's, from the source it names (`docs/task-capture.md`, "Mechanics"): a turn that holds a run beside the captain's message stamps the action naming the message `captain` and the one naming the run `scheduled`.
A recurring schedule made by an action that names no message of the captain's is saved as a draft that runs only once the captain turns it on, and `schedule_prompt`'s `draft` keeps an underspecified ask for the captain to finish (`docs/automation.md`, "Drafts").
Catalog writes are ordered so overlapping Settings calls cannot duplicate a change or attribute the next value to the previous call.
Before piece 3, other changing channels remained named in the shrinking parity inventory.
Piece 2 removes ten channels, bringing the ceiling to 18; its initial ceiling was 28 after the new dictation setter joined main before piece 1 shipped; dictation migration remains in piece 3.
Theme/panel changes in `personalize` began refusing report wakes in piece 1; piece 4 replaces those write paths with the catalog.

Piece 2 adds Intelligence: first mate model and account, crew slot membership/reset, model pins, decision answerer, account rename/prefer/pause/disconnect and usage refresh.
Disconnect requires typed captain words and refuses the currently attached first mate account, even if a different account is saved for the next turn.
Own model changes reuse the existing idle-boundary rebind.
The model-pins action replaces only the active, ordered pins.
Decision answerer changes preserve outbound consent and never handle keys.
Accounts are read back through their metadata view after writes; account write replies are acknowledgements, not the saved value.
The first mate's own account (`firstmate-account`) is a line apart from crew work's preferred account (`account-prefer`), and Settings → Intelligence writes it through the same line.
It takes an eligible account of the provider of the first mate's model and refuses another provider's account in words that point at the model; its feed line names the account by label.

Each shared request's setting fields are claimed by action lines (`fields`), or named in `ACTION_FIELD_EXCEPTIONS`.
Parity reads the request schema itself: adding a field to appearance, layout, presence, routing or decisions without a claim or named exception fails the check.
Sharing's selector enum is checked per choice too.
The decision format version and captain-only outbound consent are explicit exceptions.
The first mate's shared-object boundary uses these same field claims to preserve every unrelated value; the one-panel limit remains separate, and a reset to defaults that keeps every panel's visibility and collapse is its one exception.
The tool's own-words action list is derived from the catalog tiers, including guidance actions.

Piece 3 makes parity strict: every changing core channel is a catalog line, an existing-ability reference, or a named non-setting exception.
There is no pending inventory.
Project configuration was an explicit exception until piece 4.
Login/dock now use core dispatch with field-scoped permissions.
Release-page opening records every successful request; signing out of a project host needs typed captain words, and reaches any host the app is signed in to, as Settings does.
Sharing, its ask, purge, panels consent, recovery and ask-first merge remain captain-owned.
Hand-over actions offer a card opening the relevant Settings section, never submit credentials.
Voice download runs through core dispatch over a host capability; model-file serving remains desktop-owned, and a host without that capability refuses the request.
Existing task/card/panel-removal abilities remain their only execution paths.
Captain sign-in/key/consent actions also leave a trail, with no credentials in that trail.

Piece 4 adds `theme`, `panel` (rail, position and visibility), and `project-settings` to the same catalog and dispatcher.
`configure_repo` is retired; `personalize` keeps only removal, and a panel instruction is a `direction` scoped to the personal workspace.
Both actors get an attributed feed line and operation for each applied change, the captain's settling as a run ("Settled runs" below); project operations stay with their project and use the existing `repo_configured` refresh event, not a second personalization event.
No-ops and refusals add no success trail.
Shared appearance/layout channels enforce the named action's field boundary; panel arrangement resolves defaults, preserves collapse, refuses unknown surfaces and a full target rail, and stores only placement deviations.
Sign-in refusals' "Keep it on this computer" way now points at `app_change project-settings` too.

The Settings parity piece (INF-5354) gives the first mate what a person can do in Settings, through the same requests, wherever no ground keeps it the captain's (primitives/app-actions.md, "What stays outside the catalog").
`ambient-music` pauses and plays again (`on` true takes a pause away, as the Settings switch does); `ambient-away` is Pause when you're away; `card-size`, `language` and `usage-unit` claim their appearance fields; `dictation` is `own-words`; `panel` takes `pick` (a full rail's More pick) and `reset` alone; `model-pins` takes `restore`.
New acts run Settings' own buttons when asked: `update-channel`, `update-check`, `inbox-link`, `panel-ask-again`, `decision-use-off` (off only), `device-keep`, `home-move-cancel`, `copy-stop` (stop only), `device-fix-work`, `device-try-again`, `device-restart` and `kept-job-check`; `panel-retry`, `private-site-remove` and `secret-end-read` (ending a read only) take the captain's typed words.
Every changing request, the window's own included, is a line or an excuse with a ground from a closed set, and every field of a claimed request is claimed or excused.
A window's own setting (its look,
layout,
update,
key reminder,
dictation settings and speech model,
`window: true` on its action's page in `app_state`) is changed at the window `app_change`'s `computer` names,
a Mac that controls this one,
or this computer's when it is omitted (docs/view.md,
"What the first mate asks of a window").

`window-size` (FI3-524, `asked`) claims the appearance's size: 80, 90, 100, 110, 125 or 150 percent.
The Size picker, the size keys, the View menu and command search make the same change as the captain, so a run of them leaves one attributed feed line and operation, and the first mate makes it when asked.

`own-theme` (`asked`) saves, changes and removes the person's own color themes, as `ambient-own-style` does for ambient styles (docs/themes.md, "Your own themes").
A save is a name, an optional built-in theme to start from and the colors that differ; the line tells each color's job, the app keeps colors readable, and its answer names each color the app moved.
A theme with a fault is refused in words and nothing changes; the `theme` line wears a saved one by its `own-` id.

### Settled runs

A run of the captain's own steps on one setting is one feed line and one operation, written where the trail writes them (`settle` in `src/core/dispatcher/actionTrail.ts`; the captain's answers on FI3-1330).
One drag of the window wash slider, a held size key or a panel folded and opened again would otherwise write a line and file a task number for every step.
A setting is one catalog action and its target:
a panel by surface,
an account by id,
a provider's preferred account,
a crew slot by offering and slot,
an integration's action by integration and action,
a computer's switch by computer and switch,
how calls sound by which of pace,
wait and voice changed and a voice's model (`settlesAs` on the catalog line),
or the action alone,
at one computer:
a step pressed in a panel in another computer's window runs at that computer,
and its line names it.
The run's first step writes its line and files its operation, and each later step rewrites both in place: the same row and the same task key, with the step's words and time.
A scale setting's line says where the run started and where it settled (`settled` on the catalog line: `window wash 48% → 76%`, `window size 100% → 125%`); every other line says the setting's settled state in its usual words, and a panel's says what changed since the run's first step.
A run ends when `SETTLE_MS` (10 seconds) pass with no further step, when any other line enters Activity, or when the captain changes another setting; the next step starts a new run with a new line.
A first mate change on the same setting writes its own line, so it ends the captain's run too.
A run that comes back where it started is withdrawn at once: its line leaves Activity and its operation leaves the record, because nothing changed (`TaskService.archive.withdrawOperation`; its task key is not reused).
Only the captain's changes settle.
Each change the first mate makes stays one line and one operation, so the answer check still finds one action per captain message (`docs/task-capture.md`).
Acts rather than values never settle or withdraw: every `alwaysTrail` line, the usage refresh, an account renamed or disconnected, a device removed and crew slots reset.
A project's setup, settings, where it runs and its removal write their own events (`repo_setup`, `repo_configured`, `repo_runs_on`, `repo_unregistered`), one line per change.

The event seam holds the one fact the run needs from Activity: which run Activity's newest line belongs to (`activityRun` in `src/core/eventSeam.ts`).
A step's `personalized` event carries its run's id, and a withdrawal carries `withdrawn`; the seam rewrites or deletes that row in `activity_events` only while it is still the newest line, and any other line ends the run.
The run is the generic `feedRunSchema` (`src/shared/events.ts`), read through `feedRunOf`: a copy's count of what it sent so far to a Mac being set up rides the same seam as a `device_setup` run (`docs/devices.md`, "How far the copy has gone"), and so ends a captain's run as any other line does.
`changesFeed` (`src/shared/feed.ts`) makes `feed.recent` read again on a rewrite and on a withdrawal, so Activity draws a run as one line with no change to the panel or to `PanelFeedLine`.
A run lives in memory: a restart ends it, and the record and Activity keep what it settled.
`src/core/core.settings.trail.test.ts` ("settles a run of the captain's steps on one setting into one line and one operation", "starts a new run once the captain's setting has rested for the wait") and `tests/e2e/activity-runs.spec.ts` hold it.

### The fixed-context budget

A rule that the core, a tool description and a parameter each stated is said once.

- **One home per rule.**
  The core keeps which move and when.
  How a call works is the tool's own text: what a spawn's intent carries and what queues it, each `shape` fact's rule, the notes policy (`remember`), revise-in-place and what an effect is (`emit_card`), and that only a card's author withdraws it (`close_card`).
  A tool's text drops what the core already says: that crew_status outranks memory, that a red check is diagnosed first, where theme and panel changes go.
  A rule the host enforces is said once, as its refusal's text, and neither the core nor a tool's text repeats it: a note with no task, a second card beside a crewmate's, a merge card the crewmate owes, a merge with autonomy off.
  A rule a wake carries leaves the core: what the captain's Start asks, what a queued task's first start asks (`ready-start`), and what a capped task holds until the steer.
  A sentence kept to compensate for today's model stays and is marked as a ceiling in a comment beside it (`docs/principles.md`, "Build the agent's reach, never its verdicts").
- **A seat is not served a field it can never use.**
  The first mate's `required_actions` leaves out a plan card's step fields and a crewmate's `now: true` (`requiredActionsDescription`, `src/core/pi/cardTool.ts`), since its cards declare no plan parts and the host takes neither there.
- **A fixed choice is one string with an enum** (`stringEnum`, `src/core/session/tools.ts`), not a union of literals.
  The values and the validation are the same on both runtimes; `claudeTaskTools.ts` reads the form.
- **A shape a zod schema owns is one `zodParameter`** (`src/core/session/tools.ts`), never a spread of `z.toJSONSchema`.
  It leaves out the JSON Schema dialect line and the safe-integer range zod writes beside each integer, which no model acts on.
  It also leaves out a string's length, an array's item count and an object's closed flag: the tool parses the argument with the same zod schema, which refuses a value past one and names it.
  A pattern, a number's bound, an enum, a constant and the required fields stay, since a model writes a value from them; a count a model must plan around is said in the parameter's description.
- **emit_card describes only its top-level parameters.**
  A Claude seat was served no nested description until INF-744,
  so each nested rule rides its top-level parameter's description,
  such as `actions` or `asks_again`,
  or `CARD_MECHANICS`;
  `claudeToolSurface.test.ts` holds that none of the first mate's tools describes a nested parameter.

The first mate's budget is derived: the 65,536-token floor, minus the 12,288 reserve, minus a promised 31,428-token conversation, is 21,820: the 19,772 its situational guides' move behind a read reached, raised by 2,048 until the AXI change brings the prompt back down.
A crewmate's budget, for each runtime and kind of work, is derived from the same floor and reserve: the conversation is promised at least as much room as the fixed part takes, so the budget is half of what the floor leaves after the reserve, 26,624, and the captain raised that by 4,096 to 30,720 after per-task notes were counted and by a further 3,072 to 33,792 when the next trim stopped short of 90%, which leaves the conversation 19,456.
The first mate's reading counts every one of its tools' schemas,
though its session is served them as commands and pays less:
the served size is the seat summary point's to read ("The first mate's commands" in `docs/axi-commands.md`).
A crewmate's reading counts what its session is served: the prompt with its commands note (`appCommandsNote`) and the schemas of the tools it still holds by name, never a bridged tool's schema.
`tests/helpers/promptBudget.ts` is the one measurement both read.
Those window budgets are in the app's own count, a token for every four characters, which the pre-send guard that keeps the window uses too.
That count reads the served text low,
so the tests state each budget and reading in real tokens,
as `tests/helpers/realTokens.ts` estimates them from counts Claude Code reported for the served prompts and tools.
Each budget is restated by what the text that filled it takes in real tokens,
1.295 for a crewmate and 1.343 for the first mate,
so it allows no more text than before:
43,760 for a crewmate and 29,304 for the first mate.
Each budget has two lines (`docs/testing.md`, "The prompt budget's two lines").
`tests/firstmate-fixed-context.test.ts` and `tests/crewmate-fixed-context.test.ts` fail a change only past the hard line:
a quarter over the first mate's budget,
36,630 real tokens,
and one and a half times a crewmate's raised budget,
65,640.
The prompt-budget check on main fails past the budget itself, and a red run files one trim task, which works as "How a trim works" says.
A change that would cross the budget trims first where it can.
A revision never raises a budget on its own.
A room-restoring trim measures the same served prompt and tool schemas at both ends of the preceding fourteen days, including the runbook guide index for the first mate and the largest backend/procedure case for a crewmate.
When that window crosses the fresh-history rename, read the earlier tree in the archive named by the root commit rather than shortening the window.
Report net growth, the chosen growth horizon, the restored room and the forecast's limits with the change's verification; these are measurements, not a second failing ceiling that makes the restored room unusable.
Only the captain raises a budget, when a trim finds that what every task needs no longer fits; an overrun below the hard line spends promised conversation room only until its trim merges.
Each revision file says what its words cost, and names the one home of each rule it adds.
The test's ledger names, for every rule taken out of one text, the text that still says it: the core, a tool, a command's help, a wake, or the refusal that answers the call breaking it.
The first mate's ledger is `tests/firstmate-ledger/`, one file per trim: a new trim adds its own file there.
A sentence that decides consent, what reaches the captain, merges, tests, private data or deleted files is protected word for word, and only the captain's approval changes one (`docs/testing.md`, "The protected sentences").
The crewmate prompt follows the same homes: its tools say how `check_change`, `read_workflow`, `github_write` and `report` work, their refusals hold the repair, rerun and baseline limits, and the prompt keeps which move comes when.
`file_followup` owns filing eligibility, duplicate searches, dependencies and continuations; `note_progress` owns the plan format, `report` owns waiting and finished declarations, and `emit_card` owns completion-card shapes.
The general validation resource rule owns secret handling on every tier;
the core keeps the specific Keychain consent sentence,
and the `keychain` guide holds the scratch home and stand-in instructions.

### Guides a crewmate opens

Rules only some work needs leave a crewmate's prompt for a guide it reads whole when that work comes (INF-16001's approved plan,
part 4):
`infinitary-task-axi guide <name>` answers `cards`,
`demos`,
`evidence`,
`keychain` or `risk-radar`.

- **One author.**
  `src/core/prompts/crewGuides.ts` holds each text and the one sentence that stands in its place in the prompt, which names the moment and the whole command.
- **No setup loses a rule.**
  A crewmate that cannot open a guide reads its text whole where that sentence would stand (`crewPassage`):
  an unsafe data reader,
  and one on a computer that does not list the `crew-guides` contract change.
  `opensGuides` (`src/core/orchestrator/crewAppCommands.ts`) decides it once at the open, for the prompt and the command alike, and `src/core/prompts/crewGuides.test.ts` checks every setup.
- **What never moves.**
  A protected sentence stays in the prompt word for word (`docs/testing.md`, "The protected sentences").
  So do the rules on pronouns, language, times and computer names (`CREWMATE_WRITING`), since they cover reports, replies, commits and comments as well as cards.
- **After a fold.**
  The `cards` sentence asks for its guide again once the conversation folds into a summary, since the summary may not hold it.

### The start-up text is the same for every task

A crewmate's prompt is the same bytes for every task of one setup, project and rigor level, so the next task reads it from the provider's cache.
What belongs to one task rides its messages:
its evidence,
temporary and card body folders (`foldersNoteFor`,
`src/core/orchestrator/promptContext.ts`),
served on the first turn and again after a fold (with the fold's own line when it lands inside a running turn, `steerFold`),
a move or a renewed conversation,
as the computers paragraph is.
The working copy's instruction file is named without its folder (`projectInstructions`), and Claude's own working-folder block goes in its first message (`excludeDynamicSections`).
Pi ends its prompt with the working folder and lists each project skill by its path, after the shared text, so a Pi task reuses the text before them.
`crewPromptStability.test.ts`, `crewTurns.test.ts` and `claudeProjectResources.integration.test.ts` hold it.

### How a trim works

A trim brings the served text back under its budget without losing an instruction (INF-6559's plan, which the captain approved).
It runs at the Careful level on the strongest model, so a second crewmate reviews it before it reaches the captain; the Automation rule that files it asks for both.

- **Its order of work.**
  1. Move what only some work needs.
     A passage moves to a page read when needed, such as a runbook skill or a tool the agent opens for that work, only when it is conditionally useful, never because it is long.
     It leaves one sentence in the always-served text saying when to open its page.
     A refusal the agent meets only after the mistake is never the new home of a rule.
     The first mate reads no skills: its pages read when needed are its guides ("Guides read when their moment comes") and the wakes that bring the work, and a test holds most of their words, so a move into one is a change of its own.
  2. Remove true repeats, quoting the copy that stays.
  3. Shorten a sentence only when its meaning is unchanged.
- **Its target.**
  Each reading comes to 90% of its budget or under, the `trimTarget` the budget tests print.
  A trim never drops or weakens a rule every task needs to get there.
- **When it stops.**
  When only text every task needs is left and it still does not fit, the trim stops.
  It reports each reading's measured size and how much of it every task needs, and asks the captain about the budget on a card.
- **The list and its marks.**
  `node scripts/served-sentences.ts` lists every served sentence a change removed or altered, before and after, for both instruction sets, from the text the budget tests count (`SERVED_TEXT_OUT` in `tests/helpers/promptBudget.ts`), including bridged task-command help (`commandHelp`) and each seat's call template lines (`src/core/axi/seatTemplates.generated.txt`).
  `tests/crewmate-fixed-context.test.ts` also counts the bridged command lines and each command's help, and `tests/app-tool-command-help.test.ts` checks per command that each verb's `--help --full` carries every sentence of its tools' descriptions and field descriptions.
  It compares the working copy with where it left `origin/main`, or any two versions with `--base` and `--head`.
  The script only lists.
  The trimmer marks each listed sentence kept, with its meaning unchanged; moved, quoting its new place; or dropped.
  A sentence still served that no longer says everything it did is marked dropped, quoting the cut words.
  The marked list goes in the change's verification, and the reviewer judges each mark.
- **What a trim never edits.**
  A trim never edits a test's expected wording or a pinned digest of served text.
  A sentence a test holds, such as a ledger's `says`, changes only in a change of its own, with the captain's approval.
- **What the merge card says.**
  It lists every dropped or weakened instruction in plain words.
  It says no rule changed only when the reviewer confirmed the marked list.
- **Every other change too.**
  Any change that removes or alters a served sentence attaches the same marked list to its verification, and its reviewer judges the marks.

## What a context carries

Each input the first mate is served opens with one context, and a context carries the saved facts once per conversation, then only what changed (INF-1712, the captain on INF-1699's finding 1).
`ContextDelivery` (`src/core/orchestrator/contextDelivery.ts`) keeps what one model conversation has read, by section, by row and by field.

- **Complete, then changes.**
  The first context of a conversation is complete: every saved section whole, with `delivery` saying so and saying once how a later context reads, so a later context's `delivery` is the one word `changes`.
  Each later context carries only the sections, rows and fields that changed since the model read them: a row section lists `changed` rows and `removed` ids; a whole section is sent whole when what decides it changed; `removed_sections` names a section now empty.
  A changed row carries its id fields and only its fields that changed, each replacing that field of the row the model holds; a field given as an empty string is now empty; a row the model has not read since the last complete context comes whole (INF-16819).
  An ordinary wake with nothing saved changed carries none of them.
- **What decides a change.**
  A row or whole section may declare what decides it (`same`), so a part that only moves with the clock is not sent alone.
  A crew row's report time, the since-times in `line_wait` and `job`, and the time in `check_back` decide nothing by their time: each is sent again only when its own words move or the row comes whole, and `crew_status` reads it now.
  `quota` goes again only when an account's state changes - running out, coming back, a held reading, a reader offer - so its percentages in between are as of when it was sent, and `app_state` with action `refresh-usage` reads current usage.
  `recent_fleet_outcomes` is rolling: each new outcome goes once, and the oldest drops off with no `removed` id.
- **The read witness moves the view.**
  What the model holds moves only when the backend reports the input read (`input_read`), never when an input is built or queued.
  An unread steer, a failed turn or a refused delivery sends its changes again in the next input.
  Two inputs built before either was read are applied in the order they were read.
- **A new conversation starts complete.**
  A fold of the conversation,
  a restart,
  a session on a new conversation id (a fresh start, a renewal, a move or a context recovery) and a rewrite of the conversation's files by the sweep for words from outside each reset the view,
  so the next context is complete again,
  whole in every case but a fold ("A fold serves a compact context",
  below).
  A session reopened on the same conversation id,
  such as after an account change, a model change or Retry, keeps the view:
  that conversation still holds what it read (`ContextDelivery.attach`;
  `contextDelivery.bounded.test.ts` runs every order of six such events).
  An input sent before the reset and read after that complete context still counts, in read order, so a stale fact it puts back goes again in the next input.
- **The saved sections.**
  `project_scopes`,
  `repos` (by repo id),
  `crew` (by task id),
  `computers`,
  `own_build_note`,
  `computer_versions`,
  `secrets_locked`,
  `backlog_note`,
  `backlog` (by project),
  `firstmate_tasks` (by task id),
  `open_cards_note`,
  `open_cards` (by card id),
  `open_asks_note`,
  `open_asks_unlisted`,
  `open_asks` (by ask id),
  `introduction`,
  `schedules` (by id),
  `recent_fleet_outcomes` (by outcome,
  rolling),
  `directions`,
  `saved_knowledge`,
  `surfaces`,
  `integrations`,
  `models_by_intelligence_bucket`,
  `quota`,
  `project_filter`,
  `captain_time_zone`,
  `captain_language` and `self_source`.
  After a fold, `crew_lines` (by task key), `open_card_lines` (by card id) and `open_ask_lines` (by ask id) hold rows of `crew`, `open_cards` and `open_asks` as lines.
  `secrets_locked` points the first mate to the unlock card only while Secrets remains locked after a Linux start.
  A row carries the time a fact runs from, never an elapsed time, so it changes when its fact does and never with the clock; `as_of` says when the input was read.
  `directions` is one section: when any direction changes, every current direction goes again whole under its authority line, so the model never holds part of the set.
  `saved_knowledge` says only how much the captain's collection holds, never a saved entry; the first mate searches it when a message needs it (`docs/knowledge.md`, "Knowledge as needed").
- **The computers it reaches.**
  `computers` is served only while another computer runs work, and `computer_versions` names each computer's running version.
  The first mate's own line adds its update channel and any newer version offered on it, and `own_build_note` says how to answer from them (`docs/devices.md`, "Running versions in first mate facts").
  A computer added by its address carries `ssh` there, its address and this computer's connection to it, and while any does, `computers` adds the rule for using that reach (`docs/devices.md`, "What the first mate knows of SSH").
- **The facts of one input.**
  `as_of`, `captain_resolutions`, `thread_activity`, `visible_card_hint`, `about`, `captain_at` and `recovery` belong to the input they ride and are sent whenever they apply.
- **Its long reads come first.**
  In the app, the `crew` rows are read on main-thread turns of their own just before the turn that builds and sends the input (`ContextReadAhead`, `src/core/orchestrator/contextReadAhead.ts`), so building a context and starting its turn never hold the thread together.
  After a fold every open message is listed, so those rows are read ahead beside the crew's, on a turn of their own.
  Rows read for the context after a fold carry their lines, and rows read before the fold are never served after it.
  An input is of one moment, so those rows are used only while nothing has been written to the saved record since they were read, and for a second at most; otherwise they are read again, up to three times, and then in the turn that builds the input.
  The first context after the app starts also makes its other long reads once ahead, each on a turn of its own, since each is slow the first time.
  The input that follows a fold inside a running turn is built whole at once, because the turn's next request must read it.
- **The crew lists started work.**
  `crew` lists every active task: running, idle, paused, held, and work on a computer that cannot be reached.
  `crew_status` without a task id answers one short line per crewmate that is running, flagged or waiting and counts the rest; started work back in the backlog keeps its line where a fact flags it, such as the stop its crew declared, and queued work is only counted; with a task id it answers that task's full state (`src/core/pi/crewStatusLines.ts`).
  Unstarted work is the `backlog` section's count per project, one row per project beside the note `backlog_note`, so a count that moves sends that project's row alone; the `tasks` query reads it, a page at a time: a list that stops short names the `next` that alone reads its later pages from the one cut its first page took, under that page's filters, and a `next` whose cut is no longer kept, or was taken by an earlier session's tool, is refused.
  The same query takes `since` and `until` for a review window, as a crewmate's does (`docs/axi-commands.md`, "Reading a review window").
  A list that stops short keeps the one cut its owner took in the same read as the first page - every matching task id, in order - and its later pages read those ids, so work started or updated between pages neither drops nor repeats a row; a page with no kept first page reads the live list.
  A list row is the task's key,
  status,
  title,
  waiting line and closing reason,
  and a `text` search's row adds `match`,
  where its words matched (`docs/task-record.md`,
  "Searching the record by its words");
  everything else,
  its goal and policies among them,
  is a by-key read away,
  so the default page,
  of at most 30 rows and,
  for a `text` search,
  only as many as fit 8,000 bytes,
  stays short enough that no runtime cuts its middle (INF-9156);
  a page of 100,
  or a review window's,
  may not.
  A by-key read of `timeline` or `reports` answers whole entries, newest first: `limit` of them, or without one those that fit 8,000 characters, and names the `next` that reads the older ones from the same copy (`docs/task-record.md`; `src/core/pi/taskEntryPages.ts`).
  A closed task's overview keeps the choice, the answers and the closing card's words; the card's markup is in `field: resolution` (`src/core/pi/taskClosingWords.ts`).
  The overview says each fact once and names each field it shortened or left out (`docs/task-record.md`, "By-key closing resolution").
  `side_effect` true lists only side-effect tasks, such as the ones waiting to act when work ends, and false leaves them out, so finding every waiting task needs no text search over long goals.
  `marker` lists the tasks a whole marker finds and `marker_prefix` those any marker starting with the prefix finds,
  each row naming the markers that found it,
  a closed task's markers carried on into the task that replaced it (`docs/task-record.md`,
  "A task's markers").
- **Tasks assigned to the first mate stay listed.**
  `firstmate_tasks` lists each live task assigned to the first mate (`docs/task-graph.md`, "A task assigned to the first mate"), such as an after-merge step a merge left to it: its key, title, goal, where it stands - waiting for its blockers, due at the next sweep, unstarted, or handed to the first mate - what it waits for, for a step its origin's key and why, since when it stood and how it closes.
  It goes whole in each new conversation and after a fold, then as a row joins, changes or closes, and the `backlog` count leaves those tasks out.
- **A fold serves a compact context.**
  After a fold, the next context is complete and compact (INF-16820): the same sections as a new conversation's, with most rows as one line each, kept short because it returns after every fold.
  A new or replacement conversation still gets every row whole (`ContextDelivery.reset`, `completeAs`).
  `crew` keeps the whole row of each task that is running or flagged,
  those rows sharing one set of fields so the encoder names each field once (`oneTable`),
  and `crew_lines` holds the rest:
  key,
  short title and what the task waits on,
  or that it sits in the backlog.
  Flagged is a background job running, a stall, an unread steer, a computer out of reach or a restart not carried on from.
  An idle task whose heavy run waits in the heavy-run line is a line that says so:
  that run is its crewmate's background job from the moment its command starts,
  so the job counts as waiting only while its row says "waiting in line",
  and the row comes whole when the wait ends.
  A task with one heavy run running and a second waiting stays whole.
  A line says the task's review state beside whatever else it waits on, since no other wait holds back a review that only the first mate can start.
  A line stands until its row changes, so it carries no elapsed time, and a wait on the task's open card ends with that card, which no change to the task's row would say.
  `open_card_lines` and `open_ask_lines` hold one line per open card and open message, every message included.
  A message typed under a reader's card is marked in its line as in every other read of it (`servedReplyStart`).
  `project_scopes` is one table that gives each project's delivery,
  autonomy and rigor beside its scope,
  in place of its row in `repos`;
  its whole settings `app_state` reads with action `project-settings`,
  and a personal workspace's row stays whole.
  `directions` is the same rules and directions as a new conversation's,
  every field and word kept,
  written as one table (`directionsTable`):
  `heard` is where it was heard or false,
  and `heard_card` and `heard_task` name the card or task.
  Both keep that form until the next whole context.
  Every other section goes as in a new conversation: computers, models, schedules, integrations and the first mate's own tasks among them.
  The one home of how to read lines is the context's `delivery` words (`DELIVERY_COMPACT`): words in a line are cut short, and a card or message is read whole by `open_work`.
  A task's own rule stands beside its lines (`crew_lines_note`):
  read it whole by its key before acting on it,
  and answer what is open from the context's own sections,
  `crew` and `firstmate_tasks` among them,
  with no list read but the unstarted tasks `backlog` only counts;
  said only in `delivery`,
  a model steered from the line.
  A row held as a line comes whole, once, on its first change after the fold, and takes the line's place; `removed` takes a line away by the same id or by the key it is named by.
  A row the first mate read after the fold from an input built before it also counts as part of a row, so it goes whole again.
  The context carries `recovery` (`FOLD_RECOVERY`): carry on from this context, not from the summary alone, with no list to read first but the unstarted tasks when they matter.
- **Open work is read on demand.**
  `open_work` with `index` reads one short row for every message of the captain's not yet ended and every open card as the app holds them now, and `ask` or `card` reads a row whole.
  A `card` read says each fact once:
  the card's words,
  what its drawings and pictures say,
  its fields with the values each may send,
  its thread,
  and each choice with what pressing it does (`src/core/orchestrator/cardReadParts.ts`).
  It leaves the body's markup out and names the read that gives it, `card` with `markup` true, which answers the body exactly as saved.
  A bare `open_work` reads the full overview: each message's first 400 characters and the tasks it lists, and each card's choices and the captain's words it still owes an answer to.
  `open_work` with `search` lists cards open or closed whose title or task's title holds every word, newest first, twenty a page, each with its task, and its place or when it closed; `next` reads the following page.
  The matches come from the record process (`docs/task-record.md`), never the main thread.
  A card the stack does not draw carries its `place` in the index, the overview and `open_cards`, and a card read always does (`docs/card-threads.md`, "Where a card is").
  The messages include those still in a turn or waiting to be read, which the answer check judges only once their turn closes; `open_asks` lists them too.
  A message read whole carries its pictures as the pictures themselves, each checked against its saved copy, and a thread carries the settings the captain sent with each reply.
  A read longer than one part comes in parts of one version: each part names the next, bound to a digest of the whole, and a part of a version that changed since is refused rather than stitched to an older one.
  A fold during a turn that goes on - a retried request, a fold before the turn's next response, an input not yet read, or a backend that cannot say - steers that complete context, with its recovery, into the running turn, so it reaches the model before that response.
  That recovery goes ahead of the captain's words still queued, which keep their order, so the turn's next request reads it (`ModelSession.steerFirst`).
  A fold after the turn's last request steers nothing, since a steer would start a model request of its own; the next input carries the recovery.
  The recovery stays on each input until one carrying it is read, and its steer is never redelivered as the captain's words.
  `src/core/orchestrator/openWork.ts` reads the owners' saved records and changes nothing.
- **The first mate on Claude writes its own fold summary.**
  Its fold keeps what the context after a fold and the task record cannot give back:
  the captain's live asks quoted whole,
  its promises and waiting steps,
  its work in flight and the captain's rulings,
  in up to 6,000 tokens (`FIRSTMATE_SUMMARY_INSTRUCTIONS`;
  `docs/claude-client.md`,
  "The first mate's summary").
- **A crewmate's fold sends it back to its record.**
  After a crewmate's conversation folds, its next turn's input says so ahead of the words that came after the fold, and tells it to read its brief, the captain's replies under its cards and its open cards from its task record with `tasks` before going on, naming where its whole conversation is saved (`crewFolds.ts`, `CrewSessions.foldToTell`).
  A task with a saved Progress list hears that list whole on the same line, since a summary may not keep it (`docs/task-record.md`, "The plan a crewmate reports").
  A fold the host heard also serves the task's Already allowed list as it stands now, or that nothing is allowed now, after the line (`docs/delivery-rigor.md`, "What the captain already allowed").
  The line stays on each turn until one carrying it is read, as the directions a fold drops do (`primitives/standing-directions.md`).
  A fold during a turn that goes on, or one whose backend cannot say, is steered into that running turn at once, ahead of the steers still queued, as the first mate's recovery is (`CrewSteer.steerFold`); a backend that takes guidance only between turns, a review, or a turn held for its computer hears it on the next turn instead.
  A fold Pi makes to send a refused request again (`context_compacted`'s `retry`) is steered once until the crewmate's next tool call:
  Pi retries once per input it reads,
  so a line after every such fold would let a turn that never fits fold without end (`CrewSessions.hearFold`,
  issue #1509).
  Only the steered line's own read tells the fold, since a request can begin before a steer is taken, so a steered line the turn ended without is told on the next turn, never handed back as guidance.
  A prompt that told the fold and came back unread leaves it to tell again (`docs/inbox.md`, "The honest retry").
  Until it is read the fold is kept on the task record by the conversation's resume token (`TaskTurns.holdFold`, `foldTold`), so the same conversation reopened after a quit, an update, a move or a stop still tells it on its first turn.
  A renewed conversation hears none, since it starts from its brief with the restart's own reason.
  A conversation on a computer that does not report its folds hears on every turn after its first that it may have folded, with the same reread.
  A line weighed against one frame while no conversation is open counts the fold line its reopen tells (`CrewSessions.foldToTellOnOpen`, `candidateFrameBytes`).

`src/core/orchestrator/contextDelivery.test.ts`,
`contextDelivery.readBack.test.ts`,
`contextDelivery.bounded.test.ts` and the "INF-1712" and "INF-16820" tests in `src/core/orchestrator/firstmateAgent.context.test.ts` hold the first mate's fold,
with `tests/e2e/firstmate-fold-context.spec.ts` in the running app,
and `src/core/orchestrator/crewTurns.test.ts` ("a crewmate's turn after its conversation folded into a summary"),
`src/core/orchestrator/crewTurns.folds.test.ts` and `src/core/orchestrator/crewFolds.test.ts` hold the crewmate's;
`latestContext` in `tests/e2e/providerRequest.ts` folds a request's contexts in order the way the model reads them.

## A late turn's cut

A provider keeps a conversation's prompt cache for an hour at most, so a first mate turn that starts later pays full price for the whole conversation again (outside issue #2073).
Such a turn goes on in a cut copy instead (`src/core/session/lateTurnCut.ts`), on every provider and with no setting.

**When.**
The turn starts 60 minutes or more after the conversation's last request began (`LATE_TURN_MS`),
as the usage ledger keeps it (`firstmateUsage`),
and the cut takes at least 25,000 tokens off its request (`CUT_LEAST_TOKENS`).
The count is an estimate from characters, less the state sent again.

**What goes.**
Everything before the last three turns is cut:

- A tool answer over 2,000 characters becomes a note that names the command,
  when it ran,
  the answer's length and the tasks and saved knowledge it named,
  says the first mate read it then,
  and says to make the call again for a detail.
  An answer its note would not shorten stays whole.
- Each context the app served becomes one line that names the tasks and saved knowledge it named, and the turn's own input carries the whole state again, compact as after a fold.

A note names every task and saved knowledge entry of its text, an entry with its title, and none from inside words from outside.
It gives an entry's id alone when no title is sure, and leaves out an entry the text mentions by its id alone, such as in a history or a line saying what superseded it.

**What stays, byte for byte.**
The captain's words, the first mate's own words and calls, shorter answers, pictures, every wake, crew reports included, the last summary and the last three turns.
On Claude a turn is a prompt the app served;
on Pi,
whose transcript keeps a message sent into a running turn as a plain message,
one read after the first mate had finished answering counts as a turn too.
Words from outside go whole or stay whole, since the cut takes a whole answer or a whole context.

**What the first mate hears.**
That first input carries `recovery` (`CUT_RECOVERY`,
`src/core/orchestrator/contextRecovery.ts`):
it read all of it in full when it came,
what it said and did from it stands,
and a detail a note no longer holds is one command away,
or in the captain's original message when the task lacks it.
It hears too that it has seen the tasks and saved knowledge a note names, and that a note leaves out every other fact, so finding no trace of something is a reason to look, not to deny.
The words lead with the reading, since a model that finds only the notes can deny it ever read what they stand for.

**How it is applied.**
`FirstmateSeat.admitTurn` cuts before the turn's input is built, once for messages that arrive together, and the pass over words from outside keeps off the files meanwhile.
On Claude the client resumes a copy under a new id (`docs/claude-client.md`,
"A late turn's cut copy");
on Pi the same session goes on with Pi's own `context_edit` entries (`src/core/pi/piLateTurnCut.ts`).
The saved conversation is never changed.
On Claude the seat saves the copy as its conversation once the model answers in it (`late_cut`), so a restart before then opens the original.
On Pi the edits are in the file from the start, so a restart before then goes on in the cut, and the session reads from the file that no answer has come in it yet.
On both, the summary point goes on as it was (`docs/firstmate-runaway-hardening.md`,
"The first mate's own point").

**When it does not open.**
A copy that is missing, that the client cannot open or that the provider refuses leaves the same turn to the whole conversation, which is not cut again until the app restarts.
On Pi the session branches back to before the first edit, writes again what failed turns had told the model since, and sends the prompt and its steers again.
An outage or a spent allowance says nothing about the cut, so the turn fails as any other would and its retry goes on in the copy.

`src/core/pi/lateTurnCut.property.test.ts` holds what goes and what stays over generated Claude and Pi conversations,
`claudeLateTurnCut.integration.test.ts` and `piLateTurnCut.integration.test.ts` hold it on the real client and the real Pi runtime,
and `firstmateAgent.lateTurn.test.ts` holds when the seat cuts.

## What the served text may name

The app serves one text to every user's first mate and crewmates: the two personas' prompts, each tool's name, description and parameters, the briefs, the wakes, the kind classifier's instruction and the personal workspace's seed.
That text speaks for every project the app works on, never for this repository's own setup: its CI lanes and the Mac mini and virtual Macs that run them, its signing scripts and folders, its releases, and its tests, scripts and documents.
Those stay in `AGENTS.md`, `docs/` and `scripts/`, which a crewmate working on this repository reads before anything else, as a crewmate on any project reads that project's own instructions.
A rule every project needs is said in words every project has: the signing material a project keeps on this computer, not this repository's signing folder; the project's checks where it lives, not a workflow of ours; a project's own tests, not a file of ours.
The same boundary holds for what the host does on its own: a behavior keyed to this repository's workflow names, runners, labels or folders would be a leak, while one keyed to what any project declares - its lockfile, the workflows its host lists, its instructions - is not.
`tests/served-boundary.test.ts` holds the part that is a fact of the tree: a served text names no file this repository tracks, no workflow of its own and no `INFINITARY_` setting the app itself never reads.
Whether a sentence would read true in a project that is not this one is judged in review and measured by replay, never matched against a word list (INF-1549 removed the first such sentence, on signing inside a disposable virtual Mac; INF-1553's audit removed the rest).

## An outside action that waits on work

When the captain's or a task's words make an outside action wait on work finishing, the first mate's outside-actions guide has it file the action as its own side-effect task, blocked by every task doing the work, and the outside-actions guide says what the host holds for it (`docs/task-graph.md`, "A side-effect task").
The host keeps only typed facts: the mark, its moment (tag or merge, which the first mate picks) and a tag moment's optional name expression, its waits, that each needs the merge, how each closed, and for a tag moment whether one matching tag holds every merged wait or a finished wait's merged part, which it reads with git (`docs/task-record.md`, "A tag wait").
Its crewmate's rule rides that task's own brief, so no other crewmate reads it.
The app writes no closing words of its own where a change is published (`docs/forge.md`, "A change that answers an issue").
When that action is telling an issue, ticket or request kept outside the app how the work ended, the Outside work items runbook's guide says how to file it, a fenced reader where strangers write to the item, and when the item hears the ending; that task names the item in its own words (`docs/runbooks.md`, "Built-ins").

## A wait's owner before the captain

A question reaches the captain only when the captain owns the wait (`docs/report-sort.md`, "Who owns a wait").
The `next-move` wake asks the first mate for one outcome: a start, a link, a settle, or, only for what the captain alone gives - a choice, consent, a sign-in, money or a device - its own card naming the task in `task_id`, or the task's crewmate card when one is up (revised, or asked through a steer), and `update_task` `captain_part` naming which, which the tool refuses while no such decision card is up.
A wait the first mate owns, its own assignment, a crew stop naming it or a queued task's wait for its go, is told again each repeat time while it stands and never becomes a card; the wake says so.
Any other standing part reaches the captain on the host's card only after two unanswered wakes, and that card says the first mate did not answer.
The first mate's start of a waiter behind a chain of waits is refused naming the chain's end, so its move goes to the one task whose move ends every wait behind it.
Which outcome fits stays the first mate's judgment; the host keeps the owner, the wake count and the recorded outcome as typed facts.

## An answer's closing receipt

Every `answer-closed` and `answer-chosen` receipt carries a `read` naming the exact `tasks` key; only the `next` instruction to use it is conditional.
That instruction covers any choice that files, starts or saves work by meaning, not by label: Approve and build, Start the next step and Save and defer are examples, not an allowlist.
The first mate judges what the choice authorizes under HANDOFF.
Before filing or starting authorized work it reads the saved plan with tasks by key, the standing rule in the core.
That read names the work already built on the plan (`built_on_by`), merged and dropped work included, and HANDOFF has the first mate reconcile it before filing or starting more (INF-976).
The answer-closed wake names that read when a choice just closed, and the answer-chosen wake when a choice was made whose task another card keeps open.
Routine acknowledgements and Abandon need no read.
The host does not parse action ids or labels into authorization.
The report may never have reached the first mate while its planner's decision card was open, so the receipt cannot assume an earlier report wake.
The context's recent choice line is a summary, not the full offer; the keyed task read remains the durable source.
Reading these typed records and filing their already-accepted work belongs to the first mate, not a retrieval crewmate.
HANDOFF still decides what the choice authorizes, and the pieces guide still decides how to reuse successors and link real prerequisites.

## An agreed conditional follow-up

A choice can keep one task parked while accepting a check that establishes when it may move.
The first mate reads the plans guide on that choice, or on a report that hands on an agreed step, and checks the source decision and existing owners.
An existing task that will do the check, after-merge step, first-mate assignment or event watch needs no second owner.
If none exists, the first mate arranges the agreed work in that turn and verifies its owner and trigger on the record.
A check that must run on merged main waits for the merge, not just approval of the repair's version.
A missing allowance or scope decision goes to the captain once; an unaccepted recommendation is not authority.
The first mate reads the check's verdict before applying the ordinary start rules to the parked work.
Nothing parses a choice's prose, records a promise on every report, or makes a task closing count as a passing result.

## An approved plan's chain

A plan card declares its parts and what each needs beside its steps for the captain, and the first mate's one `update_task start_plan` call files every part, step and link in one write (`docs/task-graph.md`, "An approved plan's chain").
The core tells the first mate to make that call in the approval's turn, to file and link none of the declared parts by hand, and to carry words or notes sent with the approval as typed `changes`; input beyond what a change can say wait for the captain's answer on a card.
The host keeps only typed facts: the declaration, its references, the captain's answers it reads `when` and the careful question from, and what the call filed.
Whether a choice approved the plan, and which words are changes, stay the first mate's reading; the host's one `plan-unfiled` wake follows only a default-choice approval with no words or notes beside it.
On a plan whose card declared parts, the captain's Start on its saved build is that approval: its `captain-start` wake names the plan, and the core tells the first mate to call `start_plan` then, never `start_now` on the build.
Work that waits on such a plan stays unstarted at the plan's answer, and the call moves that wait to the parts it files; when no part takes it, the host's one `plan-parts-wait` wake names the waiter and the plan (`docs/task-graph.md`, "A wait on a later plan").
