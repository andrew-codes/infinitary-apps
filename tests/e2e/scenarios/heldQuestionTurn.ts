import type { Scenario } from "../mockProvider";

/** The words in a crewmate's brief that leave its turn open, waiting on its model. */
export const HELD_QUESTION_PROBE = "held question probe";

/** Outside request #922: a crewmate whose program macOS holds is still in its turn. */
export const heldQuestionTurn: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) =>
    !isFirstmate && wantsStream && body.includes(HELD_QUESTION_PROBE) ? { held: true } : undefined;
