# Trim first mate tool text a guide or a neighbour already says

The first mate core read 762 tokens over its budget (22,582 against 21,820) after the spawn citations (about 180 tokens), the review-window reads (about 60), the card reads, views and files (about 90), the composition guide with the words around it (about 290), the put-off by reply with the shorter task and crew reads (about 190) and the persistent reasoning level (6) joined it.
This trim takes 874 tokens out, so the core reads 21,708 and keeps 112 tokens of room for the next growth.
Both budgets are unchanged; the crewmate's own trim is `trim-crewmate-field-repeats.md`.
The words cost the fixed context two entries on the core's GUIDES line, five words in `settle_task` and six in `open_work`; what moves joins the delivery, required-actions, schedules and directions guides, which are read only when their moment comes.

What leaves the tool text:

- A tool field's pointer to the guide that holds its rules, where the core's GUIDES line already names that field's moment for the same guide: `update_task`'s `crew_speed`, `decision_cards`, `cost_limit`, `runs_on`, `override_model_id`, `repository` and `hold`, `create_task`'s `side_effect` and `moment`, `spawn_crewmate`'s `into` and its shape's `override_model_id` and `review_of`, `move_task`, and the first mate's `emit_card` `required_actions`. `update_task`'s `start_plan` is served bare, as the start-plan guide is read before any start_plan.
- Repeats of a neighbouring text: the shape's `rigor_ask` and `delivery_ask` citation sentence, which `spawn_crewmate`'s `direction` says for all four asks; `start_after`'s "omit the group to start now" and its `after_task`'s likeness to `blocked_by`; `create_task`'s "when-ready can start now; declare blocked_by" and "Basis checked at start", which its `start_policy`, `blocked_by` and the shape's `basis` say; `update_task` `blocked_by`'s "required for when-ready"; `correction_case` `reach`'s list of values, which the flagged correction-review wake names.
- Repeats that a second pass found: `emit_card`'s `settles` (CARD REPLIES says what happens to the choices) and `ask_id` (`spawn_crewmate`'s says it); `update_task`'s `captain_part` (the next-move wake says whose card asks); `correction_case`'s `expectedRevision` and `reply` (the flagged correction-review wake says both); and the fields of `link_tasks`, `steer_crewmate` and `settle_task` whose names or tool descriptions already say what they take.
- Repeats that a third pass found: `emit_card`'s `puts_off` (its `actions` lists an action's until kinds and says the same card comes back) and the rest of `settles` (CARD REPLIES says when it applies); the fields of `interrupt_crewmate`, `crew_status`, `open_work`, `supervision_log`, `flag_missed_escalation` and `personalize` that their tool's description already explains; and `create_task`'s `parent`, which `spawn_crewmate`'s says.
- TypeBox's `~optional` mark, which three schemas served as a JSON key because a plain object was spread into `Type.Optional` (`create_task`'s `constraints` and `placement_requirements`, `update_task`'s `tags`); the schemas validate as before.

What moves into a guide:

- When a clock is the wrong rule, what hears sooner, what a rule's runs do, and the event screen's and a runbook's rules leave `schedule_prompt` for a new `schedules` guide, read before any `schedule_prompt`. The tool keeps the four kinds, their syntax, "Put all context in prompt." and "Draft if details open."
- What a direction's copies and place ask leaves the core's standing rules for a new `directions` guide, read before `app_change` direction or when one repeats another. The core keeps the Retire/Keep offer and that a direction's trigger or rule starts no work.
- `create_task`'s "When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." joins the delivery guide's hold paragraph, with "a task's close" for "its close".
- `into`'s "it wins over the project's working branch" joins the delivery guide's `into` paragraph.
- The first mate's `required_actions` sentence "Check available access and tools first, and whether the criterion already holds: declare no step already done." opens the required-actions guide; a crewmate's `required_actions` still serves it in place, from the same constant (`STEP_CHECK_FIRST`).

