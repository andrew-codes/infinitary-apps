import type { NotificationsHere } from "@shared/browserPush";
import * as m from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CHROME, openedBrowsers, view } from "./browsersTab";
import { button, gone, shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices in a paired browser, from the approved plan for its
 * notifications (docs/browser-door.md, "Notifications"): each browser's row
 * says whether cards notify it and when one last showed there, the section
 * says what an iPhone or iPad needs, and the browser the window runs in
 * offers only what it still lacks, from the keyboard too.
 */

const SHOWN_AT = Date.parse("2026-12-24T09:30:00Z");
const PHONE = {
  id: "browser-9a2c7e14-3b6d-4f81-a5e0-2d8c1b7f4e93",
  name: "Safari on a Mac",
  pairedAt: Date.parse("2026-12-21T09:30:00Z"),
  connected: false,
  notifications: { on: true, shownAt: SHOWN_AT },
};

test("a browser's notifications are said in its row, and turned on from the browser itself", async () => {
  document.documentElement.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  const off = { ...CHROME, notifications: { on: false } };
  let here: NotificationsHere["state"] = "ask";
  const { bridge } = await openedBrowsers(view({ browsers: [off, PHONE] }), (opening) =>
    opening.answer("inf:browsers:notifications-here", () => ({ state: here })),
  );

  const own = await shown(`[data-browser-row="${CHROME.id}"]`);
  expect(own.textContent).toContain(m.devicesBrowserNotifyOff());
  const phone = await shown(`[data-browser-row="${PHONE.id}"]`);
  expect(phone.textContent).toContain("Dec 24, 2026");
  expect((await shown("[data-browser-home-screen]")).textContent).toBe(
    m.devicesBrowserNotifyHomeScreen(),
  );

  // The browser's push service does not answer the first press, and the second works.
  const asks = await shown('[data-browser-notify="ask"]');
  bridge.answer("inf:browsers:notify-here", { state: "failed" });
  button(asks, m.devicesBrowserNotifyTurnOn()).focus();
  await userEvent.keyboard("{Enter}");
  const failed = await shown('[data-browser-notify="failed"]');
  expect(failed.textContent).toContain(m.devicesBrowserNotifyFailed());
  bridge.answer("inf:browsers:notify-here", { state: "on" });
  here = "on";
  button(failed, m.devicesBrowserTryAgain()).focus();
  await userEvent.keyboard("{Enter}");
  await gone("[data-browser-notify]");
  bridge.push(
    "inf:browsers",
    view({ browsers: [{ ...CHROME, notifications: { on: true } }, PHONE] }),
  );
  await expect.poll(() => own.textContent).toContain(m.devicesBrowserNotifyOn());

  // Refused in the browser's own settings since: read again as the person comes back.
  here = "blocked";
  window.dispatchEvent(new Event("focus"));
  const blocked = await shown('[data-browser-notify="blocked"]');
  expect(blocked.textContent).toBe(m.devicesBrowserNotifyBlocked());
  expect(blocked.querySelector("button")).toBeNull();
  expect(unansweredOf(bridge)).toEqual([]);
});
