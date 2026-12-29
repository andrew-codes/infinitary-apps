import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { ShareLook } from "../../../src/shared/cardLinks";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-share-named";

/** A seed in Node cannot read the card stylesheet, which changes only how the page draws. */
const SEED_LOOK: ShareLook = { style: "", language: "en" };

/** The card's thread, and the Share panel's first preview, built by the core before any choice. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:card-links:preview", [CARD_ID, null, SEED_LOOK]],
];

/** A crewmate's decision whose body holds a command, as a crewmate pastes one it ran. */
export default function seed(
  userDataDir: string,
  { title, command }: { title: string; command: string },
): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      title,
      body:
        `<p>I started the label printer again with <code class="inf-mono">${command}</code>.</p>` +
        "<p>Keep these settings, or make a new sign-in for the printer?</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "new", label: "Make a new sign-in", variant: "secondary" },
        { id: "keep", label: "Keep these settings", variant: "primary", default: true },
      ],
    });
  } finally {
    db.close();
  }
}
