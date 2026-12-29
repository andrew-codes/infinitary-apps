import type { BrowserInvite, BrowsersView } from "@shared/browsers";
import { expect, test } from "vitest";
import { CODE, invite, NAME, openedBrowsers, view } from "./browsersTab";
import { shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md): a certificate that comes while a link is open
 * brings the link at the Tailscale name. A defect stopped the old link before
 * asking for the new one, so with no browser paired the home dropped its
 * Tailscale reading in between, no link at the name ever came, and the panel
 * made one new link after another.
 */

const NEW_CODE = "Zk1uQ7rT3xW9cV5bN0mL8jH2gF4dS6aPqYeRtUiOoE1";

test("a certificate that comes while the first link is open replaces it with one at the Tailscale name", async () => {
  const { bridge, devices } = await openedBrowsers(view({ browsers: [] }));
  // The home as HomeBrowserDoor answers with no browser paired: it reads Tailscale only while a link is open.
  const open = new Set<string>();
  const made: string[] = [];
  const stopped: string[] = [];
  let certificate = false;
  const reading = (): BrowsersView["tailscale"] => {
    if (open.size === 0) return { state: "none" };
    return { state: certificate ? "ready" : "ask", name: NAME };
  };
  const say = () => bridge.push("inf:browsers", view({ browsers: [], tailscale: reading() }));
  bridge.answer("inf:browsers:invite", (): BrowserInvite => {
    const link = invite(reading().state === "ready");
    const handle = `${made.length}${link.handle.slice(1)}`;
    made.push(handle);
    open.add(handle);
    queueMicrotask(say);
    if (made.length === 1) return { ...link, handle };
    const at = (address: string | undefined) => address?.replace(CODE, NEW_CODE);
    return { ...link, handle, here: at(link.here), tailscale: at(link.tailscale) };
  });
  bridge.answer("inf:browsers:stop", (handle: string) => {
    stopped.push(handle);
    open.delete(handle);
    queueMicrotask(say);
    return { ok: true };
  });

  devices.querySelector<HTMLElement>('[data-device-add="browser"]')?.click();
  const panel = await shown("[data-browser-panel]");
  const links = () =>
    [...panel.querySelectorAll("[data-browser-link]")].map((each) => each.textContent);
  await expect.poll(links).toEqual([`http://localhost:47624/pair#${CODE}`]);

  certificate = true;
  say();
  await expect
    .poll(links)
    .toEqual([`http://localhost:47624/pair#${NEW_CODE}`, `https://${NAME}:47624/pair#${NEW_CODE}`]);
  await expect.poll(() => stopped).toEqual([made[0]]);
  expect(made).toHaveLength(2);
  expect(unansweredOf(bridge)).toEqual([]);
});
