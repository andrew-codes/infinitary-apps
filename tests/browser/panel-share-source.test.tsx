import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { NOTES, notesWindow } from "./notesPanel";
import { openSize, openWindow } from "./window";

/**
 * Outside issue #2052: Share reads only the person's own workspace, so it goes by where a panel's
 * files are. A panel added from a folder that names no maker is titled as theirs and has no Share.
 */

const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-panels-settings] [data-panels-row="${id}"]`);

/** The names of the choices in one panel's ⋯ menu, which closes again. */
async function choices(id: string, title: string): Promise<string[]> {
  row(id)?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
  const menu = page.getByRole("menu", { name: m.settingsPanelsRowActions({ title }) });
  await expect.element(menu).toBeVisible();
  const names = menu
    .getByRole("menuitem")
    .elements()
    .map((item) => item.textContent ?? "");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();
  return names;
}

test("two panels that name no maker differ only in Share, which the workspace's own has", async () => {
  const bridge = notesWindow(() => ({ refused: "other-version" }));
  bridge.answer("inf:plugins:personal:list", () => ({
    extensions: [NOTES, { ...NOTES, id: "clock", title: "Clock", source: "installed", order: 1 }],
  }));
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsPanels(), exact: true }));
  await expect.poll(() => row("notes") && row("clock")).not.toBeNull();

  const own = await choices("notes", "Notes");
  const added = await choices("clock", "Clock");
  expect(own.filter((name) => name.includes(m.listingShareButton()))).toHaveLength(1);
  expect(added.filter((name) => name.includes(m.listingShareButton()))).toEqual([]);
  // The added panel's menu did open with its choices, so a missing Share is not an empty menu.
  expect(added.filter((name) => name.includes("Remove"))).toHaveLength(1);
});
