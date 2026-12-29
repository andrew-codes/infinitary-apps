import { z } from "zod";
import { cardSchema } from "./cards";

/**
 * Where a card stands for the captain (docs/card-threads.md, "Where a card
 * is"): one typed place for every open card, and for an ended card the
 * stack still draws, read once from the card service and served in the same
 * words by every reader, so none calls a card on the captain's stack when
 * the stack does not draw it.
 *
 * - `on_stack`: the stack draws it;
 * - `aside`: the captain put it aside;
 * - `waiting`: held off the stack for a merge, a writer's close-out or its
 *   author's answer to the captain's reply;
 * - `inside`: drawn as a row of an automation card (docs/automation.md,
 *   "A run's card"), so it stands wherever that card stands;
 * - `ended`: closed by its author, or with its task before the captain
 *   answered (`withTask`), after they had seen it, drawn marked ended until
 *   they close it.
 */
export const cardWriterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("firstmate") }),
  z.object({ kind: z.literal("crewmate"), taskId: z.string() }),
  z.object({ kind: z.literal("author") }),
]);
export type CardWriter = z.infer<typeof cardWriterSchema>;

export const cardWaitSchema = z.discriminatedUnion("for", [
  z.object({ for: z.literal("merge") }),
  z.object({ for: z.literal("close-out"), writer: cardWriterSchema }),
  z.object({ for: z.literal("answer") }),
]);
export type CardWait = z.infer<typeof cardWaitSchema>;

/** A card's own place, the one a row's holder can have. */
export const ownCardPlaceSchema = z.discriminatedUnion("place", [
  z.object({ place: z.literal("on_stack") }),
  z.object({ place: z.literal("aside") }),
  z.object({ place: z.literal("waiting"), wait: cardWaitSchema }),
]);
export type OwnCardPlace = z.infer<typeof ownCardPlaceSchema>;

export const cardPlaceSchema = z.union([
  ownCardPlaceSchema,
  z.object({ place: z.literal("inside"), holder: z.string(), holderPlace: ownCardPlaceSchema }),
  z.object({ place: z.literal("ended"), withTask: z.literal(true).optional() }),
]);
export type CardPlace = z.infer<typeof cardPlaceSchema>;

/** A card the stack draws. */
export const ON_STACK: CardPlace = { place: "on_stack" };

/** The place names, as `infinitary-axi card list --place` takes them. */
export const CARD_PLACE_NAMES = ["on_stack", "inside", "aside", "waiting", "ended"] as const;
export type CardPlaceName = (typeof CARD_PLACE_NAMES)[number];

export const cardPlaceEntrySchema = z.object({ id: z.string(), place: cardPlaceSchema });
export type CardPlaceEntry = z.infer<typeof cardPlaceEntrySchema>;

/**
 * Every open or ended card's place (`inf:cards:places`), and the rows an
 * automation card draws, which the views' stack leaves out, as the stage
 * shows them.
 */
export const cardPlacesSchema = z.object({
  places: z.array(cardPlaceEntrySchema),
  rows: z.array(cardSchema),
});
export type CardPlaces = z.infer<typeof cardPlacesSchema>;

/** The place that decides a card's: its holder's for a row, else its own. */
function deciding(place: CardPlace): OwnCardPlace | { place: "ended" } {
  return place.place === "inside" ? place.holderPlace : place;
}

/**
 * The captain can see it: on the stack, a row of a card on the stack, or
 * ended, which the stack draws marked ended until they close it.
 */
export function shownToCaptain(place: CardPlace | undefined): boolean {
  if (place === undefined) return false;
  const decided = deciding(place).place;
  return decided === "on_stack" || decided === "ended";
}

/**
 * The card keeps the captain's turn unless it waits off the stack for
 * someone else, directly or as a row of a waiting card: a put-aside card
 * keeps its turn without being on screen (INF-1879). No place (a card the
 * record closed) and an ended card change nothing, so the caller's own
 * gate decides, as before places were read.
 */
export function keepsCaptainTurn(place: CardPlace | undefined): boolean {
  return !place || deciding(place).place !== "waiting";
}

/** A wait's words after "held off the captain's stack until"; `key` names a task by its key. */
function waitWords(wait: CardWait, key: (taskId: string) => string): string {
  // i18n-exempt: served to the first mate, the crew and the command, as their reads are; never drawn in a view
  switch (wait.for) {
    case "merge":
      return "its task's merge has a result, as a story note of a task that merges on its own";
    case "answer":
      return "its author answers the captain's reply";
    case "close-out":
      switch (wait.writer.kind) {
        case "firstmate":
          return "the first mate's turn ends";
        case "crewmate":
          return `the crewmate on ${key(wait.writer.taskId)} reports or its turn ends`;
        case "author":
          return "its author's work ends";
      }
  }
}

function ownWords(place: OwnCardPlace, key: (taskId: string) => string): string {
  // i18n-exempt: served to the first mate, the crew and the command, as their reads are; never drawn in a view
  switch (place.place) {
    case "on_stack":
      return "on the captain's stack, where they can see it";
    case "aside":
      return "put aside by the captain, so it is off their stack until they bring it back or its author answers on it";
    case "waiting":
      return `held off the captain's stack, so they cannot see it, until ${waitWords(place.wait, key)}`;
  }
}

/**
 * The one wording of a place, led by its name, for the first mate, the crew
 * and `infinitary-axi`; `key` names a task by its key.
 */
export function cardPlaceWords(place: CardPlace, key: (taskId: string) => string): string {
  // i18n-exempt: served to the first mate, the crew and the command, as their reads are; never drawn in a view
  switch (place.place) {
    case "inside":
      return `inside ${place.holder}: a row of that automation card, shown only inside it, and that card is ${ownWords(place.holderPlace, key)}`;
    case "ended":
      if (place.withTask)
        return "ended: its task closed before the captain answered, so nothing on it was done, and their stack shows it marked ended until they close it";
      return "ended: its author closed it after the captain saw it, so their stack shows it marked ended until they close it";
    default:
      return `${place.place}: ${ownWords(place, key)}`;
  }
}

/** A place's short label for a list's column: its name, and a row's holder and the holder's place. */
export function cardPlaceLabel(place: CardPlace): string {
  // i18n-exempt: served to the first mate, the crew and the command, as their reads are; never drawn in a view
  return place.place === "inside"
    ? `inside ${place.holder} (${place.holderPlace.place})`
    : place.place;
}
