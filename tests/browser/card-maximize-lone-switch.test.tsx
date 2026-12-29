import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MAXIMIZE_LABEL, RESTORE_LABEL } from "../../src/renderer/src/design/cards/cardSizeWords";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { intersects, type Rect, windowBox, within } from "./layout";
import { answerStack, inShown, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * A bug fix: a lone card maximized in a laptop's 1,440 by 875 window drew
 * the view switch under it past the window's foot, its segments cut off,
 * because the card's height kept the pager's lane only for two or more
 * cards while the stack draws that lane for the switch too (design skill
 * ResponseCard, "Maximize": the card stops short of the lane the stack
 * draws under it).
 */

const TITLE = "Plan: move the billing reports to the new store";

const boxOf = (element: Element): Rect => element.getBoundingClientRect().toJSON();
const viewSwitch = () => document.querySelector("[data-card-view-switch]");

test("a maximized lone card keeps the view switch whole in the window, under the card", async () => {
  const home = subscribed(await seededHome({ title: TITLE }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(1_440, 875);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();
  // A lone card: the stage draws no pager, and the switch is the lane's only part.
  expect(document.querySelector("[data-card-pager]")).toBeNull();
  await expect.poll(viewSwitch).not.toBeNull();

  const control = page.getByRole("button", { name: MAXIMIZE_LABEL, exact: true });
  (control.query() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("button", { name: RESTORE_LABEL, exact: true }))
    .toBeVisible();
  await stageAtRest();

  const shown = viewSwitch();
  if (!shown) throw new Error("The maximized card's stack drew no view switch");
  const switchBox = boxOf(shown);
  const surface = boxOf(inShown("[data-card-surface]"));
  expect(within(switchBox, windowBox())).toEqual([]);
  expect(intersects(switchBox, surface)).toBe(false);
  expect(switchBox.y).toBeGreaterThanOrEqual(surface.y + surface.height);
});
