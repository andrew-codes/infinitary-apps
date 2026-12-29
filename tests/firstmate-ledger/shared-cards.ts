import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-2225 fits shared cards beside main's card origin words: each rule below
  // was said twice, and keeps the one home named here.
  {
    rule: "only a card's own author closes it",
    home: { tool: "close_card" },
    says: "Withdraw a card of YOUR OWN",
  },
  {
    rule: "an open card's id revises it in place",
    home: { tool: "emit_card" },
    says: "Reuse an open card's id to revise it in place",
  },
  {
    rule: "a card body is a raw HTML fragment",
    home: { tool: "emit_card" },
    says: "body is a raw HTML fragment",
  },
  {
    rule: "a card names a task as its own only when its buttons act on it",
    home: { tool: "emit_card" },
    says: "Pass task_id only when the buttons act on that task",
  },
  {
    rule: "a filing answering one of several read wakes names it",
    home: { tool: "create_task", parameter: "origin" },
    says: "the one answered, by automation id, card id or reporting task key",
  },
  {
    rule: "what each priority number means",
    home: { tool: "create_task", parameter: "priority" },
    says: "0 urgent, 1 high, 2 normal (default), 3 low",
  },
  {
    rule: "a drop names its reason",
    home: { tool: "update_task" },
    says: "Drop with drop true and reason",
  },
  {
    rule: "a duplicate's flag names both cards",
    home: { tool: "flag_duplicate" },
    says: "pass the duplicate's card id and the id of the earlier card it repeats",
  },
] satisfies LedgerEntry[];
