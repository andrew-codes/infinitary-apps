import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { Card } from "../../../src/shared/cards";
import type { HomeRead } from "../browserFreshHome";

export const asked: HomeRead[] = [
  ["inf:cards:thread", ["card-sections"]],
  ["inf:cards:thread", ["card-other"]],
];

/** The plan card the card-sections test shows, at the version the test names. */
export default function seed(
  userDataDir: string,
  input: Pick<Card, "title" | "body" | "lifecycleId" | "offerId">,
): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "card-sections",
      author: "crewmate",
      meta: "Markers",
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "go", label: "Approve", variant: "primary", default: true }],
      ...input,
    });
  } finally {
    db.close();
  }
}
