import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The captain's step titles: each task field is said once, where it lives.
  {
    rule: "a task's title says what it does, not its place in a plan",
    home: { tool: "create_task", parameter: "title" },
    says: 'Sentence-case title saying what it does (max 64 chars), such as "Ship the bridge to alpha", not its place in a plan.',
  },
  {
    rule: "INF-1366: a goal names only the asked-for change; preservation is a constraint, not a current-behavior claim",
    home: { tool: "spawn_crewmate", parameter: "goal" },
    says: "One plain sentence: only the asked-for change. Preserve via constraints: “leave ... as it is”, not how it works now.",
  },
  {
    rule: "a planned task carries the user's words verbatim",
    home: { tool: "spawn_crewmate", parameter: "user_words" },
    says: "The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit",
  },
  {
    rule: "a created task waits on request until it is started",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "on-request (the default): no crewmate starts on it until update_task start_now",
  },
  {
    rule: "update_task edits, moves and drops a task",
    home: { tool: "update_task" },
    says: "Drop with drop true and reason",
  },
  {
    rule: "link_tasks records typed edges and refuses a cycle as text",
    home: { tool: "link_tasks" },
    says: "a cycle is refused as text",
  },
] satisfies LedgerEntry[];
