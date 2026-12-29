import { expect, test } from "@playwright/test";
import { CardLinkInput } from "../../src/core/cardLinks/cardLinkInput";
import { CardLinkInputStore } from "../../src/core/cardLinks/cardLinkInputStore";
import type { CardLinkRow } from "../../src/core/cardLinks/cardLinkStore";
import { ShareServiceClient } from "../../src/core/cardLinks/shareService";
import { openInMemoryDatabase } from "../../src/core/storage/db";
import { envelope, open, option, share } from "./helpers";
import { SHARE_TEST } from "./server";

/**
 * The captain's "author should be able to view other people's inputs in their infinitary app" (INF-14427, part
 * share-input): a vote and a note made on the page in a real browser reach the app's reader within two seconds, the
 * note's words exactly as typed. The reader is the app's own, over its owner connection and owner read.
 */
test("a vote and a note from the page reach the author's app within two seconds", async ({
  page,
}) => {
  const card = envelope(0);
  const shared = await share(card);
  const db = openInMemoryDatabase();
  const row: CardLinkRow = {
    id: shared.id,
    cardId: "card-reading-list",
    owner: shared.owner,
    linkKey: shared.key,
    title: card.title,
    choices: { show: [], hide: [], leaveOut: [], days: 7, name: "Sam" },
    sharedDigest: "the copy the helper sent",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: Date.now() + 86_400_000,
    version: 1,
    showDecision: false,
    preview: "none",
    decided: null,
    decidePending: false,
  };
  const pushes: { votes: number; notes: number; at: number }[] = [];
  const reader = new CardLinkInput({
    store: new CardLinkInputStore(db),
    links: { open: () => [row], get: (id) => (id === row.id ? row : undefined) },
    client: new ShareServiceClient(SHARE_TEST.page, fetch),
    cardKept: () => true,
    now: Date.now,
    emit: (counts) => {
      const one = counts.cards.find((c) => c.cardId === row.cardId);
      if (one) pushes.push({ votes: one.votes, notes: one.notes, at: Date.now() });
    },
  });
  try {
    await reader.shared(row, card);
    const frame = await open(page, shared.url);

    const voted = Date.now();
    await (await option(frame, "pace", "weekly")).click();
    await expect.poll(() => pushes.find((p) => p.votes === 1)?.at, { timeout: 2_000 }).toBeTruthy();
    expect((pushes.find((p) => p.votes === 1)?.at ?? Infinity) - voted).toBeLessThan(2_000);

    const words = '<b>Weekly</b> is "too much" & </textarea> for me';
    await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill(words);
    const wrote = Date.now();
    await page.getByRole("button", { name: "Post" }).click();
    await expect.poll(() => pushes.find((p) => p.notes === 1)?.at, { timeout: 2_000 }).toBeTruthy();
    expect((pushes.find((p) => p.notes === 1)?.at ?? Infinity) - wrote).toBeLessThan(2_000);

    const input = reader.input(row.cardId);
    const pace = input.questions.find((q) => q.name === "pace");
    expect(pace?.options.find((o) => o.value === "weekly")?.count).toBe(1);
    expect(input.now.map((note) => note.text)).toEqual([words]);
  } finally {
    reader.stop();
    db.close();
  }
});
