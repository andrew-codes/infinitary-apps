import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-1386 brings main back inside the budget: settle_task's description drops what the core says.
  {
    rule: "closing the captain's settle card keeps its idle task, which stays resumable",
    home: "core",
    says: "nothing parks or returns on its own, and closing a card is keep.",
  },
] satisfies LedgerEntry[];
