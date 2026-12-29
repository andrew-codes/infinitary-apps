import * as m from "@shared/i18n/messages.generated";
import type { ModelSlotsView } from "@shared/modelSlots";
import type { RoutingSettings } from "@shared/quota";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Escape on the models board (Settings → Intelligence → Models) closes the
 * one thing the board has open and leaves Settings open around it
 * (docs/keyboard.md, "Lists and Settings"): a drag under way is cancelled,
 * and a model's levels opened with the pointer close, with focus still on
 * the pill the pointer pressed and so outside the levels.
 */

const TERRA = "GPT-6.1 Terra";
const TERRA_KEY = "openai-codex/gpt-6.1-terra";

const settingsShown = () =>
  document.querySelector("[data-screen-label]")?.getAttribute("data-screen-label");

test("Escape cancels a drag and closes pointer-opened levels, and Settings stays open", async () => {
  let slots: ModelSlotsView = {
    usingDefaults: false,
    byName: [],
    models: [
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6.1-terra",
        label: TERRA,
        slots: ["low"],
      },
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6-luna",
        label: "gpt-6-luna",
        slots: ["medium"],
      },
    ],
  };
  const writes: unknown[][] = [];
  const routing: RoutingSettings = { dynamicRouting: true, pins: [] };
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:models:slots", () => slots);
  bridge.answer("inf:models:slots:set", (key, slot, on) => {
    writes.push([key, slot, on]);
    slots = {
      ...slots,
      models: slots.models.map((model) =>
        `${model.provider}/${model.id}` === key
          ? { ...model, slots: on ? [...model.slots, slot] : model.slots.filter((s) => s !== slot) }
          : model,
      ),
    };
    return slots;
  });
  bridge.answer("inf:settings:routing:get", routing);
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  const head = page.getByRole("button", { name: /^Models/ });
  await expect.element(head).toBeVisible();
  if (head.element().getAttribute("aria-expanded") !== "true") await userEvent.click(head);
  await expect.element(head).toHaveAttribute("aria-expanded", "true");
  expect(settingsShown()).toBe("Settings");

  const board = () => document.querySelector<HTMLElement>("[data-models-board]");
  const pill = page.getByRole("button", { name: TERRA, exact: true });
  const panel = page.getByRole("complementary", {
    name: m.settingsLevelsPanelLabel({ model: TERRA }),
  });

  // A drag from Low over Medium, cancelled with Escape before the drop.
  (pill.element() as HTMLElement).scrollIntoView({ block: "center" });
  const from = pill.element().getBoundingClientRect();
  const to = document.querySelector('[data-slot-group="medium"]')?.getBoundingClientRect();
  if (!to) throw new Error("The Medium lane has no box");
  const at = (x: number, y: number) => ({
    clientX: x,
    clientY: y,
    bubbles: true,
    button: 0,
    pointerId: 1,
    isPrimary: true,
  });
  const startX = from.x + from.width / 2;
  const startY = from.y + from.height / 2;
  pill.element().dispatchEvent(new PointerEvent("pointerdown", at(startX, startY)));
  window.dispatchEvent(new PointerEvent("pointermove", at(startX + 12, startY + 12)));
  window.dispatchEvent(new PointerEvent("pointermove", at(to.right - 24, to.bottom - 12)));
  await expect.poll(() => board()?.hasAttribute("data-dragging")).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => board()?.hasAttribute("data-dragging")).toBe(false);
  expect(settingsShown()).toBe("Settings");
  window.dispatchEvent(new PointerEvent("pointerup", at(to.right - 24, to.bottom - 12)));
  // The cancelled drop changes nothing and opens no levels.
  expect(writes).toEqual([]);
  expect(
    document.querySelector(`[data-slot-group="low"] [data-model-row="${TERRA_KEY}"]`),
  ).not.toBeNull();
  await expect.element(panel).not.toBeInTheDocument();

  // A pointer press on the pill opens its levels with focus left on the pill.
  await userEvent.click(pill);
  await expect.element(panel).toBeVisible();
  await expect.element(pill).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(panel).not.toBeInTheDocument();
  await expect.element(pill).toHaveFocus();
  expect(settingsShown()).toBe("Settings");

  // With nothing on the board open, Escape still closes Settings.
  await userEvent.keyboard("{Escape}");
  await expect.poll(settingsShown).not.toBe("Settings");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
