import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim after the shared panel listing took the pointers other tools' origin and ask_id
  // parameters carried, and one sentence of spawn_crewmate's shape the core already says.
  {
    rule: "beside a wake, a tool names the message or that wake's source with origin",
    home: "core",
    says: "beside any wake, name the message, or that wake's source with origin.",
  },
  {
    rule: "origin takes an automation id, a card id or a reporting task key",
    home: { tool: "create_task", parameter: "origin" },
    says: "the one answered, by automation id, card id or reporting task key, in place of a message.",
  },
  {
    rule: "every tool's ask_id is an open_asks id, never a task's id or key",
    home: "core",
    says: "A tool's ask_id is the open_asks id it answers at any step, never a task's id or key",
  },
  {
    rule: "spawn_crewmate's shape carries only known facts",
    home: "core",
    says: "Pass only known facts in spawn_crewmate's shape.",
  },
] satisfies LedgerEntry[];
