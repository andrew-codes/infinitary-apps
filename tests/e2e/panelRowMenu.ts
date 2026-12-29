import type { Locator } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";

type RowMenuPick = "projects" | "share" | "remove";

/**
 * The ⋯ at the end of a panel's row in Settings → Panels, and its menu. The
 * menu is drawn on the page's body and stays there while it fades, so it is
 * found by the panel's name, never as the only one open.
 */
export function rowMenu(row: Locator, title: string) {
  const name = m.settingsPanelsRowActions({ title });
  const button = row.getByRole("button", { name, exact: true });
  const menu = row.page().getByRole("menu", { name, exact: true });
  const item = (id: RowMenuPick) => menu.locator(`[data-menu-item="${id}"]`);
  const pick = async (id: RowMenuPick) => {
    await button.click();
    await item(id).click();
  };
  return { button, menu, item, pick };
}
