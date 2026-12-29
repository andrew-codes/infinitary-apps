import * as m from "@shared/i18n/messages.generated";
import { expect, onTestFinished, test } from "vitest";
import { userEvent } from "vitest/browser";
import { invite, openedBrowsers, view } from "./browsersTab";
import { button, shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md), and the rule that every feature works from
 * the keyboard (docs/keyboard.md): the button pressed by keys puts focus on
 * the new link's Copy. A defect left focus behind when the window's next
 * frame came before the panel was drawn, as the browser door journey showed
 * on Linux.
 */

test("Control from a web browser puts focus on the new link's Copy even when a frame comes before the panel", async () => {
  const { bridge, devices } = await openedBrowsers(view());
  const realFrame = window.requestAnimationFrame;
  onTestFinished(() => {
    window.requestAnimationFrame = realFrame;
  });
  // The link comes back in a task of its own, as an answer from the first mate's computer does,
  // and a frame the browsers section asks for then runs before React can draw the panel; every
  // other frame runs as the window runs it.
  bridge.answer(
    "inf:browsers:invite",
    () =>
      new Promise((answered) =>
        setTimeout(() => {
          window.requestAnimationFrame = (callback) => {
            if (!new Error().stack?.includes("BrowsersSection")) return realFrame(callback);
            queueMicrotask(() => callback(performance.now()));
            return 0;
          };
          answered(invite(false));
        }, 0),
      ),
  );
  const add = devices.querySelector<HTMLElement>('[data-device-add="browser"]') as HTMLElement;
  add.focus();
  await userEvent.keyboard("{Enter}");
  const panel = await shown("[data-browser-panel]");
  const copy = button(panel, m.devicesBrowserCopy());
  await expect.poll(() => document.activeElement).toBe(copy);
  expect(unansweredOf(bridge)).toEqual([]);
});
