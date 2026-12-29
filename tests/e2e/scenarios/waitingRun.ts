import { MOVE_KEPT_PLACES } from "../../../src/core/orchestrator/noticeWakes";
import type { Scenario } from "../mockProvider";
import { loadRunCall } from "./loadRun";

/**
 * INF-16603's plan, part 3: a crewmate whose heavy run waits in a full line
 * until the app moves its task. Its first step is held until the spec calls
 * `releaseHeldCrew`, so the task starts while its computer has room and joins
 * the line once that computer has none. Woken with the words that a run kept
 * its place, it runs the same command again, as those words tell it to.
 */
export const WAITING_RUN_MARKER = "build the site with my heavy run";

/** With this too, its turn goes on after the run joined the line, until the spec releases it again. */
export const WAITING_RUN_GOES_ON = "and keep writing the page meanwhile";

export const waitingRun: Scenario = () => {
  let step: "first" | "held" | "asked" | "going" = "first";
  return ({ isFirstmate, wantsStream, body, latestUserTail, hasToolResults }) => {
    if (isFirstmate || !wantsStream || !body.includes(WAITING_RUN_MARKER)) return undefined;
    if (step === "first") {
      step = "held";
      return { held: true };
    }
    if (step === "held") {
      step = "asked";
      return { calls: [loadRunCall()] };
    }
    if (step === "asked" && hasToolResults && body.includes(WAITING_RUN_GOES_ON)) {
      step = "going";
      return { held: true };
    }
    if (!hasToolResults && latestUserTail.includes(MOVE_KEPT_PLACES))
      return { calls: [loadRunCall()] };
    return hasToolResults ? { text: "The heavy build runs in the background." } : undefined;
  };
};
