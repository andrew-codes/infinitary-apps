import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CODE, invite, NAME, openedBrowsers, view } from "./browsersTab";
import { ADDRESSES, button, gone, shown, unansweredOf } from "./devicesTab";

/**
 * A Linux home's firewall at the browser door's port, in Settings -> Devices
 * (design skill components/devices/DevicesTab, "A home's firewall"): a paired
 * browser's link timed out with nothing said, a gap found while the browser
 * door was built. The line stands beside the link it is about while + A
 * browser's is open, and each port is named in one place. A link at the
 * built-in Tailscale device (docs/browser-door.md) names no port here, so the
 * line is not about it.
 */

const BOTH =
  "sudo firewall-cmd --permanent --add-port=47623/tcp --add-port=47624/tcp && sudo firewall-cmd --reload";
const CONNECTION =
  "sudo firewall-cmd --permanent --add-port=47623/tcp && sudo firewall-cmd --reload";
const DOOR = "sudo firewall-cmd --permanent --add-port=47624/tcp && sudo firewall-cmd --reload";

/** Every line about the firewall on the tab, by where it stands and the command it gives. */
function lines(): [string, string][] {
  return [...document.querySelectorAll<HTMLElement>("[data-device-firewall]")].map((line) => [
    line.closest("[data-browser-panel]") ? "the browser's panel" : "under the address",
    line.querySelector("code")?.textContent ?? "",
  ]);
}

test("names the browser door's port under the address, and beside a browser's link only while that link dials it", async () => {
  const { bridge, devices } = await openedBrowsers(
    view({ tailscale: { state: "ready", name: NAME } }),
  );
  bridge.push("inf:devices:addresses", {
    ...ADDRESSES,
    firewall: { name: "firewalld", port: 47623 },
    browserFirewall: { name: "firewalld", port: 47624 },
  });
  await expect.poll(lines).toEqual([["under the address", BOTH]]);

  const openLink = async () => {
    devices.querySelector<HTMLElement>('[data-device-add="browser"]')?.focus();
    await userEvent.keyboard("{Enter}");
    return shown("[data-browser-panel]");
  };
  bridge.answer("inf:browsers:invite", invite(true));
  const panel = await openLink();
  expect(lines()).toEqual([
    ["under the address", CONNECTION],
    ["the browser's panel", DOOR],
  ]);

  bridge.answer("inf:browsers:stop", { ok: true });
  button(panel, m.settingsDevicesStopIt()).click();
  await gone("[data-browser-panel]");
  expect(lines()).toEqual([["under the address", BOTH]]);

  const builtIn = "infinitary-harbour.tail4f2a9c.ts.net";
  const link = `https://${builtIn}/pair#${CODE}`;
  bridge.answer("inf:browsers:invite", { ...invite(true), tailscale: link });
  bridge.push("inf:browsers", view({ tailscale: { state: "ready", name: builtIn } }));
  expect((await openLink()).textContent).toContain(link);
  expect(lines()).toEqual([["under the address", BOTH]]);
  expect(unansweredOf(bridge)).toEqual([]);
});
