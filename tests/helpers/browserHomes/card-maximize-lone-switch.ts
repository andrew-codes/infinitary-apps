import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "lone-billing-plan";

type Input = { title: string };

/** The card's thread, read when it shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/**
 * One long plan of the first mate's, as its turn writes it, and nothing else on the
 * stack, so the stage draws no pager: only the view switch stands under it.
 */
export default function seed(userDataDir: string, { title }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title,
      width: "full",
      body:
        "<p>The billing reports move in three steps; each keeps last month's numbers readable.</p>" +
        Array.from(
          { length: 40 },
          (_, n) =>
            `<p>Step ${n + 1}. The old store keeps answering while the new one fills; the reports read from both and compare the totals before switching over.</p>`,
        ).join(""),
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "later", label: "Save and defer", variant: "secondary" },
        { id: "go", label: "Approve and build", variant: "primary", default: true },
      ],
    });
  } finally {
    db.close();
  }
}
