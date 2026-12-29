import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { invite, openedBrowsers, view } from "./browsersTab";
import { button, shown } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md): with no Tailscale certificate name, Settings
 * -> Devices says what to turn on.
 */

test("with no Tailscale app here, Control from a web browser offers the link here and says what to turn on", async () => {
  const { bridge, devices } = await openedBrowsers(view({ tailscale: { state: "none" } }));
  bridge.answer("inf:browsers:invite", invite(false));
  await userEvent.click(devices.querySelector('[data-device-add="browser"]') as HTMLElement);
  const panel = await shown("[data-browser-panel]");
  expect(button(panel, m.devicesBrowserOpen())).toBeTruthy();
  expect(panel.querySelector('[data-browser-tailscale="none"]')?.textContent).toBe(
    m.devicesBrowserTailscaleNone(),
  );
});
