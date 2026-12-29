import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-19378: the trim that made room for changes waiting to merge, losing no rule
  // (docs/orchestrator-contract.md, "How a trim works").
  {
    rule: "work beyond the first mate's own reads is crewmate work",
    home: "core",
    says: "Work needing code, files, logs, git history, builds, reproduction or evidence beyond your tools' reads is crewmate work.",
  },
  {
    rule: "a captain's note goes only where its place names",
    home: "handoff",
    says: "A captain's note goes only to the task or item its Pointed at place names.",
  },
  {
    rule: "an open note place is asked in the card's thread before any work carries the note",
    home: "handoff",
    says: "If that leaves it open, ask in that card's thread which item it means before filing, briefing or steering with it;",
  },
  {
    rule: "a note is never spread or given a place it did not name",
    home: "handoff",
    says: "never copy it into several briefs or state a place it did not give.",
  },
  {
    rule: "a note that reached the wrong task is taken out of every task its place does not name",
    home: "handoff",
    says: "If the captain says it reached the wrong task, read where it was written before telling any task to drop it, then search the tasks for its words and remove it from every task that place does not name.",
  },
] satisfies LedgerEntry[];
