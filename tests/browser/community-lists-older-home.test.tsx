import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings, Community in a window controlling another computer (INF-17153's
 * approved plan, part community-lists: "from a window controlling another
 * computer"): one whose Infinitary is known to be too old is asked to update
 * there, and one not heard yet, such as a computer asleep, is only out of
 * reach.
 */

const UNHEARD: ThisMac = {
  role: "view",
  deviceId: "air",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "lost",
  readOnly: null,
  heardAt: null,
  caughtUp: 0,
};

test("only a computer known to run an older Infinitary is asked to update for the lists", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", UNHEARD);
  bridge.answer("inf:settings:listings:find", () => {
    throw new Error("Mac mini is out of reach.");
  });
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Community", exact: true }));
  const away = await shown("[data-community-notice]");
  expect(away.dataset.communityNotice).toBe("out-of-reach");

  bridge.push("inf:devices:this-mac", {
    ...UNHEARD,
    contact: "in-reach",
    heardAt: Date.now(),
    communityNeedsUpdateThere: true,
  });
  const older = await shown('[data-community-notice="older"]');
  expect(older.textContent).toBe(m.communityUpdateThere({ computer: "Mac mini" }));
  expect(document.querySelector('[data-setting="community-runbooks"]')).toBeNull();
});
