import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of the core at 19,616 (FI3-1805), where a tool or the core's
  // own rules already say it.
  {
    rule: "an escalation spawn replaces the rejected attempt a tier up",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "The host stops that attempt, keeps its branch and report, and runs this one a tier up.",
  },
  {
    rule: "a crewmate's card is a thread with that crewmate",
    home: "core",
    says: "What the captain types under a crewmate's card reaches that crewmate directly",
  },
  {
    rule: "the fleet is the Firstmate's to operate",
    home: "core",
    says: "operate - fleet and self management: repositories, schedules, notes, and the captain's own surfaces. Do it now with your tools",
  },
] satisfies LedgerEntry[];
