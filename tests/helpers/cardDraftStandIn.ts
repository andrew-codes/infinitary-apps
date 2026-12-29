import { type CardDraft, type CardDraftChange, emptyDraft } from "@shared/cardDrafts";

/**
 * The first mate's computer's drafts as `CardDrafts` keeps them, for a test
 * of one window: `change` answers that window's `inf:cards:draft` request,
 * and `elsewhere` is another window's change, whose draft the test pushes.
 * A part changed after the request's `since` keeps the newer value, and
 * every part taken moves to one new revision.
 */
export function draftStandIn(seed: readonly CardDraft[]) {
  const drafts = new Map(seed.map((draft) => [draft.cardId, draft]));
  // Each part's revision, by card: a seeded part counts from its draft's.
  const revisions = new Map<string, Map<string, number>>();
  const partsOf = (change: Omit<CardDraftChange, "since">) => [
    ...(change.answers ?? []).map((answer) => `answer:${answer.name}`),
    ...(change.words !== undefined ? ["words"] : []),
    ...(change.notes !== undefined ? ["notes"] : []),
    ...(change.reviewModel !== undefined ? ["reviewModel"] : []),
  ];
  const change = (cardId: string, asked: CardDraftChange): { draft: CardDraft } => {
    const held = drafts.get(cardId) ?? emptyDraft(cardId);
    const kept = revisions.get(cardId) ?? new Map<string, number>();
    const newer = (part: string) => (kept.get(part) ?? 0) > asked.since;
    const revision = held.revision + 1;
    const answers = new Map(held.answers.map((answer) => [answer.name, answer]));
    for (const answer of asked.answers ?? [])
      if (!newer(`answer:${answer.name}`)) answers.set(answer.name, answer);
    const { reviewModel: heldPick, ...rest } = held;
    const pick =
      asked.reviewModel !== undefined && !newer("reviewModel") ? asked.reviewModel : heldPick;
    const draft: CardDraft = {
      ...rest,
      ...(pick ? { reviewModel: pick } : {}),
      revision,
      answers: [...answers.values()],
      words: asked.words !== undefined && !newer("words") ? asked.words : held.words,
      notes: asked.notes !== undefined && !newer("notes") ? asked.notes : held.notes,
    };
    for (const part of partsOf(asked)) if (!newer(part)) kept.set(part, revision);
    revisions.set(cardId, kept);
    drafts.set(cardId, draft);
    return { draft };
  };
  return {
    change,
    /** Another window's change, taken over everything this window sent: the draft to push. */
    elsewhere: (cardId: string, parts: Omit<CardDraftChange, "since">): CardDraft =>
      change(cardId, { ...parts, since: drafts.get(cardId)?.revision ?? 0 }).draft,
  };
}
