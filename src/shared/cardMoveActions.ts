import { z } from "zod";
import type { ActionLine } from "./actionLine";
import { type CardPlaces, cardPlaceLabel, shownToCaptain } from "./cardPlace";

const cardIdSchema = z.strictObject({ cardId: z.string().trim().min(1).max(128) });

/**
 * What the first mate reads of the stack for a move, before and after it:
 * each open card the captain cannot see, by its place, so a card it moved
 * reads where it landed and the put-aside ones it may bring back are named.
 */
function offStack(current: unknown): Record<string, unknown> {
  const read = current as CardPlaces | null;
  return {
    off_stack: (read?.places ?? []).flatMap(({ id, place }) =>
      shownToCaptain(place) ? [] : [{ id, place: cardPlaceLabel(place) }],
    ),
  };
}

/**
 * The first mate's card moves (docs/card-threads.md, "Moving a card"),
 * through the requests the window's minus and its show already send, so
 * no surface has a second path: `show-card` brings a card forward and
 * `card-aside` puts one aside, only when the captain asks (INF-15559's
 * plan, the captain's answer: "Yes, only when you ask, never on its own").
 */
export const cardMoveLines = {
  "show-card": {
    area: "general",
    tier: "asked",
    change: "inf:cards:show",
    current: "inf:cards:places",
    value: cardIdSchema,
    line: "Bring a card forward when the captain asks to show or revisit it: an open card comes to the front of their stack, from aside too, and a row of an automation card brings that card. A card waiting for a merge or its author's answer stays off the stack until then; a closed card comes back read-only. current lists each open card off the stack by its place: aside, waiting, or inside <automation card> (<its place>). To bring every card back when asked, bring forward each card whose place is aside. Read cardId from open cards, open_work search or resolution.card.id in tasks by key. It makes no new card and runs nothing.",
    alwaysTrail: true,
    toRequest: (v) => [v.cardId],
    readValue: offStack,
    // i18n-exempt: a catalog action's Activity line without doneSaid stays English (docs/i18n.md, "Saved facts")
    done: (v) => `showed the earlier card "${v.title}"`,
  },
  "card-aside": {
    area: "general",
    tier: "asked",
    change: "inf:cards:minimize",
    current: "inf:cards:places",
    value: cardIdSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: "Put a card aside, off the captain's stack until they or you bring it forward or its author answers on it, only when the captain asks you to; never on your own judgment. A row of an automation card puts that card aside; a card waiting for a merge or a close-out stays waiting and arrives aside, while one waiting for its author's answer comes back when they answer. current lists each open card off the stack by its place. It closes, answers and runs nothing.",
    alwaysTrail: true,
    toRequest: (v) => [v.cardId, true],
    readValue: offStack,
    // A bring back is the captain's own minus pressed again: show-card is the first mate's.
    refuses: (args) =>
      // i18n-exempt: served to the first mate, a model, never shown
      args[1] === true ? null : "Bring a card back with show-card; card-aside only puts one aside.",
    // i18n-exempt: a catalog action's Activity line without doneSaid stays English (docs/i18n.md, "Saved facts")
    done: (v) => `put the card "${v.title}" aside`,
  },
} as const satisfies Record<string, ActionLine>;
