import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import type { Card } from "../../src/shared/cards";
import {
  commandCardsChoice1,
  refuseCardIsComingUp,
} from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { expectNoCard, pagerAt, SHOWN_ENTRY, shownCard, shownEntry } from "./stack";
import { commandSearch, pressWindowKey, untilWindowCommands } from "./windowKeys";

const NOTE = "Release checklist";
const DECISION = "Choose the release window";
const ID = "card-fm-release-window";

function seedReleaseCards(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    const base = {
      author: "firstmate",
      meta: "firstmate",
      status: "ready",
      createdAt: Date.now(),
    } as const;
    store.upsert({
      ...base,
      id: "card-fm-release-checklist",
      title: NOTE,
      priority: 30,
      body: "<p>The release checklist is ready for review.</p>",
      actions: [],
    });
    store.upsert({
      ...base,
      id: ID,
      title: DECISION,
      priority: 20,
      body: "<p>Choose when to publish the release. The support team can cover either window.</p>",
      actions: [
        { id: "hold", label: "Hold the release", variant: "secondary" },
        { id: "evening", label: "Tomorrow evening", variant: "secondary" },
        { id: "morning", label: "Tomorrow morning", variant: "primary", default: true },
      ],
    } satisfies Card);
  } finally {
    db.close();
  }
}

async function holdIncoming(page: Page): Promise<void> {
  await page.evaluate((shown) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const motion = animate.call(this, frames, options);
      if (this.matches(shown)) {
        Element.prototype.animate = animate;
        motion.pause();
        motion.currentTime = Number(motion.effect?.getTiming().duration) / 2;
      }
      return motion;
    };
  }, SHOWN_ENTRY);
}

/**
 * Slows the move of the card the stage shows next to 2.5 seconds, as a
 * loaded runner draws it: the move the journeys of three held batches
 * pressed a key during.
 */
async function slowIncoming(page: Page): Promise<void> {
  await page.evaluate((shown) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const motion = animate.call(this, frames, options);
      if (this.matches(shown)) {
        Element.prototype.animate = animate;
        motion.playbackRate = Number(motion.effect?.getTiming().duration) / 2_500;
      }
      return motion;
    };
  }, SHOWN_ENTRY);
}

async function heldIncoming(page: Page, finish = false): Promise<boolean> {
  return page.locator(SHOWN_ENTRY).evaluate((entry, finish) => {
    const motion = entry.getAnimations().find((item) => item.playState === "paused");
    if (motion && finish) motion.finish();
    return motion !== undefined;
  }, finish);
}

// INF-7928, approved part 2: a choice belongs to the card only after its reveal finishes.
test("a choice waits for the incoming card, and command search says why", async () => {
  const userDataDir = scratchDir("infinitary-card-command-arrival-");
  seedReleaseCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect(shownCard(page, NOTE)).toBeVisible();
    await expect(pagerAt(page, 1, 2)).toBeVisible();
    await holdIncoming(page);
    await pressWindowKey(app, "]", ["meta", "shift"]);
    await expect(shownCard(page, DECISION)).toBeVisible();
    await expect.poll(() => heldIncoming(page)).toBe(true);
    await pressWindowKey(app, "1", ["meta"], { whileArriving: true });
    await pressWindowKey(app, "k", ["meta"], { whileArriving: true });
    const search = commandSearch(page);
    await expect(search.field).toBeFocused();
    await search.field.fill(commandCardsChoice1());
    const choice = search.row("cards.choice-1");
    await expect(choice.locator("[data-command-refusal]")).toHaveText(refuseCardIsComingUp());
    await expect(shownCard(page, DECISION)).toBeVisible();
    await expect(choice).toHaveAttribute("aria-disabled", "true");
    await choice.click({ force: true });
    await expect(search.dialog).toBeVisible();
    expect(await heldIncoming(page, true)).toBe(true);
    await expect(choice.locator("[data-command-refusal]")).toHaveCount(0);
    await pressWindowKey(app, "Escape");
    await expect(search.dialog).toHaveCount(0);
    await pressWindowKey(app, "1", ["meta"]);
    await expectNoCard(page, DECISION);
  } finally {
    await launched.close();
  }
  const db = openDatabase(userDataDir);
  try {
    const actions = new CardStore(db).observations(ID).filter((item) => item.kind === "action");
    expect(actions.map((item) => item.payload.actionId)).toEqual(["morning"]);
  } finally {
    db.close();
  }
});

// INF-8302's picked fix 1: a journey's card key waits for the card to arrive
// in one shared helper (`cardArrived`), so a key pressed right after paging
// needs no wait of the journey's own.
test("a card key pressed right after paging waits for the card to arrive", async () => {
  const userDataDir = scratchDir("infinitary-card-key-waits-");
  seedReleaseCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect(shownCard(page, NOTE)).toBeVisible();
    await expect(pagerAt(page, 1, 2)).toBeVisible();
    await slowIncoming(page);
    await pressWindowKey(app, "]", ["meta", "shift"]);
    await expect(shownCard(page, DECISION)).toBeVisible();
    await pressWindowKey(app, "1", ["meta"]);
    await expectNoCard(page, DECISION);
  } finally {
    await launched.close();
  }
  const db = openDatabase(userDataDir);
  try {
    const actions = new CardStore(db).observations(ID).filter((item) => item.kind === "action");
    expect(actions.map((item) => item.payload.actionId)).toEqual(["morning"]);
  } finally {
    db.close();
  }
});

// INF-8302's picked fix 1, and alpha run 108's Escape through a locator
// (INF-8361): a locator's own key waits for the card to arrive in the same
// helper. Every card opens maximized here, and an Escape nothing in the
// card used restores it only once it has arrived (docs/keyboard.md).
test("a locator's Escape right after paging waits for the card to arrive", async () => {
  const userDataDir = scratchDir("infinitary-card-locator-key-waits-");
  seedReleaseCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await page.evaluate(async () =>
      window.infinitary.settings.setAppearance({
        ...(await window.infinitary.settings.getAppearance()),
        defaultCardSize: "maximized",
      }),
    );
    await page.reload();
    await untilWindowCommands(page);
    await expect(shownCard(page, NOTE)).toBeVisible();
    await expect(pagerAt(page, 1, 2)).toBeVisible();
    await slowIncoming(page);
    await pressWindowKey(app, "]", ["meta", "shift"], { whileArriving: true });
    await expect(shownCard(page, DECISION)).toBeVisible();
    await expect(page.locator(":root")).toHaveAttribute("data-card-maximized", "");
    await shownEntry(page).press("Escape");
    await expect(page.locator(":root")).not.toHaveAttribute("data-card-maximized", "");
    await expect(shownCard(page, DECISION)).toBeVisible();
  } finally {
    await launched.close();
  }
});
