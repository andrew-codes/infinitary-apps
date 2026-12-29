import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "harbour-note";

type Input = { title: string };

/** The card's thread, read when it shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/** A note of the first mate's, the only card on the stack. */
export default function seed(userDataDir: string, { title }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 25,
      title,
      body: "<p>The survey starts at the north basin.</p>",
      actions: [],
      status: "ready",
      createdAt: 1000,
    });
  } finally {
    db.close();
  }
}
