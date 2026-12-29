import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import * as words from "../../resources/runbooks/batches/panel/messages.generated";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import type { BatchRecord } from "../../src/shared/batches";
import { panelCommandId } from "../../src/shared/keyboard";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { batchesPanel, PANEL, REPO } from "./batchPanelFixtures";
import { panelBody } from "./frames";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { shownPanelCardBody } from "./panelCards";
import { heroShot, regionShot, windowShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { nowRow, openGroup, recordCard } from "./rails";
import { minimizeForLegacyView, shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * The changes the Batches panel lists as left out of their batch (docs/forge.md,
 * "The Batches panel"), each with its next step and who has it.
 *
 * - Promised result: each left-out row ends with its next step and leads with its
 *   task's mark; rest or focus on it, and Show your batches, say why it was left
 *   out; Enter on one that needs the captain brings its card forward, and on
 *   another opens its task.
 * - Data: a batched project whose saved record leaves out five changes with no
 *   batch open, each change's task seeded with the fact that names its next step.
 * - Completion signal: the rows and their labels as drawn, the merge card shown,
 *   the task record card, and the details card's rows.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */

/** The left-out changes of `launchLeftOut`, one for each fact that names a next step. */
const LEFT_OUT = {
  merge: {
    title: "fix(parser): read dates with a time zone",
    reason: "it no longer combines with the default branch as it is now",
  },
  review: {
    title: "feat(export): add a CSV export",
    reason: "it no longer combines with the default branch as it is now",
  },
  rejoins: {
    title: "fix(chart): round the axis ticks",
    reason:
      "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  },
  checks: {
    title: "feat(chart): draw a legend for each series",
    reason:
      "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  },
  idle: {
    title: "docs(readme): explain the CSV export",
    reason: "it changes nothing on the default branch as it is now",
  },
} as const;
type LeftOutChange = keyof typeof LEFT_OUT;
const LEFT_OUT_HEAD = (n: number) => String(n).repeat(40);

/**
 * A batched project whose saved record leaves out five changes and holds no
 * open batch, each change's task seeded with the fact that names its next
 * step: a merge card up, an open review of it, the captain's approval kept
 * at a newer version whose checks run, the app watching the runs its idle
 * crewmate asked for, and an idle crewmate with nothing watched.
 */
async function launchLeftOut() {
  const userDataDir = scratchDir("infinitary-batch-left-out-");
  const { repoDir } = seedRepo(userDataDir);
  const github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);
  const now = Date.now();
  const keys = {} as Record<LeftOutChange | "reviewer", string>;
  const ids = Object.keys(LEFT_OUT) as LeftOutChange[];
  const workingCopy = (id: LeftOutChange) => {
    const dir = join(userDataDir, "worktrees", `t-${id}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  for (const id of ids)
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: LEFT_OUT[id].title,
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
      // A crewmate that still has its change keeps its working copy; without one the app puts
      // the task back to open at launch, and an open task's board row carries no watched runs.
      ...(id === "checks" || id === "idle" ? { worktreeDir: workingCopy(id) } : {}),
    }).key;
  // Its crewmate brought it up to date and put up a new merge card.
  cards.upsert({
    id: "card-merge",
    taskId: "t-merge",
    author: "crewmate",
    title: "Read dates with a time zone",
    meta: "crewmate",
    body: "<p>The parser reads dates with a time zone.</p>",
    priority: 0,
    actions: [{ id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } }],
    status: "ready",
    createdAt: now - 5 * 60_000,
  });
  // The host's review of its new version is open.
  keys.reviewer = seedTask(tasks, {
    id: "t-reviewer",
    title: "Review: add a CSV export",
    parentId: "t-review",
    shape: { kind: "review", kind_source: "host:review" },
    repoId: REPO,
    repoDir,
    status: "idle",
    startPolicy: "on-request",
  }).key;
  // The captain's approval carries to its rebuilt version, whose checks run.
  seedDelivery(tasks, "t-rejoins", {
    mergeAuthorization: {
      version: 1,
      id: "approval-rejoins",
      generation: 1,
      issuer: "captain",
      at: now - 60 * 60_000,
      card: { id: "card-rejoins", offerId: "offer-rejoins", actionId: "merge" },
      target: {
        repoId: REPO,
        host: "github.com",
        owner: "o",
        name: "meterlab",
        branch: "inf/rejoins",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: LEFT_OUT_HEAD(3),
      lineage: [
        {
          generation: 1,
          fromHead: LEFT_OUT_HEAD(3),
          toHead: LEFT_OUT_HEAD(7),
          newBase: "0".repeat(40),
          impact: "none",
          changedPaths: [],
          evidence:
            "Brought up to date with the default branch; the approved behavior is unchanged.",
          validation: "pnpm check:changed",
          at: now - 10 * 60_000,
        },
      ],
      proceedWithOpen: false,
      status: "standing",
      waiting: { on: "checks", head: LEFT_OUT_HEAD(7), at: now - 5 * 60_000 },
    },
  });
  // Its approval ended with its rebuild, and the app watches the journey and phone runs its
  // crewmate asked for on the new version; the next read is past the journey's end.
  seedDelivery(tasks, "t-checks", {
    headSha: LEFT_OUT_HEAD(8),
    runWatches: [
      {
        runId: 41,
        name: "journeys",
        attempt: 1,
        since: now - 20 * 60_000,
        nextAt: now + 60 * 60_000,
      },
      { runId: 42, name: "phone", attempt: 1, since: now - 20 * 60_000, nextAt: now + 60 * 60_000 },
    ],
  });
  const record: BatchRecord = {
    line: [],
    receipts: [],
    leftOut: ids.map((id, index) => ({
      taskId: `t-${id}`,
      head: LEFT_OUT_HEAD(index + 1),
      reason: LEFT_OUT[id].reason,
      at: now - 30 * 60_000,
    })),
  };
  new RepoRegistry(db, userDataDir).recordBatch(REPO, record);
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys };
}

// The captain's ask that the labels on the right say "what are we doing about each of these
// rows", and the approved plan's answers: the reason on rest or focus and in Show your batches,
// and a row that needs the captain brings its card forward.
test("each left-out row says its next step and who has it, and one that needs you brings its card forward", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const { launched, github, keys } = await launchLeftOut();
  const { app, page } = launched;
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    const body = panelBody(page, PANEL);
    if (evidence) await regionShot(panel, join(evidence, "batches-panel-left-out-collapsed.png"));
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const row = (id: LeftOutChange) => body.locator(`[data-batches-left-out="t-${id}"]`);
    await expect(row("idle")).toBeVisible();
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-left-out.png"));
      await heroShot(app, page, { region: panel, name: "batch-left-out-next-step" });
    }

    await test.step("each row ends with its next step, bright where it needs you", async () => {
      // A crewmate that still has its change is named with what it does: waiting on the runs
      // the app watches for it, or idle with its task open; no one only once its task closed.
      const said: Record<LeftOutChange, [string, string]> = {
        merge: [words.batchesPanelNextMerge(), "merge"],
        review: [words.batchesPanelNextReview(), "review"],
        rejoins: [words.batchesPanelNextRejoins(), "rejoins"],
        checks: [words.batchesPanelNextChecks(), "checks"],
        idle: [words.batchesPanelNextIdle(), "idle"],
      };
      for (const id of Object.keys(said) as LeftOutChange[]) {
        const next = row(id).locator("[data-batches-next]");
        await expect(next).toHaveText(said[id][0]);
        await expect(next).toHaveAttribute("data-batches-next", said[id][1]);
      }
      // Only a step that needs you, or that no one has, asks for attention.
      await expect(row("merge").locator("[data-batches-next]")).toHaveAttribute(
        "data-batches-next-attention",
        "true",
      );
      for (const id of ["review", "rejoins", "checks", "idle"] as const)
        await expect(row(id).locator("[data-batches-next]")).toHaveAttribute(
          "data-batches-next-attention",
          "false",
        );
      // The reason left the row for its rest label, which its name carries too.
      await expect(row("review")).not.toContainText(LEFT_OUT.review.reason);
      await expect(
        row("review").getByRole("button", {
          name: `${keys.review} · ${words.batchesPanelLeftOut()} · ${words.batchesPanelNextReview()} · ${words.batchesPanelNextReviewSentence({ key: keys.reviewer })} ${words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.review.reason })}`,
        }),
      ).toBeVisible();
    });

    // The captain's ask that each left-out row's dot be drawn as the Tasks panel draws its task.
    await test.step("each row leads with its task's mark, as the Tasks panel draws it", async () => {
      const markOf = (mark: Locator) =>
        mark.evaluate(
          (element) =>
            `${element.getAttribute("data-task-mark")}${element.hasAttribute("data-task-wait") ? `:${element.getAttribute("data-task-wait")}` : ""}`,
        );
      await openGroup(page, "backlog");
      for (const id of Object.keys(LEFT_OUT) as LeftOutChange[]) {
        const drawn = nowRow(page, keys[id]).locator("[data-task-mark]");
        await expect(drawn).toBeVisible();
        const mark = row(id).locator("[data-task-mark]");
        await expect(mark).toBeVisible();
        // Batches' mark, then the Tasks panel's, equal once both read the same board.
        await expect
          .poll(async () => `${await markOf(mark)} = ${await markOf(drawn)}`)
          .toMatch(/^(\S+) = \1$/);
      }
      // The crewmate waiting on the runs the app watches, and the idle one.
      await expect(row("checks").locator("[data-task-mark]")).toHaveAttribute(
        "data-task-wait",
        "checks",
      );
      await expect(row("idle").locator("[data-task-mark]")).toHaveAttribute(
        "data-task-mark",
        "idle",
      );
    });

    await test.step("resting on a row, or focus on it, shows its next step and why it was left out", async () => {
      const button = row("review").locator("button");
      const said = `${words.batchesPanelNextReviewSentence({ key: keys.reviewer })} ${words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.review.reason })}`;
      // The pointer's rest draws the label inside the panel, beside the task's summary.
      // e2e-frame-actions: native -- This journey proves a real pointer's rest shows the row's label.
      await button.hover();
      await expect(body.locator("[data-icon-label]")).toHaveText(said);
      if (evidence) await windowShot(page, join(evidence, "batches-panel-left-out-rest.png"));
      await page.mouse.move(0, 0);
      await focusOn(button);
      await expect(body.locator("[data-icon-label]")).toHaveText(said);
    });

    await test.step("Enter on a row that needs you brings its card forward; another opens its task", async () => {
      await minimizeForLegacyView(page, "Read dates with a time zone");
      const merge = row("merge").locator("button");
      await focusOn(merge);
      await pressKey(merge, "Enter");
      await expect(shownCard(page, "Read dates with a time zone")).toBeVisible();
      await expect(recordCard(page)).toHaveCount(0);
      const idle = row("idle").locator("button");
      await focusOn(idle);
      await pressKey(idle, "Enter");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "t-idle");
    });

    await test.step("Show your batches gives each change its next step, then why it was left out", async () => {
      await runFromSearch(app, page, panelCommandId(PANEL, "open"));
      const card = shownPanelCardBody(page, PANEL, "details");
      const group = card.locator("[data-batches-details-left-out]");
      await expect(group.locator('[data-batches-details-next="t-rejoins"]')).toHaveText(
        words.batchesPanelNextRejoinsSentence(),
      );
      await expect(group.locator('[data-batches-details-why="t-rejoins"]')).toHaveText(
        words.batchesPanelLeftOutBecause({ reason: LEFT_OUT.rejoins.reason }),
      );
      if (evidence) await regionShot(group, join(evidence, "batches-details-left-out.png"));
    });
  } finally {
    await launched.close();
    await github.close();
  }
});
