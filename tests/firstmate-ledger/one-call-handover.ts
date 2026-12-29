import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of the core and three tools to make room for the one-call paragraph.
  {
    rule: "a spent or built-in direction is offered Retire or Keep",
    home: { guide: "directions" },
    says: "On new facts offer Retire/Keep with evidence for expired or fully built-in directions; Keep stands.",
  },
  {
    rule: "the directions guide is read when a direction expired or is built in",
    home: "core",
    says: "also one expired or built in;",
  },
  {
    rule: "a met direction starts no work of its own, and an unmet trigger is no task",
    home: "core",
    says: "Unmet or unknown triggers stay directions, not tasks; fulfilled ones apply only to authorized work.",
  },
  {
    rule: "a skill for every crewmate is a runbook a crewmate writes",
    home: { guide: "directions" },
    says: "A skill for every crewmate is your runbook: send a crewmate to the personal workspace with its runbooks skill; a one-project skill stays in that project; customize a built-in starting with app_change runbook-copy.",
  },
  {
    rule: "work left waiting for an agreed check reads the plans guide",
    home: "core",
    says: "or when a choice or report leaves work waiting for an agreed future check or action;",
  },
  {
    rule: "a reply under a crewmate's card is the crewmate's to answer",
    home: "core",
    says: "What the captain types under a crewmate's card reaches that crewmate directly, to answer itself; you are not woken.",
  },
  {
    rule: "a spawn with no repo_id lands in the default workspace",
    home: { tool: "spawn_crewmate", parameter: "repo_id" },
    says: "omit for the default workspace",
  },
  {
    rule: "cancelling a move asked on a card says why",
    home: { tool: "move_task", parameter: "why" },
    says: "With cancel of a move asked on a card: to the captain, what you cancel and why;",
  },
] satisfies LedgerEntry[];
