import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { type Answer, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { pickFromCardMenu, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The Share panel holds its whole width: nothing in it, the page's frame included, is wider than the panel, so it
 * never draws a sideways scroll bar (the ask: a sideways bar under the panel's buttons made it look broken).
 */

const TITLE = "Checkout rounds tax twice";
const PATH = "/Users/sam/Projects/print-shop/src/cart/checkout.ts";

test("the Share panel's content, the page's frame included, fits the panel's width", async () => {
  const home = subscribed(await seededHome({ title: TITLE, path: PATH }));
  const bridge = fakeBridge(home);
  // The first mate's computer says the card can be shared while the share service takes links.
  bridge.answer("inf:card-links:card", { shareable: true, closed: false });
  bridge.answer("inf:cards:seen-update", { ok: true });
  // The home built the page under the seed's look; the window's card stylesheet changes only how the frame draws it.
  const built = home["inf:card-links:preview"] as Extract<
    Answer<"inf:card-links:preview">,
    (...args: never[]) => unknown
  >;
  bridge.answer("inf:card-links:preview", (cardId, choices, look) =>
    built(cardId, choices, { ...look, style: "" }),
  );
  // This home has no share service to ask, so it offers no preview for posts.
  bridge.answer("inf:card-links:post", { offered: false });
  await openSize();
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();

  await pickFromCardMenu(m.cardShareOpen());
  const dialog = page.getByRole("dialog", { name: m.cardShareTitle(), exact: true });
  await expect.element(dialog).toBeVisible();
  // The page's frame takes its height once the frame's bridge reports it drawn.
  await expect
    .poll(() => document.querySelector("[data-share-preview][data-frame-drawn]"))
    .not.toBeNull();
  await expect.element(dialog.getByText(PATH, { exact: true })).toBeVisible();

  const panel = dialog.element() as HTMLElement;
  const sideways = panel.scrollWidth - panel.clientWidth;
  expect(sideways).toBe(0);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
