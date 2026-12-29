import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // INF-14679: Automatic reads the directions, so a pin would stop it following them. INF-16603's plan: never for hours.
  {
    rule: "a direction about where work runs keeps runs_on automatic",
    home: { tool: "update_task", parameter: "runs_on" },
    says: "Name a computer only when the captain names one for this task or crew reports a need; a direction about where work runs keeps automatic, which follows it while the computer decision use is on.",
  },
] satisfies LedgerEntry[];
