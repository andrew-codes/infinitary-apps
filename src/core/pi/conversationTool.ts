import { CONVERSATION_PAGE_DEFAULT, CONVERSATION_PAGE_MAX } from "@shared/conversation";
import {
  type ConversationWindowRound,
  type ReviewWindow,
  reviewWindowOf,
  reviewWindowWords,
} from "@shared/reviewWindow";
import { Type } from "typebox";
import { callWithSignal, crewmateTool } from "../session/tools";
import { fitsWindowPage, packWindowPage } from "./windowPages";

export const CONVERSATION_TOOL_NAME = "conversation";

/**
 * Where a page ended, with its window, so `next` alone continues it. The
 * rounds are append-only and the window's end is fixed by the first page,
 * so a later page reads the same rounds whenever it is read.
 */
type Cursor = ReviewWindow & { at: number; id: string };

function cursorOf(next: string): Cursor | undefined {
  try {
    const at = JSON.parse(Buffer.from(next, "base64url").toString()) as Partial<Cursor>;
    if (
      typeof at.since === "number" &&
      typeof at.until === "number" &&
      typeof at.at === "number" &&
      typeof at.id === "string"
    )
      return at as Cursor;
  } catch {}
  return undefined;
}

const nextOf = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");

/** A round whose words alone pass a page keeps their start and says how long they were. */
function roundThatFits(
  round: ConversationWindowRound,
  draw: (round: ConversationWindowRound) => string,
): ConversationWindowRound {
  if (fitsWindowPage(draw(round))) return round;
  const length = round.words.length;
  let keep = Math.floor(length / 2);
  // i18n-exempt: served to the crew in English
  const cut = (count: number) => ({
    ...round,
    words: `${round.words.slice(0, count)} [cut: ${length} characters in all]`,
  });
  while (keep > 0 && !fitsWindowPage(draw(cut(keep)))) keep = Math.floor(keep / 2);
  return cut(keep);
}

export function renderConversationWindow(
  window: ReviewWindow,
  rounds: readonly ConversationWindowRound[],
  next?: string,
): string {
  const { since, until } = reviewWindowWords(window);
  return [
    // i18n-exempt: served to the crew in English
    `Your messages, presses and card lines from ${since} to ${until}, newest first:`,
    JSON.stringify(rounds, null, 2),
    // i18n-exempt: served to the crew in English
    ...(next ? [`More: read with next "${next}" for the next page.`] : []),
  ].join("\n");
}

/**
 * The person's own conversation with the first mate in a review window
 * (docs/axi-commands.md, "Reading a review window"): their messages, their
 * presses of a card's buttons and the lines they typed under cards, read
 * from the home's record wherever the crewmate runs.
 */
export const CONVERSATION_TOOL = crewmateTool({
  name: CONVERSATION_TOOL_NAME,
  // i18n-exempt: served to the crew in English
  label: "Conversation",
  description:
    // i18n-exempt: served to the crew in English
    "Page the captain's own messages to the first mate, their card button presses and the lines they typed under cards, in a past window, newest first.",
  parameters: Type.Object({
    since: Type.Optional(
      // i18n-exempt: served to the crew in English
      Type.String({
        description: "The window's start: days ago (7) or a time. Required unless next.",
      }),
    ),
    until: Type.Optional(
      // i18n-exempt: served to the crew in English
      Type.String({ description: "The window's end, days ago or a time; now when absent." }),
    ),
    limit: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: CONVERSATION_PAGE_MAX,
        // i18n-exempt: served to the crew in English
        description: `Rounds per page: 1 to ${CONVERSATION_PAGE_MAX}, default ${CONVERSATION_PAGE_DEFAULT}`,
      }),
    ),
    // A page's More line names `next` with its value, so it needs no description.
    next: Type.Optional(Type.String()),
  }),
  bind: ({ onReadConversation }) =>
    onReadConversation &&
    (async (params, signal) => {
      let start: Cursor | ReviewWindow;
      if (params.next !== undefined) {
        const cursor = cursorOf(params.next);
        if (!cursor)
          // i18n-exempt: served to the crew in English
          return { text: "That next is not one this read gave. Read again from since." };
        start = cursor;
      } else {
        if (params.since === undefined)
          // i18n-exempt: served to the crew in English
          return { text: "conversation needs since, or next to continue a page." };
        const window = reviewWindowOf(
          { since: params.since, ...(params.until !== undefined ? { until: params.until } : {}) },
          Date.now(),
        );
        if ("refused" in window) return { text: window.refused };
        start = window;
      }
      const window = { since: start.since, until: start.until };
      const page = await callWithSignal(
        onReadConversation,
        [
          {
            ...window,
            ...("at" in start ? { before: { at: start.at, id: start.id } } : {}),
            limit: params.limit ?? CONVERSATION_PAGE_DEFAULT,
          },
        ],
        signal,
      );
      const draw = (count: number, rounds: readonly ConversationWindowRound[]) => {
        const last = rounds[count - 1];
        const more = count < page.rounds.length || page.more;
        return renderConversationWindow(
          window,
          rounds.slice(0, count),
          more && last ? nextOf({ ...window, at: Date.parse(last.at), id: last.id }) : undefined,
        );
      };
      const fitted = page.rounds.map((round) => roundThatFits(round, (alone) => draw(1, [alone])));
      return { text: (await packWindowPage(fitted.length, (count) => draw(count, fitted))).text };
    }),
});
