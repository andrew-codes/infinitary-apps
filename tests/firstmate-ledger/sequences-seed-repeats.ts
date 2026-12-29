import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // FI3-566 removes repeats from the captain-approved sequences seed.
  {
    rule: "a continuation waits on its origin before it starts when ready",
    home: { guide: "follow-ups" },
    says: "first link_tasks blocks from origin to filing, then set update_task start_policy when-ready",
  },
  {
    rule: "a merge with no task gets one plain-reply ask",
    home: "core",
    says: "Only a merge with no task may be asked for once, with a plain-reply button.",
  },
  {
    rule: "the core keeps parent creation explicit",
    home: "core",
    says: "the parent is create_task",
  },
] satisfies LedgerEntry[];
