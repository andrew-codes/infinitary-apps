import type { DeviceView, ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { PROTOCOL_VERSION } from "@shared/protocolVersion";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings -> Projects -> Add project in a window on a computer that runs
 * work (INF-15297's approved plan, part folder-elsewhere: "a window on that
 * computer uses its own picker"; docs/fleet.md, "A folder on another
 * computer"). This computer's folder picker shows its own folders, so the
 * folder it picks is added naming this computer, for the first mate's
 * computer to copy; another computer that runs work keeps its typed path.
 */

const STUDIO: ThisMac = {
  role: "view",
  deviceId: "studio",
  name: "MacBook Pro",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
};

const computer = (id: string, name: string): DeviceView => ({
  id,
  kind: "mac",
  name,
  pairedAt: 1_700_000_000_000,
  onThisMac: false,
  inReach: true,
  seenAt: 1_700_000_100_000,
  tasks: 0,
  runs: [],
});

const PICKED = "/Users/sam/code/bakery";

test("a window on a computer that runs work adds a folder it picks with its own picker, naming that computer", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", STUDIO);
  bridge.answer("inf:devices:list", () => [
    computer("studio", "Studio Mac"),
    computer("mini", "Mac mini"),
  ]);
  bridge.answer("inf:app:healthcheck", () => ({
    ok: true,
    version: "0.0.0",
    platform: "darwin",
    protocolVersion: PROTOCOL_VERSION,
    capabilities: ["connection"],
    changes: ["folder-bundle"],
  }));
  bridge.answer("inf:app:choose-folder", PICKED);
  bridge.answer("inf:repos:setup", () => new Promise(() => {}));
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Projects", exact: true }));

  const add = await shown("[data-add-project]");
  const own = await shown('[data-add-project-folder-on="studio"]');
  expect(own.textContent).toBe(m.settingsAddProjectFolderHere());
  expect(add.querySelector('[data-add-project-folder-on="mini"]')?.textContent).toBe(
    m.settingsAddProjectFolderOn({ computer: "Mac mini" }),
  );
  await userEvent.click(own);

  await expect
    .poll(() => bridge.requests<"inf:repos:setup">("inf:repos:setup").map(([spec]) => spec))
    .toEqual([{ kind: "adopt", path: PICKED, computer: "studio" }]);
});
