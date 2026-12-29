import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE } from "@shared/platform";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { MacPrompt } from "../../src/renderer/src/devices/MacPrompt";

/**
 * Open Screen Sharing beside a Mac's permission question opens the app's own
 * helper, so it stays with the app: a paired browser keeps Stop the command
 * alone (docs/browser-door.md, "What stays with the app").
 */

const PAIRED: ThisMac = {
  role: "view",
  name: "Studio Mac",
  address: "studio-mac.local",
  joinedAt: 0,
  contact: "in-reach",
  readOnly: null,
  heardAt: 1,
  caughtUp: 0,
};

async function draw(): Promise<void> {
  const place = document.createElement("div");
  document.body.replaceChildren(place);
  createRoot(place).render(<MacPrompt task={{ id: "tide-task" }} />);
  await expect
    .element(page.getByRole("button", { name: m.accountsStopCommand(), exact: true }))
    .toBeVisible();
}

test("Open Screen Sharing shows in the app's window on a Mac and not in a paired browser", async () => {
  Object.assign(window, {
    infinitary: {
      devices: { macPrompt: async () => ({ computer: "Studio Mac", token: "waiting-1" }) },
    },
  });
  useShellStore.setState({ thisMac: PAIRED });
  const share = page.getByRole("button", { name: m.accountsOpenScreenSharing(), exact: true });
  await draw();
  await expect.element(share).toBeVisible();

  document.documentElement.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  await draw();
  expect(share.query()).toBeNull();
});
