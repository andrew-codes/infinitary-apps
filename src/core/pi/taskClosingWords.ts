import { servedBodyWords } from "../orchestrator/readerData";
import type { TaskQueryResolution } from "../tasks/taskQuery";

/**
 * A closing resolution as the by-key overview shows it: each body it holds of
 * its own as its words, with the captain's choice, answers and all else as
 * saved. Markup was most of what a closed task's overview cost, while a body
 * named one read away went unread (INF-8711), so the words stay and `role`,
 * said beside the field's own size, names the read that gives the markup.
 * Undefined when no body changes: none is held, or its words are the body.
 */
export function closingWords(
  resolution: TaskQueryResolution | undefined,
): { resolution: TaskQueryResolution; role: string } | undefined {
  if (!resolution) return undefined;
  const { card, offer } = resolution;
  const offerWords = wordsInstead(offer?.body);
  const repeated = offerWords !== undefined && card.body === offer?.body;
  const cardOwnWords = repeated ? undefined : wordsInstead(card.body);
  if (offerWords === undefined && cardOwnWords === undefined) return undefined;
  const { body: _repeated, ...cardAlone } = card;
  return {
    resolution: {
      ...resolution,
      card: repeated
        ? cardAlone
        : { ...card, ...(cardOwnWords !== undefined ? { body: cardOwnWords } : {}) },
      ...(offer && offerWords !== undefined ? { offer: { ...offer, body: offerWords } } : {}),
    },
    // i18n-exempt: served to the first mate and crew in English
    role: repeated
      ? "with the closing offer's body as markup; below, that body is its words, and the card's is the same"
      : "with the closing body as markup; below, that body is its words",
  };
}

/** A body's words when they differ from it; a body of drawings alone has none and stays as it is. */
function wordsInstead(body: string | undefined): string | undefined {
  if (body === undefined) return undefined;
  const words = servedBodyWords(body);
  return words.trim() === "" || words === body ? undefined : words;
}
