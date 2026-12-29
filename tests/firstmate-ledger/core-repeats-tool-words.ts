import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of the core, where a tool's own words already say it.
  {
    rule: "a spawn returns at once and its results arrive later",
    home: { tool: "spawn_crewmate" },
    says: "Returns the task id immediately; the crewmate's results arrive later as [fm-op] messages, so end your turn.",
  },
  {
    rule: "what a spawn's intent carries",
    home: { tool: "spawn_crewmate" },
    says: "Pass a goal, the user's verbatim words, typed constraints and an optional delivery note;",
  },
  {
    rule: "the waits that queue a spawn",
    home: { tool: "spawn_crewmate", parameter: "start_after" },
    says: "Queue this work instead of starting it now, until one of these",
  },
  {
    rule: "blockers queue a spawn",
    home: { tool: "spawn_crewmate", parameter: "blocked_by" },
    says: "must close before this work starts; queues it instead of starting now",
  },
  {
    rule: "a spawn under a larger task names its parent",
    home: { tool: "spawn_crewmate", parameter: "parent" },
    says: "Parent task id or key; this work inherits its project",
  },
  {
    rule: "a personal_ui spawn passes no repo_id and names the surface it changes",
    home: { tool: "spawn_crewmate" },
    says: "the host binds the personal workspace itself (no repo_id) and the crewmate builds in place, so name an existing surface's id in the goal for a change",
  },
  {
    rule: "lessons and the captain's panels use personal_ui",
    home: { tool: "spawn_crewmate" },
    says: "Lessons and the user's own panels on the rails use personal_ui true",
  },
] satisfies LedgerEntry[];
