import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import * as words from "../../resources/runbooks/batches/panel/messages.generated";
import { openDatabase } from "../../src/core/storage/db";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import type { BatchRecord } from "../../src/shared/batches";
import { launchChecking } from "./batchPanelChecking";
import { batchesPanel, PANEL, REPO } from "./batchPanelFixtures";
import { panelBody } from "./frames";
import { launchApp, SHORT_TICK } from "./launch";
import { panelHeaderButton, shownPanelCardBody } from "./panelCards";
import { heroShot, regionShot } from "./pictures";

/**
 * The captain's ask "earlier there were 30+ changes already fit in the batch, but now it says 52
 * not checked yet. what's the truth?" (INF-17282's answer): the app had restarted, which dropped
 * the counts. They now come back with the app, with their age, until a check of this run replaces
 * them, and a change pushed again since its approval says so instead of not checked yet.
 *
 * - Promised result: the Batches panel's counts line and details card read the same after the
 *   restart as before it, ending with the check's age, and the age goes once a new check finishes.
 * - Data: `launchChecking`'s project, paused with three changes waiting, one pushed again since its
 *   approval; after the restart its address answers nothing until the journey puts it back.
 * - Completion signal: the counts line's own words, and the details card's row for that change.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */
test("the waiting changes keep their counts through an app restart, with their age", async () => {
  test.setTimeout(4 * 60_000);
  const first = await launchChecking({ paused: true, moved: true });
  const { github, userDataDir, repoDir } = first;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  let launched = first.launched;
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  const ORIGIN = "https://github.com/o/meterlab.git";
  const read = [
    words.batchesPanelPracticeFits({ count: 2 }),
    words.batchesPanelPracticeMoved({ count: 1 }),
  ];
  const opened = async (page: Page) => {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    return { panel, counts: panelBody(page, PANEL).locator("[data-batches-line-practice]") };
  };
  try {
    const before = await opened(launched.page);
    await expect(before.counts).toHaveText(read.join(" · "), { timeout: 30_000 });
    await launched.close();

    // The project's address answers nothing after the restart, so no check of this run finishes.
    const missing = join(userDataDir, "unreachable");
    git("config", "--unset", `url.${repoDir}.insteadOf`);
    git("config", `url.${missing}.insteadOf`, ORIGIN);
    const db = openDatabase(userDataDir);
    const repos = new RepoRegistry(db, userDataDir);
    const record = repos.get(REPO)?.batch as BatchRecord;
    if (record.checked)
      repos.recordBatch(REPO, {
        ...record,
        checked: { ...record.checked, at: Date.now() - 8 * 60_000 },
      });
    db.close();

    launched = await launchApp({
      userDataDir,
      withMockProvider: true,
      env: { ...github.env, ...SHORT_TICK },
    });
    const after = await opened(launched.page);
    const aged = (minutes: number) =>
      [
        ...read,
        words.batchesPanelPracticeCheckedAgo({
          duration: words.batchesPanelMinutes({ count: minutes }),
        }),
      ].join(" · ");
    // The launch itself can cross a minute or two.
    const ages = [8, 9, 10].map(aged);
    await expect
      .poll(() => after.counts.textContent(), { timeout: 30_000 })
      .toMatch(new RegExp(`^(${ages.join("|")})$`));
    if (evidence) await regionShot(after.panel, join(evidence, "batches-panel-restart-after.png"));
    if (evidence)
      await heroShot(launched.app, launched.page, {
        region: after.panel,
        name: "batches-keep-fit-counts",
      });
    await panelHeaderButton(launched.page, PANEL, "open").click();
    const details = shownPanelCardBody(launched.page, PANEL, "details");
    await expect(
      details
        .locator('[data-batches-details-line] tr[data-batches-details-state="moved"]')
        .filter({ hasText: words.batchesPanelChangeMoved() }),
    ).toHaveCount(1, { timeout: 30_000 });
    if (evidence)
      await regionShot(
        details.locator("[data-batches-details-line]"),
        join(evidence, "batches-details-restart-after.png"),
      );

    // The address answers again: the next check's own result replaces the saved one.
    git("config", "--unset", `url.${missing}.insteadOf`);
    git("config", `url.${repoDir}.insteadOf`, ORIGIN);
    await expect(after.counts).toHaveText(read.join(" · "), { timeout: 60_000 });
  } finally {
    await launched.close();
    await github.close();
  }
});
