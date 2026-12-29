import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-2714, the captain's direction A: an answer is the first mate's own card.
  {
    rule: "an answer names its tasks in its words and related, never as its task",
    home: "core",
    says: "An answer names it only in words and related.",
  },
  {
    rule: "a note naming a task as its own is refused, apart from a review relay",
    home: { refusal: "a note naming a task" },
    says: "a note is your own card: drop task_id, name the tasks it is about in its words and pass their ids or keys in related",
  },
  {
    rule: "an overlapping card is revised in place, a distinct finding is a new card",
    home: { tool: "emit_card" },
    says: "Reuse an open card's id to revise it in place when new information augments or overlaps it; a distinct finding is a new card",
  },
  {
    rule: "an effect is the host's, an effect-free choice returns",
    home: { tool: "emit_card" },
    says: "An action's effect is what the host does on the click; with no effect the click returns to you as a message.",
  },
  {
    rule: "what cannot be grounded goes to a crewmate, never to imagination",
    home: "core",
    says: "is crewmate work. Spawn an investigation with the read-only constraint when no changes are needed",
  },
  {
    rule: "basis names the task whose report is the spec",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "basis: The task (id or key) whose report specifies this work, or whose reproduction it fixes. Name it only when that task carries it",
  },
  {
    rule: "premium only on the user's words or premium click",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: 'premium_ask: True only when the user asked for an on demand (premium) model or the best model in words, or clicked your "Try an on demand model" action. Never your own judgment.',
  },
  {
    rule: "a model override only when the user named a model",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "Only when named by the user; it wins when available; otherwise the task waits for a computer serving it. Omit for normal routing.",
  },
  {
    rule: "a model named for a task, filed or started, keeps that task (INF-849)",
    home: { guide: "task-settings" },
    says: "When the user names a model, pass override_model_id (start_now starts it): it keeps its key and links; never drop it to spawn a replacement.",
  },
  {
    rule: "work the captain did not ask for is declared internal, the captain's own ask never is; work an automation leads to is marked for it (INF-7712)",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "internal_step: True when the captain did not ask for this work: a sequence step, a helper another task needs, a crewmate's request, or work you start unasked. Its drop or finish puts no note up; a merge or release still does. A step's answer goes to the next step, and once that step has started you close it with settle_task done, why answered. Omit it when the captain asked for this result - by message or card choice: that stays theirs to close. Work you file answering an automation, or a report or notice of work one led to, with no words of theirs, is marked for you; pass false only for a run's one answer to them, such as a briefing.",
  },
  {
    rule: "the same internal-step rule on a planned step",
    home: "sequences",
    says: "An answer I ask for myself is never an internal step",
  },
  {
    rule: "an internal step is declared when it is created",
    home: "sequences",
    says: "Each step you add yourself is an internal step: say so when you create it (internal_step)",
  },
  {
    rule: "a parent's children do its work",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "Leave a parent on request: its children do its work",
  },
  {
    rule: "a parent completes with its last step",
    home: "sequences",
    says: "The parent completes when its last step merges",
  },
  {
    rule: "a delivery ask leaves the repository's default as it was",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "delivery_ask: Only when the user asked in words for this task to ship as a pull request or stay local. The repository default is unchanged.",
  },
  {
    rule: "an autonomy ask only on the user's words",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "autonomy_ask: Only when the user said in words whether this task merges its green work itself (true) or asks first (false).",
  },
  {
    // INF-3171: the captain's question under its plan card - "do we have first
    // mate instruction asking first mate to prefer passing original user words
    // for such requirements?" - answered with one standing rule; INF-3173's
    // follow-up makes the words preferred, refined only when they are unclear.
    rule: "a captain requirement prefers their own quoted words, reworded only when unclear",
    home: "core",
    says: "When a goal, constraint, message to a crewmate or standing direction carries a requirement of the captain's - a number, a limit or what it applies to - prefer their own words for it, in quotes; reword it only where their words would leave the requirement unclear, never as a habit.",
  },
  {
    rule: "what an escalation spawn carries over",
    home: { guide: "escalation" },
    says: "spawn_crewmate again with escalate_from naming that task, their words verbatim as user_words, and the original goal",
  },
  {
    rule: "who merges a reviewed task once it passes and is green",
    home: "core",
    says: "Green: the crewmate's merge card decides, never you; the app merges from it with autonomy on.",
  },
  {
    rule: "a note is a durable directive, never an intention or progress",
    home: { tool: "record_knowledge" },
    says: "A direction is an imperative directive, not an observation.",
  },
  {
    rule: "an existing note is revised, never duplicated",
    home: { tool: "record_knowledge" },
    says: "Revise an existing direction, never duplicate it. Skip trivia, raw dumps, task progress and TODOs.",
  },
  {
    rule: "an intention is a schedule or a queued task",
    home: { tool: "record_knowledge" },
    says: "Intentions belong in schedule_prompt or a queued task.",
  },
  {
    rule: "a removal names its surface by id",
    home: { tool: "personalize" },
    says: "Name a surface by id from your-surfaces",
  },
  {
    rule: "where an added panel may come from",
    home: { tool: "install_plugin" },
    says: "from npm (a package, optionally @version), a git address (optionally #tag, branch or commit), a folder on this computer, or listed (one people shared, by its listing id)",
  },
  {
    rule: "a filing left for the captain's Start carries one line on its Backlog row (#690's plan, part 2)",
    home: { tool: "update_task", parameter: "verdict" },
    says: "One line for a filing left for the captain's Start: why it waits for their Start and what waiting costs. The captain reads it on its Backlog row.",
  },
] satisfies LedgerEntry[];
