import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { JOINED, RETURNED, SET_ASIDE_COMPUTER, seedSetAside } from "./setAsideFixtures";
import { settingRow } from "./settings";
import { pressKey, pressWindowKey } from "./windowKeys";

/**
 * INF-17241's goal: once a move or a join has settled, the person can free
 * what it set aside (docs/devices.md, "What a move set aside"), driven by
 * keys as docs/keyboard.md's "A new feature" asks. Settings → General names
 * each folder with its computer and size; Remove asks once with Keep focused,
 * so Enter keeps it; confirming deletes that folder and no other; and once the
 * last is gone the row says so, then is not drawn the next time.
 */
test("remove what finished moves set aside, from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-set-aside-");
  const { joined, returned } = seedSetAside(userDataDir);

  const { app, page, close } = await launchApp({ userDataDir });
  try {
    const general = page.getByRole("tab", { name: m.settingsGeneralHeading(), exact: true });
    await pressWindowKey(app, ",", ["meta"]);
    await expect(general).toHaveAttribute("aria-selected", "true");
    const row = settingRow(page, "set-aside");
    const work = row.locator(`[data-set-aside="${JOINED}"]`);
    const record = row.locator(`[data-set-aside="${RETURNED}"]`);
    const question = row.locator("[data-set-aside-question]");
    const keep = question.getByRole("button", { name: m.settingsGeneralSetAsideKeep() });
    const confirm = question.getByRole("button", { name: m.settingsGeneralSetAsideConfirm() });
    // What the seed wrote: 5 MiB of a crewmate's files and a 3 MiB record.
    await expect(work).toContainText(SET_ASIDE_COMPUTER);
    await expect(work).toContainText("5.0 MB");
    await expect(record).toContainText("3.0 MB");

    // Enter on Remove, then Enter again, keeps it: the question opens on Keep.
    const removeWork = work.getByRole("button");
    await pressKey(removeWork, "Enter");
    await expect(question).toContainText("project folders");
    await expect(keep).toBeFocused();
    await pressKey(keep, "Enter");
    await expect(question).toHaveCount(0);
    await expect(removeWork).toBeFocused();
    expect([existsSync(joined), existsSync(returned)]).toEqual([true, true]);

    // One Tab past Keep deletes it for good, and only it; focus moves to the one left.
    await pressKey(removeWork, "Enter");
    await expect(keep).toBeFocused();
    await pressKey(keep, "Tab");
    await expect(confirm).toBeFocused();
    await pressKey(confirm, "Enter");
    await expect(work).toHaveCount(0);
    const removeRecord = record.getByRole("button");
    await expect(removeRecord).toBeFocused();
    expect([existsSync(joined), existsSync(returned)]).toEqual([false, true]);

    // The last one says it holds a first mate's record; the row then says it is gone, with focus on it.
    await pressKey(removeRecord, "Enter");
    await expect(question).toContainText("whole record");
    await expect(keep).toBeFocused();
    await pressKey(keep, "Tab");
    await pressKey(confirm, "Enter");
    await expect(record).toHaveCount(0);
    await expect(row.getByRole("status")).toBeFocused();
    expect(existsSync(returned)).toBe(false);
    // The first mate living here keeps its own record, and the deleted files leave the disk.
    expect(existsSync(join(userDataDir, "firstmate.db"))).toBe(true);
    await expect
      .poll(() =>
        readdirSync(join(userDataDir, "worktree-trash")).filter((name) =>
          name.startsWith("set-aside-"),
        ),
      )
      .toEqual([]);

    await page.keyboard.press("Escape");
    await expect(general).toHaveCount(0);
    await pressWindowKey(app, ",", ["meta"]);
    await expect(settingRow(page, "kept-working-files")).toBeVisible();
    await expect(row).toHaveCount(0);
  } finally {
    await close();
  }
});
