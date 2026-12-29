import type { ElectronApplication, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { openDevices } from "./deviceFixtures";
import { promptInput } from "./prompt";
import { pressKey } from "./windowKeys";

/** Pairs `tab` through a one-use link made on `page`, and waits for the first mate's window in it. */
export async function pairTab(page: Page, tab: Page): Promise<void> {
  await openDevices(page);
  const add = page.locator('[data-device-add="browser"]');
  await add.scrollIntoViewIfNeeded();
  await pressKey(add, "Enter");
  const link = page.locator("[data-browser-panel] [data-browser-link]").first();
  await expect(link).toHaveText(/\/pair#/);
  await tab.goto((await link.textContent()) ?? "");
  await expect(promptInput(tab)).toBeEnabled({ timeout: 30_000 });
}

const returns = (tab: Page) =>
  tab.evaluate(async () => (await window.infinitary.devices.thisMac())?.linkBack ?? 0);

/**
 * Cuts every connection the browser door on `port` holds, as a network that
 * goes does: no close frame reaches the tab. Ends once the tab is welcomed again.
 */
export async function dropDoorConnections(
  app: ElectronApplication,
  port: number,
  tab: Page,
): Promise<void> {
  const before = await returns(tab);
  const cut = await app.evaluate((_electron, doorPort) => {
    const handles = (
      process as unknown as { _getActiveHandles(): { localPort?: number; destroy?(): void }[] }
    )._getActiveHandles();
    const held = handles.filter((each) => each.localPort === doorPort && each.destroy);
    for (const socket of held) socket.destroy?.();
    return held.length;
  }, port);
  expect(cut).toBeGreaterThan(0);
  await expect.poll(() => returns(tab), { timeout: 30_000 }).toBe(before + 1);
}
