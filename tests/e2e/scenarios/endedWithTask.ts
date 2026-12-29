import type { Scenario } from "../mockProvider";
import { calledTool, findCrewTaskId } from "../providerRequest";

/**
 * A task that ends while its question is still up in front of the captain
 * (an outside report of a card that vanished with its task). The stand-in
 * crewmate asks one question; on the captain's next words the stand-in first
 * mate closes the work with its one closing sentence, through the real tool.
 */
export const ENDED_TASK_PROMPT = "ask me before the charts go public:";
export const ENDED_TASK_CARD_TITLE = "Make the charts repository public?";
export const ENDED_TASK_CHOICE = "Make it public";
export const ENDED_TASK_MOVED = "the charts moved to the new site last night";
export const ENDED_TASK_SENTENCE =
  "The charts moved to the new site, so this repository stays private.";
const TITLE = "Publish the harbour charts";

export const endedWithTask: Scenario = () => {
  let task = "missing";
  return ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!wantsStream) return undefined;
    if (isFirstmate) {
      if (hasToolResults) return undefined;
      if (latestUserTail.includes(ENDED_TASK_MOVED)) {
        task = findCrewTaskId(body, TITLE) ?? task;
        return {
          calls: [
            {
              name: "settle_task",
              args: {
                task_id: task,
                mode: "discard",
                confirm: true,
                closing_sentence: ENDED_TASK_SENTENCE,
              },
            },
          ],
        };
      }
      if (!latestUserTail.includes(ENDED_TASK_PROMPT)) return undefined;
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: TITLE,
              goal: "Make the harbour charts public once the captain says so.",
              user_words: ENDED_TASK_PROMPT,
              constraints: [{ kind: "read-only" }],
            },
          },
        ],
      };
    }
    if (!body.includes(ENDED_TASK_PROMPT)) return undefined;
    if (hasToolResults) return { text: "Waiting on the captain." };
    if (calledTool(body, "emit_card")) return undefined;
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            title: ENDED_TASK_CARD_TITLE,
            body: "<p>You asked me to publish the harbour charts. The repository is ready: twelve charts, and no private notes left in it.</p><p>Anyone could read and copy it once it is public.</p>",
            asking: true,
            actions: [
              { id: "public", label: ENDED_TASK_CHOICE, default: true },
              { id: "private", label: "Keep it private" },
            ],
          },
        },
        { name: "report", args: { text: "The card asks whether to make the charts public." } },
      ],
    };
  };
};
