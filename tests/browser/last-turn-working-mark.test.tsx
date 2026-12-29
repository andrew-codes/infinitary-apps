import type { ConversationPageRequest, ConversationRound } from "@shared/conversation";
import type { InvokeResponse } from "@shared/ipc";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Intent: the captain's report on the strip above the message box, "lack of
 * spacing to the right of the first mate mark is a UI bug" (docs/composer.md,
 * "The last turn", "Working"). Fixture: a line typed under a crewmate's card,
 * as long as the one in the captain's picture, while the first mate works on
 * it. Failure: the card's icon against the spinning mark once the card's name
 * and the words fill the row, in either reading direction.
 */

/** The room a reply's words keep from the same mark (docs/composer.md, "What shows"). */
const MARK_ROOM_PX = 8;

const TITLE = "I'd test better examples of a slow backup before changing the schedule";

const ROUND: ConversationRound = {
  id: "reply-backup-report",
  at: Date.now() - 60_000,
  kind: "reply",
  card: {
    id: "card-backup-report",
    title: TITLE,
    presentation: "decision",
    taskKey: "INF-12",
  },
  you: "did we know how long last week's backup took without our new cache folder, and was the disk already this full?",
  answer: null,
};

/**
 * The room between the mark and the card's icon, along the reading direction.
 * The mark spins, so its drawn box grows and shrinks; its middle stands still.
 */
function markRoom(): number {
  const row = document.querySelector("[data-last-turn] [data-card-round='reply']");
  const mark = row?.querySelector("[data-last-turn-card-working] svg");
  const icon = row?.querySelector("[data-last-turn-card] svg");
  if (!mark) throw new Error("The strip draws no working mark on the card's row");
  if (!icon) throw new Error("The strip draws no card icon on the card's row");
  const drawn = mark.getBoundingClientRect();
  const middle = drawn.left + drawn.width / 2;
  const half = Number.parseFloat(getComputedStyle(mark).width) / 2;
  const { left, right } = icon.getBoundingClientRect();
  return getComputedStyle(mark).direction === "rtl" ? middle - half - right : left - middle - half;
}

test("the working mark stands clear of the card's icon from a wide window to the smallest, in both reading directions", async () => {
  const home = subscribed(freshHome());
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge(home);
  bridge.answer("inf:conversation:thread", (request?: ConversationPageRequest) => ({
    rounds: [ROUND].slice(0, request?.limit),
    more: false,
  }));
  await openSize();
  await openWindow(bridge);
  // The window hears events only once it has drawn, so the row comes first.
  await expect.poll(() => document.querySelector("[data-last-turn-card]")?.textContent).toBe(TITLE);
  bridge.push("inf:event", { type: "firstmate_state", busy: true });

  for (const [language, direction] of [
    ["en", "ltr"],
    ["ar", "rtl"],
  ] as const) {
    bridge.push("inf:shell:preferences", {
      ...prefs,
      appearance: { ...prefs.appearance, language },
    });
    await expect.poll(() => document.documentElement.dir).toBe(direction);
    for (let width = 1600; width >= SMALLEST_WINDOW.width; width -= 160) {
      await page.viewport(width, SMALLEST_WINDOW.height);
      await expect.poll(() => window.innerWidth).toBe(width);
      await expect
        .poll(markRoom, { message: `${direction} at a ${width}px page` })
        .toBeGreaterThanOrEqual(MARK_ROOM_PX - 0.1);
    }
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
