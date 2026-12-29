import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim that restored the core's budget moved these field rules out of tool text into the
  // guides read at their moment (docs/orchestrator-contract.md, "How a trim works").
  {
    rule: "a wait on another task's end is a link_tasks blocks, never a hold beside it",
    home: { guide: "delivery" },
    says: "A wait on another task's end, or on the captain's go for it, is a link_tasks blocks from that task alone, never a hold beside it",
  },
  {
    rule: "a hold's wake and lift rules",
    home: { guide: "delivery" },
    says: "Any turn, on_event or on_update ends it sooner, telling the task what arrived. null lifts it",
  },
  {
    rule: "a side-effect task whose waits close with nothing merged is linked, dropped or started on the captain's word",
    home: { guide: "outside-actions" },
    says: "link the work that ships it, drop it, or start_now on the captain's word, which its goal may already record; ask only when it does not.",
  },
  {
    rule: "a side-effect task's tag moment waits for the project's tags",
    home: { guide: "outside-actions" },
    says: "tag keeps it unstarted until one of the project's tags, matching moment_tag when given, holds each merge its blocked_by shipped",
  },
  {
    rule: "an approved plan's start_plan changes name declared parts and steps",
    home: { guide: "start-plan" },
    says: "each {id of a declared part (the plan's plan_parts in a tasks key read) or step, drop?: true,",
  },
] satisfies LedgerEntry[];
