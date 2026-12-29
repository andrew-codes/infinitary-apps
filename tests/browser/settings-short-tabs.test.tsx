import * as m from "@shared/i18n/messages.generated";
import { beforeAll, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The captain's picks on INF-17677 for Settings' tab list and its Keyboard tab
 * (candidates 14 and 16), read from the drawn window.
 */
beforeAll(async () => {
  await openSize();
  await openWindow(fakeBridge(freshHome()));
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
});

const openTab = (name: string) => userEvent.click(page.getByRole("tab", { name, exact: true }));

test("space alone splits the tabs into the window, the work and what it connects to", async () => {
  await openTab("General");
  const tabs = [...document.querySelectorAll<HTMLElement>("[data-settings-tab]")];
  const box = (tab: HTMLElement) => tab.getBoundingClientRect();
  const gaps = tabs.slice(1).map((tab, index) => ({
    before: tab.dataset.settingsTab,
    room: box(tab).top - box(tabs[index] as HTMLElement).bottom,
  }));
  const usual = Math.min(...gaps.map((gap) => gap.room));
  expect(gaps.filter((gap) => gap.room > usual + 8).map((gap) => gap.before)).toEqual([
    "projects",
    "integrations",
  ]);
});

test("a command is one line with its rarer controls in a menu, and those with no key wait behind a button", async () => {
  await openTab("Keyboard");
  const row = await shown('[data-keyboard-command="commands.search"]');
  expect([...row.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    m.settingsKeyboardRecord(),
    "",
  ]);
  expect(row.querySelector("select")).toBeNull();
  await userEvent.click(
    page.getByRole("button", { name: m.settingsKeyboardMore({ command: "Search commands" }) }),
  );
  await expect
    .element(page.getByRole("menuitemcheckbox", { name: m.settingsKeyboardOnlyNotTyping() }))
    .toHaveAttribute("aria-checked", "false");
  await expect
    .element(page.getByRole("menuitem", { name: m.settingsKeyboardRemove(), exact: true }))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");

  const rows = () => [...document.querySelectorAll("[data-keyboard-command]")];
  const keyless = () => rows().filter((one) => !one.querySelector("[data-keyboard-key]")).length;
  expect(keyless()).toBe(0);
  const listed = rows().length;
  const button = await shown("[data-keyboard-keyless]");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  const waiting = Number(/\d+/.exec(button.textContent ?? "")?.[0]);
  expect(waiting).toBeGreaterThan(0);
  button.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => rows().length).toBe(listed + waiting);
  expect(keyless()).toBe(waiting);
  expect(document.activeElement).toBe(button);

  // A search reaches a command with no key without the button.
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => rows().length).toBe(listed);
  const automation = '[data-keyboard-command="settings.automation"]';
  expect(document.querySelector(automation)).toBeNull();
  await userEvent.fill(
    await page.elementLocator(await shown("[data-keyboard-search] input")),
    "automation",
  );
  await shown(automation);
});
