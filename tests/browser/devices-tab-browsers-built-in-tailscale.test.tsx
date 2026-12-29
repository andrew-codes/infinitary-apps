import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CHROME, CODE, invite, openedBrowsers, view } from "./browsersTab";
import { shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md, "At the built-in Tailscale device"): a link
 * carries the built-in device's address while it is on, so one open when it
 * turns on is made again there, one already made again for the Tailscale app's
 * certificate too; and a browser open through it says which
 * Tailscale device it is on.
 */

const BUILT_IN = "infinitary-studio.tail4f2a9c.ts.net";

test("an open link moves to the built-in device's name, and a browser's row names its Tailscale device", async () => {
  const app = { state: "ready", name: "studio-mac.tail4f2a9c.ts.net" } as const;
  const { bridge, devices } = await openedBrowsers(view());
  bridge.answer("inf:browsers:invite", invite(false));
  await userEvent.click(devices.querySelector('[data-device-add="browser"]') as HTMLElement);
  await shown("[data-browser-panel]");
  const links = () =>
    [...document.querySelectorAll("[data-browser-panel] [data-browser-link]")].map(
      (each) => each.textContent,
    );
  await expect.poll(links).toEqual([invite(false).here]);

  bridge.answer("inf:browsers:stop", { ok: true });
  bridge.answer("inf:browsers:invite", invite(true));
  bridge.push("inf:browsers", view({ tailscale: app }));
  await expect.poll(links).toEqual([invite(true).here, invite(true).tailscale]);

  const moved = `https://${BUILT_IN}/pair#${CODE}`;
  bridge.answer("inf:browsers:invite", { ...invite(true), tailscale: moved });
  bridge.push(
    "inf:browsers",
    view({
      browsers: [{ ...CHROME, tailscaleCaller: "alex-ipad" }],
      tailscale: { state: "ready", name: BUILT_IN },
    }),
  );
  await expect.poll(links).toEqual([invite(true).here, moved]);
  expect((await shown(`[data-browser-row="${CHROME.id}"]`)).textContent).toContain(
    m.devicesBrowserConnectedTailscale({ name: "alex-ipad" }),
  );
  expect(unansweredOf(bridge)).toEqual([]);
});
