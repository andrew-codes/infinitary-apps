import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim after the spawn citations and review-window reads took out of tool text what the
  // core's GUIDES line, a guide, a wake or another parameter already says, and moved a create_task
  // sentence and a required action's first check into the guide whose moment they belong to.
  {
    rule: "a rigor or delivery ask may come from a standing direction cited in direction",
    home: { tool: "spawn_crewmate", parameter: "direction" },
    says: "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words",
  },
  {
    rule: "the start-plan guide is read before any start_plan",
    home: "core",
    says: "start-plan - before update_task start_plan;",
  },
  {
    rule: "spawn_crewmate's start_after queues the work, and without it the work starts now",
    home: { tool: "spawn_crewmate", parameter: "start_after" },
    says: "Queue this work instead of starting it now, until one of these.",
  },
  {
    rule: "a branch the captain names for one piece of work wins over the project's working branch",
    home: { guide: "delivery" },
    says: "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch",
  },
  {
    rule: "an offer's reach is a project's id, everywhere or captain (First mate only)",
    home: { wake: "flagged correction" },
    says: "is for that project (inspect's sourceProject); a rule about how any work is done is everywhere; a rule about how you run the work, such as routing, merges and starts, is captain (First mate only).",
  },
  {
    rule: "when-ready work starts once its blocks and holds clear",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "when-ready starts when blocks/holds clear.",
  },
  {
    rule: "when-ready work declares its blocked_by, on create_task and update_task alike",
    home: { tool: "create_task", parameter: "blocked_by" },
    says: "Required for when-ready; [] declares none.",
  },
  {
    rule: "a task whose close ends held work's wait is linked that turn and the hold lifted",
    home: { guide: "delivery" },
    says: "When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing.",
  },
  {
    rule: "before declaring a required action, check access, tools and whether its criterion already holds",
    home: { guide: "required-actions" },
    says: "Check available access and tools first, and whether the criterion already holds: declare no step already done.",
  },
  {
    rule: "the task-settings guide is read before setting crew speed, Decision cards, cost limit, runs_on or a model, or moving work",
    home: "core",
    says: "task-settings - before setting work's model, crew speed, Decision cards, cost limit or runs_on, or moving it to another model, computer or repository;",
  },
  {
    rule: "the delivery guide is read for a hold, a review or a branch the captain names",
    home: "core",
    says: "delivery - a hold, a review, a blocker, a missing required document, a circular-wait refusal or rigor beyond the rules above, a wait between tasks, or a branch the captain names for work;",
  },
  {
    rule: "the outside-actions guide is read for a side_effect task and its moment",
    home: "core",
    says: "outside-actions - an outside action waiting on work finishing (also when its waits closed with nothing merged), a tag wait, or whether merged work shipped",
  },
  {
    rule: "the required-actions guide is read before declaring a card's required_actions",
    home: "core",
    says: "required-actions - before declaring a card's required_actions;",
  },
  {
    rule: "start_after's after_task waits as a blocked_by entry does, for the named task to close",
    home: { tool: "spawn_crewmate", parameter: "blocked_by" },
    says: "Task ids or keys that must close before this work starts; queues it instead of starting now",
  },
  {
    rule: "the host checks a filed task's basis and ignores one it cannot verify",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "Name it only when that task carries it; the host ignores an unverified basis.",
  },
  // The trim after the composition guide joined the core moved when to use a clock out of
  // schedule_prompt and what a direction's copies and place ask out of the core, each into a
  // guide read when its moment comes, and dropped field words another text already says.
  {
    rule: "the schedules guide is read before any schedule_prompt",
    home: "core",
    says: "schedules - before schedule_prompt;",
  },
  {
    rule: "a clock is for a job that needs judgment each run",
    home: { guide: "schedules" },
    says: "Every clock run is a turn of yours even when nothing changed, so keep clocks for jobs that need judgment each run.",
  },
  {
    rule: "a rule that should hear sooner than a clock is an event, an answer_changed watch or a crewmate's kept job",
    home: { guide: "schedules" },
    says: "To hear sooner: on_event for an event an integration announces; on_event <integration>/answer_changed to watch a read, which the app makes every minute, waking you only when its answer changes; for what only a program on this computer sees, a crewmate's kept job running infinitary-axi note, heard on inbox/event_arrived.",
  },
  {
    rule: "a started task's wait on a time is a hold, never a schedule",
    home: { guide: "schedules" },
    says: "A started task's wait on a time is update_task hold, not a schedule.",
  },
  {
    rule: "a rule runs while the app does, folds missed runs, and its closing words are its found line",
    home: { guide: "schedules" },
    says: "Runs while the app does; missed runs fold. Closing words are its found line.",
  },
  {
    rule: "the event screen skips a turn for an event plainly not what event_waits_for names",
    home: { guide: "schedules" },
    says: "with the event screen on, an event plainly not that skips your turn and is listed in the rule's history. Omit to act on all.",
  },
  {
    rule: "a runbook's rule goes when that runbook is turned off",
    home: { guide: "schedules" },
    says: "runbook: the rule goes when that runbook is turned off.",
  },
  {
    rule: "the directions guide is read before a direction is written or merged with its copies",
    home: "core",
    says: "directions - before app_change direction, or when one repeats another;",
  },
  {
    rule: "copies of one direction across projects are offered once as one everywhere direction",
    home: { guide: "directions" },
    says: "Same-worded directions kept for several projects: offer once on a card to keep them as one everywhere direction, retiring the copies.",
  },
  {
    rule: "project practices go in the project's instructions through a crewmate, and fleet rules stay directions",
    home: { guide: "directions" },
    says: "A crewmate puts project practices in AGENTS.md/CLAUDE.md; fleet rules stay directions.",
  },
  {
    rule: "captain_part follows a card naming the task: the first mate's own, or its crewmate's it revised or steered",
    home: { wake: "next move" },
    says: "put that question to them on your own card naming it in task_id, or on its crewmate's card when one about it is up (revise that card with infinitary-card-axi emit and its id, or steer the crewmate to ask it there), and record which with infinitary-task-axi update captain_part.",
  },
  {
    rule: "a decision its captain's words settled loses its choices, and their message is its answer",
    home: "replies",
    says: "its choices go and their message is its answer",
  },
  {
    rule: "a card's or line's ask_id lists every open ask it answers",
    home: { tool: "spawn_crewmate", parameter: "ask_id" },
    says: "Every open_asks id this work answers, such as a question and its correction",
  },
  {
    rule: "rewording a kept direction carries its directionId and expectedRevision from inspect's keptDirections",
    home: { wake: "flagged correction" },
    says: "When the correction changes what a kept direction in inspect's keptDirections says, offer its whole new wording with that directionId and expectedRevision, on the same card, instead of a second rule beside it;",
  },
  {
    rule: "a wording reply under an offer is answered by offering again with reply and answersMessage",
    home: { wake: "flagged correction" },
    says: "offer again with its directionId, expectedRevision, reply and answersMessage.",
  },
  // The pass after put-offs joined the reply marks took out what emit_card's actions, CARD REPLIES
  // or a tool's own description already says about a field.
  {
    rule: "a put-off's moment takes an action's until kinds",
    home: { tool: "emit_card", parameter: "actions" },
    says: "kind close with task (a task key; back when that task closes, merged or not), date with at (an ISO time), event with integration, event and filter (any event an automation rule can wait for) or word (back when the captain asks).",
  },
  {
    rule: "a put-off's date carries its offset",
    home: { tool: "emit_card", parameter: "puts_off" },
    says: "the moment, as an action's until; a date's at carries its offset.",
  },
  {
    rule: "a put-off card comes back as the same card, with no reminder of the first mate's",
    home: { tool: "emit_card", parameter: "actions" },
    says: "A rule raises the same card then; set no reminder.",
  },
  {
    rule: "settles names what the captain's words decided on the first mate's own decision",
    home: "replies",
    says: "When the captain's words decide what your own decision asks, however put, answer naming answers_message with settles: what they decided, in a few words;",
  },
  {
    rule: "crew_status reads one task whole with task_id and the crew's lines without it",
    home: { tool: "crew_status" },
    says: "with task_id one task's full state; without it a line per crewmate running, flagged or waiting, the rest counted.",
  },
  {
    rule: "open_work's ask takes an ask_id and its card a card_id",
    home: { tool: "open_work" },
    says: "ask (an ask_id) reads one whole message, its work and pictures; card (a card_id) reads an open or closed card's body and thread;",
  },
  {
    rule: "personalize's evidence is the captain's words",
    home: { tool: "personalize" },
    says: "only on the captain's own turn, with evidence of their words.",
  },
  {
    rule: "personalize names a surface by its your-surfaces id",
    home: { tool: "personalize" },
    says: "Name a surface by id from your-surfaces.",
  },
  {
    rule: "flag_missed_escalation names the task whose routine event should have reached the user",
    home: { tool: "flag_missed_escalation" },
    says: "Record a routine fleet event that should have reached the user.",
  },
  {
    rule: "a parent is named by its task id or key",
    home: { tool: "spawn_crewmate", parameter: "parent" },
    says: "Parent task id or key; this work inherits its project",
  },
] satisfies LedgerEntry[];
