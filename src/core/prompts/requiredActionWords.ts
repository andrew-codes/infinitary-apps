/**
 * A required action's words that only declaring one needs. A crewmate is
 * served them in emit_card's `required_actions` description; the first mate
 * reads them in its required-actions guide before declaring one
 * (`firstmateGuides.ts`), so its fixed prompt keeps only the field names, the
 * merge sentence and the consent and story words (docs/orchestrator-contract.md,
 * "How a trim works"). One copy serves both, so the two seats never drift.
 */

export const STEP_TERMINAL_FIELD =
  "optional terminal {command: the exact text to run, newlines allowed; on: ids of the computers where it may open, this-mac for the first mate's own; folder?: absolute; version?: the full commit the folder must be at}, which the card shows whole with Copy, Run in Terminal and I ran it myself, which completes the step on the captain's word, as exit status 0 also does for completion terminal";

export const STEP_SITE_FIELD =
  "optional site (the host of the website a step is done on, such as example.com, so the captain can hand it to a task's browser)";

export const STEP_WAITS =
  "A step that waits on work, its card's merge or a prerequisite that ships, says when it can be done: at_merge true once that work merges; moment tag, with moment_tag? as a part's, once one of the project's tags holds it; or waits_for {integration, event, filter?, why} naming an outside event, such as a deploy run. Follow a standing direction that says which, else how the project ships.";

export const STEP_OWN_CARD =
  "Each step later shows on a card of its own with only its own fields and the declaring card's files, so its instructions carry every value, command and file name verbatim (a terminal command in terminal) and never point at this or another card.";

export const STEP_CHECK_FIRST =
  "Check available access and tools first, and whether the criterion already holds: declare no step already done.";
