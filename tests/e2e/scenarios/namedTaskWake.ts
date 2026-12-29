import { namedTaskLead } from "../../../src/core/orchestrator/namedTaskWakes";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * INF-16227's hermetic replay, not a claim that a live model obeys: the
 * captain's words (`NAMED_WAKE_PROMPT`, then a task's key) have the first mate
 * start a crewmate whose card says that task waits for another to merge. When
 * the named task changes, the host's wake opens with `NAMED_WAKE_LEAD`, and the
 * crewmate reports the wake's line, so the journey reads what it was told.
 */
export const NAMED_WAKE_PROMPT = "exercise a named task wake";
export const NAMED_WAKE_TITLE = "Draft the contributor's design guidance";
export const NAMED_WAKE_CARD_ID = "design-guidance-reply";
export const NAMED_WAKE_CARD_TITLE = "Send the design guidance to the contributor?";
export const NAMED_WAKE_REPORT = "Asked the captain whether to send the guidance.";
export const NAMED_WAKE_HEARD = "Heard about a named task:";
const NAMED_WAKE_LEAD = namedTaskLead(NAMED_WAKE_CARD_TITLE);

function namedTaskWakeMove(
  body: string,
  firstmate: boolean,
): { calls: ScriptedCall[] } | { text: string } | undefined {
  const { user, results } = sinceLastUser(body);
  if (firstmate) {
    if (!user.includes("[user]") || !user.includes(NAMED_WAKE_PROMPT)) return undefined;
    const named = user.split(NAMED_WAKE_PROMPT)[1]?.match(/[A-Z0-9]+-\d+/)?.[0] ?? "missing";
    if (results.length === 0)
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: NAMED_WAKE_TITLE,
              goal: `Ask whether to send the design guidance; it says ${named} starts only after its basis merges.`,
              user_words: `${NAMED_WAKE_PROMPT} on ${named}`,
              shape: { rigor_ask: "quick" },
            },
          },
        ],
      };
    return { text: "Started the guidance." };
  }
  if (user.includes(NAMED_WAKE_LEAD)) {
    const wake = user.split("\n").findLast((line) => line.includes(NAMED_WAKE_LEAD));
    return results.length
      ? { text: "Reported." }
      : { calls: [{ name: "report", args: { text: `${NAMED_WAKE_HEARD} ${wake?.trim()}` } }] };
  }
  if (!user.includes(NAMED_WAKE_PROMPT)) return undefined;
  const named = user.split(NAMED_WAKE_PROMPT)[1]?.match(/[A-Z0-9]+-\d+/)?.[0] ?? "missing";
  if (results.length === 0)
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            id: NAMED_WAKE_CARD_ID,
            title: NAMED_WAKE_CARD_TITLE,
            body: `<p>The guidance tells the contributor that ${named} starts only after its basis merges.</p>`,
            asking: true,
            actions: [
              { id: "send", label: "Send it", default: true },
              { id: "hold", label: "Hold it" },
            ],
          },
        },
      ],
    };
  if (results.length === 1)
    return { calls: [{ name: "report", args: { text: NAMED_WAKE_REPORT } }] };
  return { text: "Reported." };
}

export const namedTaskWake: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) =>
    wantsStream ? namedTaskWakeMove(body, isFirstmate) : undefined;
