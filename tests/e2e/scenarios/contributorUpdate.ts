import type { ScriptedArgs } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { findCrewTaskId, sinceLastUser } from "../providerRequest";
import { CONTRIBUTOR_STORY_MARKER } from "./contributorStory";

/**
 * docs/outside-intake.md, "Carrying it to the merge", after the merge click: the host refuses
 * the approved version as a conflict, the first mate hands that to the crewmate, and the
 * crewmate pushes its update to the contributor's branch and declares it, with no second
 * review, story or card. A journey names it before the scenario that put the card up.
 */
export function contributorUpdate(
  repair: NonNullable<ScriptedArgs<"check_change">["conflictRepair"]>,
  pushed: () => void,
): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (!wantsStream) return undefined;
      const { user, results } = sinceLastUser(body);
      // The stand-in GitHub's own words for its refusal, which the first mate passes on.
      if (!user.includes("merge conflicts") || !user.includes(repair.fromHead)) return undefined;
      if (isFirstmate) {
        const taskId = findCrewTaskId(body, CONTRIBUTOR_STORY_MARKER);
        if (!taskId) return undefined;
        return results.length
          ? { text: "The crewmate brings the pull request up to date." }
          : {
              calls: [
                {
                  name: "steer_crewmate",
                  args: {
                    task_id: taskId,
                    message: `The approved ${repair.fromHead} has merge conflicts. Bring it up to date and declare the update.`,
                  },
                },
              ],
            };
      }
      if (results.length) return { text: "The update is declared and its checks passed." };
      pushed();
      return { calls: [{ name: "check_change", args: { conflictRepair: repair } }] };
    };
}
