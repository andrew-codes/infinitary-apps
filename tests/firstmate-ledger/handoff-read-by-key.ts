import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-416 piece H: the handoff no longer restates the core's read-by-key rule.
  {
    rule: "on approval, read the saved plan by key before filing",
    home: "core",
    says: "Read saved plans with tasks by key and create accepted work yourself",
  },
  // The same piece: update_task no longer restates the separate basis-then-start call.
  {
    rule: "a missing basis is set, and read back, before a separate start",
    home: { guide: "plans" },
    says: "call update_task basis first, read success, then call update_task start_now separately",
  },
] satisfies LedgerEntry[];
