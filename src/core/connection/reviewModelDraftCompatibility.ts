import type { CardDraft } from "@shared/cardDrafts";
import { REVIEW_MODEL_MENU } from "@shared/reviewModels";
import { contractChange, listsChange } from "./contractChanges";

/**
 * The review button's model pick in a card's draft (`review-model-menu.md`).
 * A view from before the change reads a draft strictly, so a draft holding
 * a pick would leave every draft unreadable there: it is sent without it.
 */
export const REVIEW_MODEL_MENU_CHANGE = contractChange(REVIEW_MODEL_MENU);

/** One draft as a client reads it: without the pick unless its hello lists the change. */
export function draftFor(
  draft: CardDraft,
  changes: readonly string[] | null | undefined,
): CardDraft {
  if (draft.reviewModel === undefined || listsChange(changes, REVIEW_MODEL_MENU_CHANGE))
    return draft;
  const { reviewModel: _left, ...kept } = draft;
  return kept;
}

/** A drafts read's or a draft change's answer, as `draftFor` sends each draft in it. */
export function draftsFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (listsChange(changes, REVIEW_MODEL_MENU_CHANGE)) return value;
  if (channel === "inf:cards:drafts" && Array.isArray(value))
    return value.map((draft: CardDraft) => draftFor(draft, changes));
  if (
    channel === "inf:cards:draft" &&
    value &&
    typeof value === "object" &&
    "draft" in value &&
    value.draft
  ) {
    const { draft, ...rest } = value as { draft: CardDraft };
    const { reviewModel: _passed, ...passedKept } =
      (rest as { passed?: Record<string, unknown> }).passed ?? {};
    return {
      ...rest,
      draft: draftFor(draft, changes),
      ...("passed" in rest ? { passed: passedKept } : {}),
    };
  }
  return value;
}
