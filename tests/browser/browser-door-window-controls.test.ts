import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * From the approved plan for opening the first mate in a browser: what only
 * the desktop app's own program does is hidden there (docs/browser-door.md,
 * "What stays with the app"). A tab has its own window's buttons.
 */

const PAIRED: ThisMac = {
  role: "view",
  name: "Studio Mac",
  address: "localhost:47624",
  joinedAt: 0,
  contact: "in-reach",
  readOnly: null,
  heardAt: 1,
  caughtUp: 0,
};

test("a paired browser on Linux draws no Minimize, Maximize or Close window", async () => {
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "linux");
  document.documentElement.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:devices:this-mac", PAIRED);
  await openSize();
  await openWindow(bridge);
  const settings = page.getByRole("button", { name: m.shellTopBarSettings(), exact: true });
  await expect.element(settings).toBeVisible();
  expect(document.querySelector("[data-window-controls]")).toBeNull();
  // Nothing holds the buttons' room at the bar's end either.
  const end = settings.element().getBoundingClientRect().right;
  expect(window.innerWidth - end).toBeLessThan(32);
});
