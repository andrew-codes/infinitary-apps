import * as m from "@shared/i18n/messages.generated";
import type { ModelSlotsView, SlotModelView } from "@shared/modelSlots";
import type { RoutingSettings } from "@shared/quota";
import { expect, onTestFinished, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// A level's model picker (Settings → Intelligence → Models) keeps its find
// field in place while the rows scroll beneath it. On the see-through Mac
// window Settings paints its boxes at 55%, the picker's lane among them, and
// the field took that fill too, so the rows scrolling under it showed
// through. The field paints the theme's solid fill there, and in either
// window no row shows in a gap above it.

/** A computed color's alpha: `rgb()` is whole, `rgba()` and `color()` name theirs last. */
function alpha(color: string): number {
  const named = color.match(/^rgba\(.*,\s*([\d.]+)\)$/) ?? color.match(/\/\s*([\d.]+)\)$/);
  return named?.[1] === undefined ? 1 : Number(named[1]);
}

const model = (n: number): SlotModelView => ({
  provider: "openai-codex",
  providerLabel: "Codex",
  id: `gpt-6-model-${n}`,
  label: `gpt-6-model-${n}`,
  slots: n === 0 ? ["high"] : [],
});

test("a level's model picker keeps its find field over the rows scrolling beneath it, solid on the see-through window", async () => {
  const slots: ModelSlotsView = {
    usingDefaults: false,
    byName: [],
    models: Array.from({ length: 12 }, (_, n) => model(n)),
  };
  const routing: RoutingSettings = { dynamicRouting: true, pins: [] };
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:models:slots", () => slots);
  bridge.answer("inf:settings:routing:get", routing);
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  const head = page.getByRole("button", { name: /^Models/ });
  await expect.element(head).toBeVisible();
  if (head.element().getAttribute("aria-expanded") !== "true") await userEvent.click(head);
  await expect.element(head).toHaveAttribute("aria-expanded", "true");

  const lane = document.querySelector<HTMLElement>('[data-slot-group="high"]');
  if (!lane) throw new Error("The models board drew no High lane");
  const add = lane.querySelector<HTMLButtonElement>('button[aria-controls="fm-slot-picker-high"]');
  if (!add) throw new Error("The High lane drew no Add model button");
  await userEvent.click(add);
  await expect.poll(() => document.getElementById("fm-slot-picker-high")).not.toBeNull();
  const picker = document.getElementById("fm-slot-picker-high");
  const find = picker?.querySelector<HTMLInputElement>(
    `input[placeholder="${m.settingsLevelsPickerFind()}"]`,
  );
  const band = find?.parentElement;
  if (!picker || !band) throw new Error("The High lane's picker drew no find field");
  await expect.element(find).toBeVisible();
  // The rows really do pass beneath the field: the list scrolls.
  expect(picker.scrollHeight).toBeGreaterThan(picker.clientHeight);
  // Scrolled, the field's band starts at the list's top edge, so no row
  // shows in a gap above it.
  picker.scrollTop = 70;
  await expect
    .poll(() => band.getBoundingClientRect().top)
    .toBe(picker.getBoundingClientRect().top + picker.clientTop);

  // Those fills hold only while Reduce transparency is off, which a Mac
  // running the test may have on.
  onTestFinished(() => commands.emulateReducedTransparency(null));
  await commands.emulateReducedTransparency("no-preference");
  document.documentElement.setAttribute("data-window-material", "translucent");
  try {
    // The lane eases its background in (models.css), so its computed fill
    // reaches the see-through value only once that transition ends.
    await expect
      .poll(() => alpha(getComputedStyle(lane).backgroundColor), {
        message: "the lane takes the see-through fill",
      })
      .toBeLessThan(1);
    const bandFill = getComputedStyle(band).backgroundColor;
    expect(alpha(bandFill), `the find field's band (${bandFill}) is solid`).toBe(1);
  } finally {
    document.documentElement.removeAttribute("data-window-material");
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