Each rule taken out of a tool text is still said in one home, which this trim's ledger file, `tests/firstmate-ledger/guide-pointers-and-field-repeats.ts`, names: the core's GUIDES line, CARD REPLIES, the delivery, required-actions, schedules and directions guides, the flagged correction-review and next-move wakes, `spawn_crewmate`'s `direction`, `start_after`, `blocked_by`, `ask_id` and shape, `create_task`'s `start_policy` and `blocked_by`, `emit_card`'s `actions` and `puts_off`, `spawn_crewmate`'s `parent`, and the descriptions of `crew_status`, `open_work`, `flag_missed_escalation` and `personalize`.
No rule's home is a refusal, and no protected sentence moves.
It stops at 112 tokens of room rather than the 90% target (19,638 tokens): the captain left how far to trim to the trimmer's judgment, and the remaining text is either a protected sentence, pinned by a test, shared with the crewmate, or a rule a turn needs where it is.

Served sentences removed or altered (`node scripts/served-sentences.ts`): first mate 73.

1. prompt
   - Before: Same-worded directions kept for several projects: offer once on a card to keep them as one everywhere direction, retiring the copies.
   - Mark: moved, word for word; the directions guide says it, and the GUIDES line says "directions - before app_change direction, or when one repeats another".
2. prompt
   - Before: A crewmate puts project practices in AGENTS.md/CLAUDE.md; fleet rules stay directions.
   - Mark: moved, word for word; the directions guide says it.
3. prompt (the GUIDES line)
   - Mark: kept whole; it gains "schedules - before schedule_prompt; directions - before app_change direction, or when one repeats another;".
4. tool emit_card · required_actions
   - Before: Optional terminal and site fields, a step's wait and its own card: the required-actions guide.
   - Mark: dropped as a repeat; the core's GUIDES line says "required-actions - before declaring a card's required_actions", and the guide opens with what it holds ("A required action also takes optional terminal ...").
5. tool emit_card · required_actions
   - Before: Check available access and tools first, and whether the criterion already holds: declare no step already done.
   - Mark: moved, word for word; the required-actions guide now opens with it.
6. tool emit_card · settles
   - Before: With reply alone and answers_message on your own decision whose choices the captain's words settled: what they decided, in a few words.
   - After: With reply alone and answers_message on your own decision, as CARD REPLIES says.
   - Mark: dropped as a repeat; CARD REPLIES in the prompt says "When the captain's words decide what your own decision asks, however put, answer naming answers_message with settles: what they decided, in a few words;".
7. tool emit_card · settles
   - Before: Its choices go, and their message is its answer.
   - Mark: dropped as a repeat; CARD REPLIES in the prompt says "answer naming answers_message with settles: what they decided, in a few words; its choices go and their message is its answer".
8. tool emit_card · puts_off
   - Before: With reply alone and answers_message on your own card when the captain's words ask to see it later: the moment, as an action's until (kind date with at, an ISO time with its offset; close with task; event with integration, event and filter; or word).
   - After: With reply alone and answers_message on your own card when the captain's words ask to see it later: the moment, as an action's until; a date's at carries its offset.
   - Mark: dropped the four kinds as a repeat; the same tool's `actions` says "kind close with task (a task key; back when that task closes, merged or not), date with at (an ISO time), event with integration, event and filter (any event an automation rule can wait for) or word (back when the captain asks)". The offset, which only this field said, stays. A crewmate's `puts_off` already points at an action's until the same way.
9. tool emit_card · puts_off
   - Before: It leaves Waiting on you and the same card comes back then.
   - Mark: dropped as a repeat; `actions` says "A rule raises the same card then; set no reminder.", and the about line under a card where the host takes the mark says "the same card comes back then, so never promise to raise it yourself".
10. tool emit_card · ask_id
   - Before: Every open_asks id this card or line answers, such as a question and its correction.
   - After: As spawn_crewmate's ask_id.
   - Mark: dropped as a repeat; `spawn_crewmate`'s `ask_id` says "Every open_asks id this work answers, such as a question and its correction". The command help still answers with the whole sentence.
11. tool spawn_crewmate · shape (rigor_ask and delivery_ask)
   - Before: Or when a standing direction says so, cited in direction.
   - Mark: dropped as a repeat; `spawn_crewmate`'s `direction` still says "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words".
12. tool spawn_crewmate · shape (override_model_id)
   - Before: override_model_id: The user-named model, as the task-settings guide says.
   - After: override_model_id: The user-named model.
   - Mark: dropped "as the task-settings guide says"; the GUIDES line says "task-settings - before setting work's model".
