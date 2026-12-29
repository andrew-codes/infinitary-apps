import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { THREAD_STAGE_MARGIN } from "../../src/renderer/src/cards/threadGeometry";
import { MAXIMIZE_LABEL, RESTORE_LABEL } from "../../src/renderer/src/design/cards/cardSizeWords";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { showCard, stageAtRest } from "./stack";
import { openWindow } from "./window";

// Outside issue #1538, as its reproduction found it: with the
// create-your-own-panel slot up and every side panel collapsed, a maximized
// card stood between two empty bands, 1,120 px in a 1,920 px window. The
// recorded rule (docs/renderer.md, "Maximized cards"; INF-11199's approved
// plan) is that only expanded panels keep a maximized card between them;
// with none expanded the card takes the window. The slot keeps its room on
// the ordinary stage (docs/first-launch.md, "The create-your-own-panel slot").

const TITLE = "Compare the two release plans";
const BODY = "<p>I recommend the second plan: it keeps billing and login in one release.</p>";
const WINDOW = 1_920;

const one = (selector: string) => document.querySelector<HTMLElement>(selector);
const cardWidth = () => (one("[data-card-layer]") as HTMLElement).getBoundingClientRect().width;
const maximized = () => one("[data-card-layer][data-card-maximized]") !== null;

async function press(label: string): Promise<void> {
  const button = page.getByRole("button", { name: label, exact: true }).query() as HTMLElement;
  button.focus();
  await userEvent.keyboard("{Enter}");
  await stageAtRest();
}

test("the create-your-own-panel slot alone keeps no room beside a maximized card, while an expanded panel does", async () => {
  const home = await seededHome({ title: TITLE, body: BODY });
  const firstRun = home["inf:app:first-run"];
  if (!firstRun || typeof firstRun === "function") throw new Error("The home answers no first run");
  const bridge = fakeBridge({
    ...home,
    // The third crewmate finished its task, so the slot shows (src/shared/createPanelSlot.ts).
    "inf:app:first-run": { ...firstRun, gateOpen: false, thirdCrewmateDoneAt: Date.now() },
  });
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:settings:layout:set", (layout) => layout);
  bridge.answer("inf:frames:alive", { ok: true });
  await page.viewport(WINDOW, 1_080);
  await openWindow(bridge);
  await showCard(TITLE);

  const slot = () => one("[data-create-panel-slot]:not([hidden])");
  const activity = () => one('[data-side-panel="activity"]');
  await expect.poll(slot).not.toBeNull();
  await expect.poll(() => activity()?.hasAttribute("data-side-panel-collapsed")).toBe(true);
  // On the ordinary stage the slot still reserves the left rail's width.
  const railWidth = Math.max(300, 0.2 * WINDOW);
  expect(
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--rail-docked-left"),
    ),
  ).toBe(railWidth);

  await press(MAXIMIZE_LABEL);
  await expect.poll(maximized).toBe(true);
  await expect.poll(cardWidth).toBe(WINDOW - THREAD_STAGE_MARGIN);
  await press(RESTORE_LABEL);
  await expect.poll(maximized).toBe(false);
  await expect.poll(slot).not.toBeNull();

  // An expanded panel keeps a maximized card between the rails, the slot beside it.
  await userEvent.click(page.getByRole("button", { name: "Expand Activity", exact: true }));
  await expect.poll(() => activity()?.hasAttribute("data-side-panel-collapsed")).toBe(false);
  await press(MAXIMIZE_LABEL);
  await expect.poll(maximized).toBe(true);
  await expect.poll(cardWidth).toBe(WINDOW - 2 * railWidth - THREAD_STAGE_MARGIN);
});
