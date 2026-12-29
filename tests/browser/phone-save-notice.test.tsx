import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openWindow } from "./window";

/**
 * From the release note "saved-work-survives-power-cut": when the disk does not
 * confirm a save, the app says a power cut could undo it, in a paired browser
 * too. The phone layout's pages and its Settings cover the message box the line
 * stands under, so each has to show the line in front.
 */

const PHONE = { width: 393, height: 852 };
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

const tab = (name: string) => page.getByRole("tab", { name, exact: true });

/** The lines a finger could reach: whole inside the screen, with nothing painted over their middle. */
const inFront = () =>
  [...document.querySelectorAll<HTMLElement>('[data-composer-notice="not-on-disk"]')].filter(
    (line) => {
      const { left, right, top, bottom, width, height } = line.getBoundingClientRect();
      if (width === 0 || left < 0 || right > PHONE.width || bottom > PHONE.height) return false;
      return line.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    },
  );
const shown = () => inFront().length;

test("a phone's browser says a save was not confirmed on whichever page is in front", async () => {
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "darwin");
  document.documentElement.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:devices:this-mac", PAIRED);
  bridge.answer("inf:browsers:notifications-here", { state: "ask" });
  await page.viewport(PHONE.width, PHONE.height);
  await openWindow(bridge);
  await expect.element(tab(m.phoneTabHome())).toHaveAttribute("aria-selected", "true");
  expect(shown()).toBe(0);

  // Section: another tab covers the message box, and the line stands over that tab's page.
  await userEvent.click(tab(m.phoneTabActivity()));
  bridge.push("inf:save:unconfirmed", {});
  await expect.poll(shown).toBe(1);

  // Section: Home has the one under its message box.
  await userEvent.click(tab(m.phoneTabHome()));
  await expect.poll(shown).toBe(1);

  // Section: Settings keeps its keys inside its sheet, so its line is dismissed there by key.
  document.querySelector<HTMLElement>("button[data-phone-settings]")?.click();
  const sheet = page.getByRole("dialog", { name: m.phoneCommonSettings(), exact: true });
  await expect.element(sheet).toBeVisible();
  await expect.poll(shown).toBe(1);
  const dismiss = sheet.getByRole("button", { name: m.shellComposerNoticeDismiss(), exact: true });
  const focused = () => document.activeElement === dismiss.element();
  for (let tabs = 0; tabs < 40 && !focused(); tabs++) await userEvent.keyboard("{Tab}");
  expect(focused()).toBe(true);
  await userEvent.keyboard("{Enter}");
  await expect.poll(shown).toBe(0);
  await userEvent.keyboard("{Escape}");
  await expect.element(sheet).not.toBeInTheDocument();
  expect(document.querySelector("[data-composer-notice]")).toBeNull();
});
