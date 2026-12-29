import { Type } from "typebox";
import {
  type CorrectionCaseRequest,
  correctionCaseRequestSchema,
} from "../decisions/correctionCases";
import { boundTool, stringEnum } from "../session/tools";

/** Reach for an already flagged case, not a duty to inspect other replies. */
export function createCorrectionTool(handle: (request: CorrectionCaseRequest) => Promise<unknown>) {
  return boundTool({
    name: "correction_case",
    label: "Handle a flagged correction",
    // i18n-exempt: served to the first mate, stays English
    description:
      "Only for the correction-review wake's case, whose words say which op comes when. recover confirms only a matching saved revision; guide with no task ids finishes without interrupting anyone. Never writes directions or authorizes work.",
    parameters: Type.Object({
      op: stringEnum(["inspect", "offer", "ignore", "recover", "guide"]),
      inputId: Type.Integer(),
      // The flagged correction-review wake names each reach's value and when it fits.
      reach: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.String({
          description:
            "On offer, where the instruction applies. A replacement keeps its kept direction's reach unless this names another.",
        }),
      ),
      // The flagged correction-review wake says what secondReach, directionId, untilTask,
      // fileTask, expectedRevision and reply carry on an offer, so they are served bare.
      secondReach: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      directionId: Type.Optional(Type.String()),
      untilTask: Type.Optional(Type.String()),
      fileTask: Type.Optional(Type.String()),
      expectedRevision: Type.Optional(Type.Integer()),
      affectedTaskIds: Type.Optional(Type.Array(Type.String())),
      reply: Type.Optional(Type.String()),
      answersMessage: Type.Optional(
        Type.Integer({
          description:
            "The actual latestWrittenSource.messageId from inspect that your reply answers.",
        }),
      ),
      explicitSourceId: Type.Optional(
        Type.String({
          description:
            "On recover, latestWrittenSource.sourceId from inspect, when the captain's words explicitly keep the offered instruction.",
        }),
      ),
    }),
    run: async (value) => ({
      text: JSON.stringify(await handle(correctionCaseRequestSchema.parse(value))),
    }),
  });
}
