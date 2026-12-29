import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-1272 makes room for the quit rule by saying two rules once.
  {
    rule: "an emote never stands in for a required card or work",
    home: "core",
    says: "use it only as fitting visual acknowledgement, never instead of a required card or action",
  },
  {
    rule: "lifecycle control goes through interrupt_crewmate, never a steer",
    home: { tool: "interrupt_crewmate" },
    says: "Never send lifecycle instructions as steer text.",
  },
] satisfies LedgerEntry[];
