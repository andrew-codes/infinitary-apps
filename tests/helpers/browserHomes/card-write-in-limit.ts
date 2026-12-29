import type { CardAction } from "@shared/cards";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

type Input = { cardId: string; title: string; body: string; actions: CardAction[] };

export const asked: HomeRead[] = [["inf:cards:thread", ["card-write-in-limit"]]];

/** One first mate decision whose required question ends with a Something else row (#1505). */
export default function seed(userDataDir: string, { cardId, title, body, actions }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: cardId,
      title,
      author: "firstmate",
      priority: 30,
      meta: "firstmate",
      body,
      status: "ready",
      createdAt: Date.now(),
      actions,
    });
  } finally {
    db.close();
  }
}
