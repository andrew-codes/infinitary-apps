import { Type } from "typebox";
import type { OpenWorkAnswer, OpenWorkInput } from "../orchestrator/openWork";
import { boundTool } from "../session/tools";

/**
 * `open_work` (INF-1712): the first mate reads what is still open - the
 * captain's messages that have not ended and every open card - from the
 * app, rather than from a conversation a fold may have summarized. The
 * host renders it (`orchestrator/openWork.ts`); the read changes nothing.
 */
export function createOpenWorkTool(read: (input: OpenWorkInput) => Promise<OpenWorkAnswer>) {
  const given = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;
  return boundTool({
    name: "open_work",
    label: "Open work",
    description:
      "Read open work: unended captain messages, one per row (words, state, work); open cards (revision, choices, who owes an answer). index lists the same rows short. ask (an ask_id) reads one whole message, its work and pictures; card (a card_id) reads an open or closed card's body and thread; search finds open and closed cards by words. Reading grants no permission, reopens nothing.",
    parameters: Type.Object({
      ask: Type.Optional(Type.String()),
      card: Type.Optional(Type.String()),
      // A card read whose words leave markup out names it, so it needs no description.
      markup: Type.Optional(Type.Boolean()),
      index: Type.Optional(Type.Boolean()),
      search: Type.Optional(
        Type.String({
          // i18n-exempt: served to the first mate model, not shown to a person
          description:
            "Words from the captain's ask; lists cards whose title or task's title holds every word, newest first",
        }),
      ),
      next: Type.Optional(Type.String({ description: "The next part an earlier read named" })),
    }),
    run: async (params) => {
      const ask = given(params.ask);
      const card = given(params.card);
      const next = given(params.next);
      const search = given(params.search);
      const answer = await read({
        ...(ask ? { ask } : {}),
        ...(card ? { card } : {}),
        ...(params.markup === true ? { markup: true } : {}),
        ...(params.index === true ? { index: true } : {}),
        ...(search ? { search } : {}),
        ...(next ? { next } : {}),
      });
      return answer.images ? { text: answer.text, images: answer.images } : { text: answer.text };
    },
  });
}
