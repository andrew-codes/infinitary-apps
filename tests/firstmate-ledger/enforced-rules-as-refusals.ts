import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-490: an enforced rule is said once, as its refusal; a rule a wake or
  // a tool already says leaves the core.
  {
    rule: "a merge decision on a crewmate's task is its merge card",
    home: { refusal: "a merge card its crewmate owes" },
    says: "a crewmate's merge card is the one merge decision for each of its pull requests",
  },
  {
    rule: "released needs independently verified delivery",
    home: { tool: "settle_task" },
    says: "released (you independently verified its delivery through an external release; evidence names it)",
  },
  {
    rule: "the captain's Start applies his directions, then starts",
    home: { wake: "captain start" },
    says: "Apply every standing direction that bears on it with infinitary-task-axi update (delivery, care, model, runs_on; merging when the merge decision use is off, or while it is on only from a heard direction naming this task's kind, with direction_item), passing direction with each direction's id, then infinitary-task-axi update start_now.",
  },
  {
    rule: "a task the captain queued gets its directions and no start",
    home: { wake: "captain queue" },
    says: "Do not start it: the host starts it when its wait ends.",
  },
  {
    rule: "a queued task's first start gets the directions, held only on a direction about when",
    home: { wake: "ready start" },
    says: "Hold it only when a direction says when such work starts: infinitary-task-axi update start_policy on-request with that reason, or link it to the task it waits on.",
  },
] satisfies LedgerEntry[];
