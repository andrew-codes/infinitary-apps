import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import * as words from "../../resources/runbooks/batches/panel/messages.generated";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { CLASHING, launchChecking } from "./batchPanelChecking";
import { batchesPanel, CHANGES, PANEL, REPO, RUNNING } from "./batchPanelFixtures";
import { panelBody } from "./frames";
import { panelHeaderButton, shownPanelCardBody } from "./panelCards";
import { heroShot, regionShot } from "./pictures";
import { readSavedData } from "./savedData";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The approved plan "Fit on approval" and the ask that a batch whose changes already fit starts at
 * once: the app fits each approved change into the waiting batch as it is approved, several
 * crewmates rebuild at the same time, and Start now takes what fits without combining it again.
 *
 * - Promised result: with three changes that fit and two that clash, both clashing changes are told
 *   to rebuild together, and Start now opens a batch at the very commit the waiting batch stood on,
 *   which the app had sent ahead by then, on no branch (INF-19449, "A batch's push and its pull
 *   request open in a few seconds"). One folder is this project's clone and its host at once, so
 *   what each of them holds is read in `src/core/batches/sentAhead.test.ts`.
 * - Data: `launchChecking`'s project, paused with five changes waiting, two of them writing one
 *   file the third also writes; real git for the combine and the push, and a stand-in GitHub.
 * - Completion signal: the counts line's own words, the saved rebuilds, and the pull request the
 *   stand-in holds.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */
test("Start now opens a batch from the changes that already fit while two clashing ones are rebuilt", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, userDataDir, repoDir } = await launchChecking({
    paused: true,
    clashing: true,
  });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  const record = () =>
    readSavedData(userDataDir, (db) => new RepoRegistry(db, userDataDir).get(REPO)?.batch);
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      [
        words.batchesPanelPracticeFits({ count: 3 }),
        words.batchesPanelPracticeRebuilding({ count: 2 }),
      ].join(" · "),
      { timeout: 30_000 },
    );
    if (evidence) await regionShot(panel, join(evidence, "batches-panel-fit-after.png"));

    // Neither waits for the other: both were told to rebuild on the same three changes.
    // The panel counts a clash once it is found, and each rebuild is saved after its version is
    // pushed, one after the other.
    const rebuilds = () =>
      record()?.rebuilds?.map(({ taskId, members }) => [taskId, members.map((m) => m.taskId)]);
    await expect.poll(rebuilds, { timeout: 20_000 }).toEqual([
      ["t-colors", ["t-parser", "t-export", "t-legend"]],
      ["t-order", ["t-parser", "t-export", "t-legend"]],
    ]);

    const waiting = git("rev-parse", "refs/infinitary/practice/head");
    const sentAhead = () =>
      git("for-each-ref", "--format=%(parent) %(refname)", "refs/infinitary/waiting/");
    await expect
      .poll(sentAhead, { timeout: 20_000 })
      .toMatch(new RegExp(`^${waiting}.* refs/infinitary/waiting/\\S+$`));
    expect(git("branch", "--contains", waiting)).toBe("");
    github.setChecks(RUNNING.map((check) => ({ ...check })));
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
    await focusOn(at("start-now"));
    await pressKey(at("start-now"), "Enter");
    await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
    const branch = github.pulls()[0]?.branch as string;
    expect(git("rev-parse", `refs/heads/${branch}`)).toBe(waiting);
    expect(git("log", "--reverse", "--format=%s", `main..${branch}`).split("\n")).toEqual([
      CHANGES.parser,
      CHANGES.export,
      CHANGES.legend,
    ]);
    // Neither is lost: the batch says it left both out, and each is still being rebuilt
    // (docs/forge.md, "Batches form on time").
    await expect
      .poll(() => record()?.leftOut.map(({ taskId }) => taskId), { timeout: 20_000 })
      .toEqual(["t-colors", "t-order"]);
    expect(record()?.rebuilds?.map(({ taskId }) => taskId)).toEqual(["t-colors", "t-order"]);
    await expect(body.locator("[data-batches-open]")).toBeVisible();
    if (evidence) await regionShot(panel, join(evidence, "batches-panel-started-after.png"));
  } finally {
    await launched.close();
    await github.close();
  }
});

/**
 * The ask "why the 7 not checked stay not checked for a long time?": each waiting change shows its
 * own result as its own try ends, not once every waiting change was tried.
 *
 * - Promised result: while git holds one change's try, the ones tried before it show their results
 *   and that one reads as being tried now; a clash names the change ahead, then reads as rebuilding.
 * - Data: the project above, with git waiting inside the merge of each clashing change until the
 *   test lets it go on, so each step stands still to be read.
 * - Completion signal: the counts line's and the details card's own words.
 * - Platform prerequisites and shared resources: as above.
 */
test("each waiting change shows its own result as its try ends, while the next is still tried", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys, letTry } = await launchChecking({
    paused: true,
    clashing: true,
    held: true,
  });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details").locator(
      "[data-batches-details-line]",
    );
    const counts = panelBody(page, PANEL).locator("[data-batches-line-practice]");
    const says = async (step: string, parts: string[], rows: Record<string, string>) => {
      await expect(counts).toHaveText(parts.join(" · "), { timeout: 30_000 });
      for (const [title, state] of Object.entries(rows))
        await expect(details.getByRole("row").filter({ hasText: title })).toContainText(state);
      if (!evidence) return;
      await regionShot(panel, join(evidence, `panel-${step}-after.png`));
      await regionShot(details, join(evidence, `details-${step}-after.png`));
    };
    const fits = words.batchesPanelPracticeFits({ count: 3 });

    await says(
      "trying",
      [
        fits,
        words.batchesPanelPracticeTrying({ count: 1 }),
        words.batchesPanelPracticeUnchecked({ count: 1 }),
      ],
      {
        [CHANGES.legend]: words.batchesPanelChangeFits(),
        [CLASHING.colors]: words.batchesPanelChangeTrying(),
        [CLASHING.order]: words.batchesPanelChangeUnchecked(),
      },
    );

    letTry("colors");
    await says(
      "clash",
      [
        fits,
        words.batchesPanelPracticeClashesKey({ count: 1, key: keys.legend }),
        words.batchesPanelPracticeTrying({ count: 1 }),
      ],
      {
        [CLASHING.colors]: words.batchesPanelChangeClashesKey({ key: keys.legend }),
        [CLASHING.order]: words.batchesPanelChangeTrying(),
      },
    );
    if (evidence)
      await heroShot(launched.app, page, { region: panel, name: "batches-own-fit-result" });

    letTry("order");
    const rebuilding = words.batchesPanelChangeRebuildingAhead({ key: keys.legend });
    await says("rebuilding", [fits, words.batchesPanelPracticeRebuilding({ count: 2 })], {
      [CLASHING.colors]: rebuilding,
      [CLASHING.order]: rebuilding,
    });
  } finally {
    await launched.close();
    await github.close();
  }
});
