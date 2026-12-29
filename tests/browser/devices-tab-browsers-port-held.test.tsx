import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { invite, openedBrowsers, view } from "./browsersTab";
import { shown } from "./devicesTab";

/**
 * Settings -> Devices, from the browser door's review (stopped-link-countdown):
 * when another program holds the door's port and Tailscale serves no link, the
 * home stops the pairing as it makes it, so the panel offers no countdown and
 * nothing to stop.
 */

test("with no link served, Control from a web browser says the port is held and counts nothing down", async () => {
  const { bridge, devices } = await openedBrowsers(view({ tailscale: { state: "none" } }));
  const { handle, expiresAt } = invite(false);
  bridge.answer("inf:browsers:invite", { handle, expiresAt });
  await userEvent.click(devices.querySelector('[data-device-add="browser"]') as HTMLElement);
  const panel = await shown("[data-browser-panel]");
  expect(panel.querySelector("[data-browser-port-held]")?.textContent).toBe(
    m.devicesBrowserPortHeld(),
  );
  expect(panel.querySelector(".fm-devices-count")).toBeNull();
  expect([...panel.querySelectorAll("button")].map((each) => each.innerText.trim())).not.toContain(
    m.settingsDevicesStopIt(),
  );
});