13. tool spawn_crewmate · shape (review_of)
   - Before: review_of: Task whose committed work an independent reviewer checks read-only; its fields: the delivery guide.
   - After: review_of: Task whose committed work an independent reviewer checks read-only.
   - Mark: dropped "its fields: the delivery guide"; the GUIDES line says "delivery - a hold, a review".
14. tool spawn_crewmate · into
   - Before: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work; it wins over the project's working branch.
   - After: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work.
   - Mark: moved "it wins over the project's working branch"; the delivery guide says "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch".
15. tool spawn_crewmate · into
   - Before: Its rules: the delivery guide.
   - Mark: dropped as a repeat; the GUIDES line says "delivery - ... or a branch the captain names for work".
16. tool spawn_crewmate · start_after
   - Before: Queue this work instead of starting it now, until one of these; omit the group to start now.
   - After: Queue this work instead of starting it now, until one of these.
   - Mark: kept; work given no wait to queue on is not queued, which the kept words already say.
17. tool spawn_crewmate · start_after (after_task)
   - Before: after_task: the named task finishes; the same as one blocked_by entry
   - After: after_task: the named task finishes
   - Mark: dropped "the same as one blocked_by entry" as a repeat; `spawn_crewmate`'s `blocked_by` says "Task ids or keys that must close before this work starts; queues it instead of starting now".
18. tool steer_crewmate · task_id
   - Before: Task id or key from context or spawn
   - Mark: dropped; the field's name says it, and the open work in the context block shows both.
19. tool steer_crewmate · message
   - Before: What the crewmate should know or do next
   - Mark: dropped as a repeat; the tool says "Send guidance, feedback or a follow-up to a crewmate's running or idle task."
20. tool interrupt_crewmate · task_id
   - Before: Task id or key
   - Mark: dropped, as mark 18.
21. tool settle_task
   - Before: carried_on (carried_by)
   - After: carried_on (carried_by: the task doing its work)
   - Mark: kept, and it gains what `carried_by` names, which that field no longer says (mark 23).
22. tool settle_task · task_id
   - Before: Task id
   - Mark: dropped; the field's name says it.
23. tool settle_task · carried_by
   - Before: For carried_on: task (key or id) carrying its work
   - Mark: moved to the tool's description: "carried_on (carried_by: the task doing its work)".
24. tool settle_task · delivered_in
   - Before: For merged: pull request number or commit id
   - Mark: dropped as a repeat; the tool says "merged (delivered_in: any pull request in its project, or a commit on main)".
25. tool move_task
   - Before: Moves started work to another work computer or this computer at a safe pause; what it waits for and keeps: the task-settings guide.
   - After: Moves started work to another work computer or this computer at a safe pause.
   - Mark: dropped "what it waits for and keeps: the task-settings guide"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository", and the guide still holds "move_task's safe pause".
26. tool crew_status · task_id
   - Before: One task id for its full state; omit for the crew's lines
   - Mark: dropped as a repeat; the tool says "with task_id one task's full state; without it a line per crewmate running, flagged or waiting, the rest counted."
27. tool create_task
   - Before: when-ready can start now; declare blocked_by.
   - Mark: dropped as a repeat; `start_policy` says "when-ready starts when blocks/holds clear." and `blocked_by` says "Required for when-ready; [] declares none."
28. tool create_task
   - Before: Basis checked at start.
   - Mark: dropped as a repeat; `basis` reads "As spawn_crewmate's shape.basis.", whose rule says "Name it only when that task carries it; the host ignores an unverified basis."
29. tool create_task
   - Before: When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing.
   - Mark: moved; the delivery guide's hold paragraph says "When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." Its subject is now "a task's close", since it no longer sits on the tool that files the task.
30. tool create_task · parent
   - Before: Parent task (id or key)
   - Mark: dropped as a repeat; `spawn_crewmate`'s `parent` says "Parent task id or key; this work inherits its project".
31. tool create_task · side_effect
   - Before: Its waits: the outside-actions guide.
   - Mark: dropped as a repeat; the GUIDES line says "outside-actions - an outside action waiting on work finishing".
