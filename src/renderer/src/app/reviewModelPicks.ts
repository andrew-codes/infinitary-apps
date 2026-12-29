import type { ThisMac } from "@shared/devices";
import { type StoredReviewModelPick, storedReviewModelPickSchema } from "@shared/reviewModelPick";
import { isView } from "../devices/viewWords";

/**
 * The model picked on a card's review button menu (docs/delivery-rigor.md,
 * "Choosing the model that reviews"), by card: the pick the press sends and
 * the name the button shows. It is part of the card's unsent draft, which
 * every window shares (./cardDrafts.ts), and a copy stays in this window's
 * own storage for a home that keeps no drafts, so putting the card aside or
 * a restart keeps it until the card closes; the stack's retirement of a card
 * that left takes it with it. A pick holds on its card only.
 */
export { type StoredReviewModelPick, storedReviewModelPickSchema };

/**
 * Whether the first mate's computer offers the menu and reads a press's
 * pick: always here, and on a view once its home lists the
 * `review-model-menu` change (`thisMac.reviewModelMenu`). Against an older
 * home the button draws no chevron and presses as Auto.
 */
export function homeTakesReviewModels(mac: ThisMac | null): boolean {
  return !isView(mac) || mac.reviewModelMenu === true;
}

const PREFIX = "infinitary.reviewModelPick.";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function windowStorage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function savedReviewModelPicks(
  storage: Store | null = windowStorage(),
): Record<string, StoredReviewModelPick> {
  const saved: Record<string, StoredReviewModelPick> = {};
  if (!storage) return saved;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const parsed = storedReviewModelPickSchema.safeParse(
        JSON.parse(storage.getItem(key) ?? "null"),
      );
      if (parsed.success) saved[key.slice(PREFIX.length)] = parsed.data;
    }
  } catch {
    // Unreadable storage costs the saved copy alone: the button reads Auto.
  }
  return saved;
}

export function mirrorReviewModelPicks(
  next: Record<string, StoredReviewModelPick>,
  previous: Record<string, StoredReviewModelPick>,
  storage: Store | null = windowStorage(),
): void {
  if (next === previous || !storage) return;
  try {
    for (const [cardId, pick] of Object.entries(next)) {
      if (previous[cardId] !== pick) storage.setItem(PREFIX + cardId, JSON.stringify(pick));
    }
    for (const cardId of Object.keys(previous)) {
      if (!(cardId in next)) storage.removeItem(PREFIX + cardId);
    }
  } catch {
    // Full storage keeps the pick in this run only.
  }
}
