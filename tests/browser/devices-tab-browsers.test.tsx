import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CHROME, openedBrowsers, view } from "./browsersTab";
import { button, gone, shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md): each paired browser has a row with Remove,
 * and the list is one Tab stop the arrows move through (docs/keyboard.md).
 */

const SAFARI = {
  id: "browser-9a2c7e14-3b6d-4f81-a5e0-2d8c1b7f4e93",
  name: "Safari on an iPad",
  pairedAt: Date.parse("2026-12-21T09:30:00Z"),
  connected: false,
};

test("the browsers list is one Tab stop, and Remove takes a browser off it by keys", async () => {
  const { bridge } = await openedBrowsers(view({ browsers: [CHROME, SAFARI] }));
  const chrome = await shown(`[data-browser-row="${CHROME.id}"]`);
  const safari = await shown(`[data-browser-row="${SAFARI.id}"]`);
  expect(chrome.textContent).toContain(CHROME.name);
  expect(chrome.textContent).toContain(m.devicesBrowserConnected());
  const removeChrome = button(chrome, m.devicesBrowserRemoveLabel({ browser: CHROME.name }));
  const removeSafari = button(safari, m.devicesBrowserRemoveLabel({ browser: SAFARI.name }));
  expect([removeChrome.tabIndex, removeSafari.tabIndex]).toEqual([0, -1]);

  removeChrome.focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(removeSafari);
  expect([removeChrome.tabIndex, removeSafari.tabIndex]).toEqual([-1, 0]);
  await userEvent.keyboard("{Home}");
  expect(document.activeElement).toBe(removeChrome);

  // Removing a row moves focus to the next one.
  bridge.answer("inf:browsers:remove", { ok: true });
  await userEvent.keyboard("{Enter}");
  expect(bridge.requests("inf:browsers:remove")).toEqual([[CHROME.id]]);
  bridge.push("inf:browsers", view({ browsers: [SAFARI] }));
  await gone(`[data-browser-row="${CHROME.id}"]`);
  await expect.poll(() => document.activeElement).toBe(removeSafari);

  // Removing the last row moves focus to the button that adds one.
  await userEvent.keyboard("{Enter}");
  expect(bridge.requests("inf:browsers:remove")).toEqual([[CHROME.id], [SAFARI.id]]);
  bridge.push("inf:browsers", view({ browsers: [] }));
  await shown("[data-browsers-none]");
  await expect
    .poll(() => document.activeElement)
    .toBe(document.querySelector('[data-device-add="browser"]'));
  expect(unansweredOf(bridge)).toEqual([]);
});