32. tool create_task · moment
   - Before: Their rules: the outside-actions guide.
   - Mark: dropped as a repeat; the GUIDES line says "outside-actions - ... a tag wait".
33. tool update_task · captain_part
   - Before: On standing work you were woken about: what only the captain gives, recorded after a decision card naming it in task_id asks them: your own, or its crewmate's you revised or steered.
   - After: On standing work you were woken about: what only the captain gives, recorded once a decision card asks them, as its wake says.
   - Mark: dropped whose card asks and that it names the task; the next-move wake, the only one that asks for this field, says "put that question to them on your own card naming it in task_id, or on its crewmate's card when one about it is up (revise that card with emit_card and its id, or steer the crewmate to ask it there), and record which with update_task captain_part."
34. tool update_task · blocked_by
   - Before: As create_task's blocked_by, required for when-ready.
   - After: As create_task's blocked_by.
   - Mark: dropped "required for when-ready" as a repeat; create_task's `blocked_by`, which this one points to, says "Required for when-ready".
35. tool update_task · repository
   - Before: Alone: same-project move (task-settings guide).
   - After: Alone: same-project move.
   - Mark: dropped "(task-settings guide)"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository".
36. tool update_task · crew_speed
   - Before: Its rules: the task-settings guide.
   - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's model, crew speed".
37. tool update_task · override_model_id
   - Before: As spawn_crewmate.shape.override_model_id; switching and clearing: task-settings guide.
   - After: As spawn_crewmate.shape.override_model_id.
   - Mark: dropped "switching and clearing: task-settings guide"; the GUIDES line says "task-settings - before setting work's model ... or moving it to another model".
38. tool update_task · decision_cards
   - Before: The captain's Decision cards for this task alone; what each does: the task-settings guide.
   - After: The captain's Decision cards for this task alone.
   - Mark: dropped "what each does: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... Decision cards".
39. tool update_task · runs_on
   - Before: Automatic's order: task-settings guide.
   - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's ... runs_on".
40. tool update_task · start_plan
   - Before: On an approved plan's key, as the start-plan guide says.
   - Mark: dropped as a repeat; the GUIDES line says "start-plan - before update_task start_plan", and the guide says "update_task start_plan, on an approved plan's key, files every part and step its card declared".
41. tool update_task · cost_limit
   - Before: Captain's words only; its form: the task-settings guide.
   - After: Captain's words only.
   - Mark: dropped "its form: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... cost limit".
42. tool update_task · hold
   - Before: Fields, wake rules and when a wait is a link instead: the delivery guide.
   - Mark: dropped as a repeat; the GUIDES line says "delivery - a hold".
43. tool link_tasks · from
   - Before: Edge's starting task (id or key)
   - Mark: dropped as a repeat; the tool says "Record a typed edge between tasks (ids or keys)" and what `from` and `to` are for each type.
44. tool link_tasks · to
   - Before: Edge's target task (id or key)
   - Mark: dropped as a repeat, as mark 43.
45. tool schedule_prompt
   - Before: Every clock run is a turn of yours even when nothing changed, so keep clocks for jobs that need judgment each run.
   - Mark: moved, word for word; the schedules guide says it, and the GUIDES line says "schedules - before schedule_prompt".
46. tool schedule_prompt
   - Before: To hear sooner: on_event for an event an integration announces; on_event <integration>/answer_changed to watch a read, which the app makes every minute, waking you only when its answer changes; for what only a program on this computer sees, a crewmate's kept job running infinitary-axi note, heard on inbox/event_arrived.
   - Mark: moved, word for word; the schedules guide says it. The refusal of an interval under 15 minutes still says it too, from the same constant (`SCHEDULE_SOONER`).
47. tool schedule_prompt
   - Before: A started task's wait on a time is update_task hold, not a schedule.
   - Mark: moved, word for word; the schedules guide says it.
48. tool schedule_prompt
   - Before: Runs while the app does; missed runs fold.
   - Mark: moved, word for word; the schedules guide says it.
49. tool schedule_prompt
   - Before: Closing words are its found line.
   - Mark: moved, word for word; the schedules guide says it.
