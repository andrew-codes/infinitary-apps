import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-799 piece 3: the program shapes took the guide's repeats of a tool,
  // the handoff or its own preamble.
  {
    rule: "a queued update adds prerequisites and removes none",
    home: { tool: "update_task", parameter: "blocked_by" },
    says: "Adds any not yet linked; never removes.",
  },
  {
    rule: "the queue starts approved pieces as their prerequisites clear",
    home: "handoff",
    says: "Acceptance queues approved plan pieces (when-ready); the host starts each as its prerequisites clear.",
  },
  {
    rule: "autonomy is read to report who merges",
    home: "handoff",
    says: "read the task’s current fact",
  },
  {
    rule: "a piece's basis is the approved answer whatever its kind",
    home: { guide: "plans" },
    says: "naming the answer's task as basis - the chosen plan or investigation",
  },
  {
    rule: "a step's crewmate gets the captain's words verbatim, outranking its line",
    home: { tool: "spawn_crewmate", parameter: "user_words" },
    says: "The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit",
  },
  {
    rule: "the project line reaches its crewmate word for word",
    home: "sequences",
    says: "A step's line from this document reaches its crewmate word for word",
  },
  {
    rule: "a project setup uses the settings the captain submits",
    home: "handoff",
    says: "Actual submissions override proposal defaults",
  },
  {
    rule: "the first mate chooses no tier or model for a lookup",
    home: "core",
    says: "You choose no model and no reasoning class; you report facts and the host routes.",
  },
  {
    rule: "a panel is removed only on the captain's own ask",
    home: { tool: "personalize" },
    says: "Remove a surface, only on the captain's own turn",
  },
  {
    rule: "a skipped plan is declared on the direct build",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "skipped_plan_because: For a direct build without a chosen basis",
  },
] satisfies LedgerEntry[];
