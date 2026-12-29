import type { NotificationsHere } from "@shared/browserPush";
import type { ThisMac } from "@shared/devices";
import { setCurrentLanguage } from "@shared/i18n/current";
import { textDirection } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { afterNextFrame } from "./devicesTab";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { answerStack, shownEntry, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * From the approved plan for opening the first mate in a browser, part 4: "a
 * phone-width browser shows the iPhone app's screens from PhoneView, in every
 * language, and the window keeps its desktop layout from 960 wide"
 * (docs/browser-door.md, "On a phone's screen"). One paired window through
 * its tabs, its cards, Settings by key, every language, and the two widths.
 */

const PHONE = { width: 393, height: 852 };
const TITLES = ["Alpha", "Bravo", "Charlie"];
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

const one = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`The window drew no ${selector}`);
  return found;
};
const tab = (name: string) => page.getByRole("tab", { name, exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const cardTitle = () => shownEntry()?.querySelector("[data-card-title]")?.textContent;

/**
 * A finger across the shown card's title for `took` ms, in the touches a phone
 * sends. The touches carry their own times: sent at once they would all be a
 * flick, which turns a card however short its way.
 */
function swipe(dx: number, took: number): void {
  const from = shownEntry()?.querySelector<HTMLElement>("[data-card-title]");
  if (!from) throw new Error("The shown card drew no title");
  const box = from.getBoundingClientRect();
  const at = (x: number) =>
    new Touch({ identifier: 1, target: from, screenX: x, screenY: box.top, clientX: x });
  const since = performance.now();
  const send = (type: string, touches: Touch[], after: number) => {
    const event = new TouchEvent(type, { bubbles: true, cancelable: true, touches });
    Object.defineProperty(event, "timeStamp", { value: since + after });
    from.dispatchEvent(event);
  };
  const start = PHONE.width / 2;
  send("touchstart", [at(start)], 0);
  for (let step = 1; step <= 5; step++)
    send("touchmove", [at(start + (dx * step) / 5)], (took * step) / 5);
  send("touchend", [], took);
}

test("a phone's browser draws the iPhone app's screens, and the desktop layout from 960 wide", {
  timeout: 90_000,
}, async () => {
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "darwin");
  document.documentElement.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  const home = subscribed(await seededHome({ titles: TITLES }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:devices:this-mac", PAIRED);
  let notifies: NotificationsHere["state"] = "ask";
  bridge.answer("inf:browsers:notifications-here", () => ({ state: notifies }));
  bridge.answer("inf:browsers:notify-here", () => {
    notifies = "on";
    return { state: notifies };
  });
  await page.viewport(PHONE.width, PHONE.height);
  await openWindow(bridge);
  await expect.element(tab(m.phoneTabHome())).toHaveAttribute("aria-selected", "true");

  // Section: Home is one card in a phone's width, with no rail beside it, and opening it raises no keyboard.
  await expect.poll(cardTitle).toBe(TITLES[0]);
  await stageAtRest();
  expect(document.querySelector("[data-rail]")).toBeNull();
  expect(document.documentElement.scrollWidth).toBe(PHONE.width);
  const card = shownEntry()?.getBoundingClientRect();
  expect(card?.left).toBeGreaterThanOrEqual(0);
  expect(card?.right).toBeLessThanOrEqual(PHONE.width);
  expect(document.activeElement).not.toBe(messageBox());

  // Section: a slow swipe turns the card only past a third of it, and the arrow turns it back.
  swipe(-60, 1000);
  await afterNextFrame();
  await stageAtRest();
  expect(cardTitle()).toBe(TITLES[0]);
  swipe(-200, 1000);
  await expect.poll(cardTitle).toBe(TITLES[1]);
  await stageAtRest();
  await userEvent.click(button(m.uiCardStackPrevious()));
  await expect.poll(cardTitle).toBe(TITLES[0]);

  // Section: the tabs are one Tab stop the arrows move along, and Home behind another tab takes no key.
  tab(m.phoneTabHome()).element().focus();
  await userEvent.keyboard("{End}");
  const last = [...document.querySelectorAll("[data-phone-tab]")].at(-1);
  expect(document.activeElement).toBe(last);
  await userEvent.click(tab(m.phoneTabActivity()));
  await expect.element(page.getByText(m.phoneActivityEmpty())).toBeVisible();
  expect(one("[data-stage]").closest("[inert]")).not.toBeNull();

  // Section: Settings by key: a row opens its page, Back returns to the row, and Done to the gear.
  const gear = one("button[data-phone-settings]");
  gear.focus();
  await userEvent.keyboard("{Enter}");
  const sheet = page.getByRole("dialog", { name: m.phoneCommonSettings(), exact: true });
  await expect.element(sheet).toBeVisible();
  one("[data-phone-open=usage]").focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("heading", { name: m.panelSettingsUsage() })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.activeElement).toBe(one("[data-phone-open=usage]"));

  // Section: This phone turns on the browser's own notifications by key, as the iPhone app's page does.
  await userEvent.click(page.getByRole("radio", { name: m.phoneSettingsThisPhone(), exact: true }));
  const notifications = () => one("[data-phone-open=notifications]");
  await expect.poll(() => notifications().textContent).toContain(m.phoneSettingsStateOff());
  notifications().focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement?.textContent).toBe(m.devicesBrowserNotifyTurnOn());
  await userEvent.keyboard("{Enter}");
  await expect.element(button(m.devicesBrowserNotifyTurnOn())).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(one("[data-phone-back]"));
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => notifications().textContent).toContain(m.phoneSettingsStateOn());
  await userEvent.click(
    page.getByRole("radio", { name: m.phoneSettingsSideFirstMate(), exact: true }),
  );
  await userEvent.keyboard("{Escape}");
  await expect.element(sheet).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(gear);

  // Section: every language names the tabs and Settings in its own words, inside the phone's width.
  await userEvent.keyboard("{Enter}");
  await expect.element(sheet).toBeVisible();
  for (const tag of m.CATALOG_LANGUAGES) {
    document.documentElement.lang = tag;
    document.documentElement.dir = textDirection(tag);
    setCurrentLanguage(tag);
    await afterNextFrame();
    await expect
      .element(page.getByRole("dialog", { name: m.phoneCommonSettings(), exact: true }))
      .toBeVisible();
    expect(one("[data-phone-tab=home]").getAttribute("aria-label")).toBe(m.phoneTabHome());
    expect(document.documentElement.scrollWidth).toBe(PHONE.width);
    const list = one("[data-phone-settings=list]");
    expect(list.scrollWidth).toBe(list.clientWidth);
  }
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  setCurrentLanguage("en");
  await userEvent.keyboard("{Escape}");
  await expect.element(sheet).not.toBeInTheDocument();

  // Section: at the desktop's smallest window, the desktop layout; one pixel under it, the phone again.
  // Each width is read by what the one before it did not show, so the old layout never passes for the new.
  await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
  await expect.poll(() => document.querySelector("[data-phone-tab]")).toBeNull();
  await expect.element(button(m.shellTopBarSettings())).toBeVisible();
  await expect.poll(cardTitle).toBe(TITLES[0]);
  await page.viewport(SMALLEST_WINDOW.width - 1, SMALLEST_WINDOW.height);
  await expect.element(tab(m.phoneTabHome())).toBeVisible();
});
