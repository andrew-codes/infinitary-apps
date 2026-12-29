import type { Scenario } from "../mockProvider";
import { calledTool } from "../providerRequest";

/** What a task asks for when its crewmate's turn runs until the journey ends it. */
export const HELD_CREW_PROMPT_MARKER = "work until told to finish";

/**
 * A crewmate at work: its first answer, a report, is kept back until the
 * journey lets it go (`releaseThreadAnswer`), so its turn runs that long,
 * and the turn ends after the report.
 */
export const heldCrewReport: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(HELD_CREW_PROMPT_MARKER)) return undefined;
    if (calledTool(body, "report")) return { text: "done" };
    return { threadHeld: [{ name: "report", args: { text: "The work is finished." } }] };
  };
