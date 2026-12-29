import { CARD_DRAFTS, type CardDraft, cardDraftSchema } from "@shared/cardDrafts";
import { REVIEW_MODEL_MENU } from "@shared/reviewModels";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { changed, home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The review button's model pick in a card's draft (`review-model-menu.md`):
// a window from before the change reads a draft strictly, so it gets every
// draft - read, answered or pushed live - without the pick, and a window
// listing the change gets it whole.

/** A draft as a window from before the change reads it. */
const olderDraft = cardDraftSchema.omit({ reviewModel: true });

const draft: CardDraft = {
  cardId: "card-1",
  revision: 2,
  answers: [{ name: "harbour", values: ["south"], labels: ["South Basin"], changed: true }],
  words: "",
  notes: [],
  reviewModel: {
    actionId: "critique",
    pick: { model: "xai/grok-5-heavy" },
    name: "Grok 5 Heavy",
    level: "high",
  },
};
const { reviewModel: _pick, ...withoutPick } = draft;

it("sends a window from before the change each draft without the review model pick, and a current window the pick", async () => {
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:cards:drafts") return [draft];
      if (channel === "inf:cards:draft") return { draft, passed: { reviewModel: true } };
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const older = await connectClient(await at.join(), { changes: [CARD_DRAFTS] });
  const current = await connectClient(await at.join(), {
    changes: [CARD_DRAFTS, REVIEW_MODEL_MENU],
  });
  const first = await connectClient(await at.join());
  changed(at.events);
  await first.push(() => true);
  const cursor = first.cursor();

  const read = await older.invoke("inf:cards:drafts", []);
  expect(read).toEqual([withoutPick]);
  expect(olderDraft.array().safeParse(read).success).toBe(true);
  expect(await current.invoke("inf:cards:drafts", [])).toEqual([draft]);

  const change = { since: 1, reviewModel: draft.reviewModel ?? null };
  expect(await older.invoke("inf:cards:draft", ["card-1", change])).toEqual({
    draft: withoutPick,
    passed: {},
  });
  expect(await current.invoke("inf:cards:draft", ["card-1", change])).toEqual({
    draft,
    passed: { reviewModel: true },
  });

  at.events.emit("inf:cards:draft", draft);
  changed(at.events);
  for (const view of [older, current]) await view.push((push) => push.seq === cursor.seq + 1);
  expect(older.lives).toEqual([{ channel: "inf:cards:draft", payload: withoutPick }]);
  expect(current.lives).toEqual([{ channel: "inf:cards:draft", payload: draft }]);
});
