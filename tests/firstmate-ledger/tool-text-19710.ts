import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of a tool's text at 19,710 (FI3-1268), where the core or the
  // tool's own parameter already says it.
  {
    rule: "the tasks a card mentions link to it",
    home: { tool: "emit_card", parameter: "related" },
    says: "Tasks it mentions, by id or key; each one's record links to it",
  },
  {
    rule: "an escalation never follows a crewmate's own report or an operational wake",
    home: "core",
    says: "Never on an operational wake, and never from a crewmate's own account of itself",
  },
] satisfies LedgerEntry[];