50. tool schedule_prompt · event_waits_for
   - Before: With the event screen on, an event plainly not that skips your turn and is listed in the rule's history.
   - Mark: moved; the schedules guide says "event_waits_for: with the event screen on, an event plainly not that skips your turn and is listed in the rule's history."
51. tool schedule_prompt · event_waits_for
   - Before: Omit to act on all.
   - Mark: moved, word for word; the schedules guide says it, after the event screen's sentence.
52. tool schedule_prompt · runbook
   - Before: Id of the on runbook whose guide asked for this rule; the rule goes when that runbook is turned off.
   - After: Id of the on runbook whose guide asked for this rule.
   - Mark: moved the second half; the schedules guide says "runbook: the rule goes when that runbook is turned off."
53. tool open_work
   - Before: ask reads one whole message, its work and pictures; card reads an open or closed card's body and thread;
   - After: ask (an ask_id) reads one whole message, its work and pictures; card (a card_id) reads an open or closed card's body and thread;
   - Mark: kept, and it gains the id each field takes, which the fields no longer say (marks 54 and 55).
54. tool open_work · ask
   - Before: One message by its ask_id
   - Mark: moved to the tool's description: "ask (an ask_id) reads one whole message".
55. tool open_work · card
   - Before: One card by its card_id
   - Mark: moved to the tool's description: "card (a card_id) reads an open or closed card's body and thread".
56. tool supervision_log · recent
   - Before: How many most-recent outcomes to read (default 20)
   - After: Default 20
   - Mark: dropped "How many most-recent outcomes to read"; the field's name and the tool's "newest first" say it.
57. tool flag_missed_escalation · task_id
   - Before: The task whose routine outcome was the miss
   - Mark: dropped as a repeat; the tool says "Record a routine fleet event that should have reached the user."
58. tool correction_case · reach
   - Before: On offer, where the instruction applies, named on the card's question and its default Keep: a project's id, "everywhere" or "captain" (First mate only).
   - After: On offer, where the instruction applies, named on the card's question and its default Keep.
   - Mark: moved the list of values; the flagged correction-review wake, the only turn that offers one, says "is for that project (inspect's sourceProject); a rule about how any work is done is everywhere; a rule about how you run the work, such as routing, merges and starts, is captain (First mate only)."
59. tool correction_case · expectedRevision
   - Before: On offer, that kept direction's current revision.
   - Mark: dropped as a repeat; the flagged correction-review wake says "offer its whole new wording with that directionId and expectedRevision", and inspect answers each kept direction with its `revision`.
60. tool correction_case · reply
   - Before: On offer, answer a wording reply on the same ordinary card.
   - Mark: dropped as a repeat; the same wake says when the captain replies on the offer card, "offer again with its directionId, expectedRevision, reply and answersMessage".
61. tool personalize · evidence
   - Before: The captain's words that asked for this
   - Mark: dropped as a repeat; the tool says "Remove a surface, only on the captain's own turn, with evidence of their words." `install_plugin`'s `evidence` keeps the sentence.
62. tool personalize · surface
   - Before: A surface id from your-surfaces
   - Mark: dropped as a repeat; the tool says "Name a surface by id from your-surfaces."
63. call template steer_crewmate
   - Mark: a placeholder is the field's description, or its name once served bare, so its marks are 18 and 19.
64. call template interrupt_crewmate
   - Mark: as 63; its mark is 20.
65. call template crew_status
   - Mark: as 63; its mark is 26.
66. call template flag_missed_escalation
   - Mark: as 63; its mark is 57.
67. call template create_task
   - Mark: the template line serves the tool's description, so its marks are 27, 28 and 29.
68. call template link_tasks
   - Mark: as 63; its marks are 43 and 44.
69. call template move_task
   - Mark: the template line serves the tool's description, so its mark is 25.
70. call template settle_task
   - Mark: as 63, and the line serves the tool's description; its marks are 21 and 22.
71. call template open_work
   - Mark: the template line serves the tool's description, so its mark is 53.
72. call template personalize
   - Mark: as 63; its mark is 61.
73. call template schedule_prompt
   - Mark: the template line serves the tool's description, so its marks are 45 to 49.

The three schemas that served `"~optional": true` list no sentence: the key was never words, and each field stays optional.
