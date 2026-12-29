import { PLAN_CARD, planBody } from "../../helpers/planCard";
import type { Scenario } from "../mockProvider";
import { latestServedTurn } from "../providerRequest";

/** What the captain asks aloud, for which the first mate revises the plan in front. */
export const REVISE_PLAN_REQUEST = "Have the plan keep each marker's color too";

/**
 * The plan card revised under its id while a call shows it, keeping every
 * section's name: a handle the voice read before then still names a section
 * of that name, on a version that is no longer in front.
 */
export const revisedPlan: Scenario = () => (request) => {
  if (!request.isFirstmate || !request.wantsStream) return undefined;
  const asked = latestServedTurn(request.body)?.segments.some(
    (segment) => segment.kind === "user" && segment.body.includes(REVISE_PLAN_REQUEST),
  );
  if (!asked) return undefined;
  if (request.hasToolResults) return { text: "The plan keeps the color too." };
  return {
    calls: [
      {
        name: "emit_card",
        args: {
          id: PLAN_CARD.id,
          title: PLAN_CARD.title,
          body: planBody({ revised: true }),
          actions: [
            { id: "go", label: "Approve", default: true },
            { id: "drop", label: "Abandon" },
          ],
        },
      },
    ],
  };
};
