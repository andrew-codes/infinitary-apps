import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-1656 brings main back inside the budget: INF-1623 said its revision answer in two texts,
  // and each now keeps only the part its contract revision named it the home of.
  {
    rule: "every revision while answering carries its own answer as reply",
    home: "replies",
    says: "infinitary-card-axi emit with SAME id and answer as reply on every revision while answering",
  },
  {
    rule: "a revision's answer says what changed where",
    home: { tool: "emit_card", parameter: "reply" },
    says: "saying what changed where",
  },
] satisfies LedgerEntry[];
