import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of a tool's text, where the core already says it.
  {
    rule: "idle crew stays resumable until explicitly settled (WI-11, INF-1279)",
    home: "core",
    says: "An idle crewmate stays resumable until you settle it.",
  },
  {
    rule: "crew_status outranks memory",
    home: "core",
    says: "Current context and crew_status outrank transcripts for fleet state.",
  },
  {
    rule: "a red check is diagnosed before it is fixed",
    home: "core",
    says: "Read PR ci from its report or crew_status. Not green: failed-step/log diagnosis;",
  },
  {
    rule: "a located project is set up, then used",
    home: "core",
    says: "locate_project, then app_change project-setup, then proceed",
  },
  {
    rule: "theme and panel placement are app_change, a new panel is crewmate work",
    home: "core",
    says: "is one app_change call (theme or panel)",
  },
  {
    rule: "the Firstmate authors no card about an added panel",
    home: "core",
    says: "the host asks the captain on its card, so author none",
  },
  {
    rule: "removing an added panel is personalize",
    home: { tool: "personalize" },
    says: "takes an added panel away. Saved data stays if another panel shares it.",
  },
  {
    rule: "where a card's task id comes from",
    home: "core",
    says: "Find it first: the about line, the crew and open cards in the context block, crew_status, or the tasks query, which reads the backlog.",
  },
  {
    // Shared cards (INF-2214): the first mate writes on the crewmate's card itself.
    rule: "a carded task is written on, never answered beside",
    home: { refusal: "a second card beside a crewmate's" },
    says: "write on that card instead of a second one beside it. Read it with infinitary-task-axi tasks card, then infinitary-card-axi emit with id card-t1",
  },
  {
    rule: "every action closes the card, and a revision is asked by reply",
    home: { tool: "emit_card" },
    says: "every action closes the card, and changes come by reply, never a revise button",
  },
  {
    rule: "the host sizes a card from its body, and a hint only widens",
    home: { tool: "emit_card", parameter: "width" },
    says: "pass it only to require more room; it only widens",
  },
] satisfies LedgerEntry[];
