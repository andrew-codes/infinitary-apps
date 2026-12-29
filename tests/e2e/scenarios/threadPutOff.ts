import type { Scenario } from "../mockProvider";
import { answering, calledTool } from "../providerRequest";

/**
 * A card the captain's reply asks to see later is put off until then (#1318:
 * the captain replied under a crewmate's decision asking for it to come back
 * in a couple of hours, and the card stayed in Waiting on you; INF-13176's
 * plan, part put-off-by-reply).
 *
 * The first mate starts an answer task; its crewmate asks which export
 * format to use. The captain answers in the card's thread asking to see it
 * later. The scripted crewmate first tries the mark on an interim line,
 * which the host refuses, then puts the card off two hours ahead with its
 * real answer. Whether the words ask for later, and when, is a real model's
 * judgment; the scripted one only needs the captain's line as its needle.
 */
export const PUT_OFF_PROMPT_MARKER = "ask me which format, later is fine:";
export const PUT_OFF_CARD_TITLE = "Which export format should the report use?";
export const PUT_OFF_CHOICES = ["Use CSV", "Use JSON"] as const;
/** The captain's words, as #1318 put them. */
export const PUT_OFF_CAPTAIN_LINE = "can you bring this back in a couple of hours";
export const PUT_OFF_CREWMATE_LINE = "I put it off; it comes back in two hours.";
/** How far ahead the scripted crewmate puts the card off. */
export const PUT_OFF_AHEAD_MS = 2 * 60 * 60 * 1000;

export const threadPutOff: Scenario = () => {
  return ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!wantsStream) return undefined;
    if (isFirstmate) {
      if (hasToolResults || !latestUserTail.includes(PUT_OFF_PROMPT_MARKER)) return undefined;
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: "Pick the report's export format",
              goal: "Ask the captain which export format the report uses, and answer with it.",
              user_words: `${PUT_OFF_PROMPT_MARKER} the report's export format`,
              constraints: [{ kind: "read-only" }],
            },
          },
        ],
      };
    }
    if (!body.includes(PUT_OFF_PROMPT_MARKER)) return undefined;
    if (hasToolResults) return { text: "Waiting on the captain." };
    const cardId = body.match(/Card shown: [^(]*\((card-[\w-]+)\)/)?.[1] ?? "missing";
    if (latestUserTail.includes(PUT_OFF_CAPTAIN_LINE)) {
      const named = answering(latestUserTail);
      const at = new Date(Date.now() + PUT_OFF_AHEAD_MS).toISOString();
      return {
        calls: [
          {
            name: "reply",
            args: {
              card_id: cardId,
              text: "Checking.",
              interim: true,
              puts_off: { kind: "date", at },
              ...named,
            },
          },
          {
            name: "reply",
            args: {
              card_id: cardId,
              text: PUT_OFF_CREWMATE_LINE,
              puts_off: { kind: "date", at },
              ...named,
            },
          },
        ],
      };
    }
    if (calledTool(body, "emit_card")) return undefined;
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            title: PUT_OFF_CARD_TITLE,
            body: "<p>I recommend CSV: the finance sheet opens it as is.</p>",
            answering: true,
            asking: true,
            actions: [
              { id: "csv", label: PUT_OFF_CHOICES[0], default: true },
              { id: "json", label: PUT_OFF_CHOICES[1] },
            ],
          },
        },
        { name: "report", args: { text: "The card asks which export format to use." } },
      ],
    };
  };
};
