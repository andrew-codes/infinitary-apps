import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { toldRebuild } from "../../src/core/batches/line";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { loadRunWords } from "../../src/shared/load";
import { scratchDir } from "../helpers/scratchDirs";
import { standingApproval } from "../helpers/settleHarness";
import { seedDelivery } from "../helpers/taskDelivery";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { homeSchedulerOn } from "./placementMemory";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { expandDock, expectRecordBody, pressRow, recordCard } from "./rails";
import { LOAD_RUN_MARKER, LOAD_RUN_READY, LOAD_RUN_RELEASE, loadRun } from "./scenarios/loadRun";

const REPO = "repo-meterlab";
const APPROVED = "a".repeat(40);
const AHEAD = { taskId: "t-ahead", branch: "inf/ahead", head: "b".repeat(40) };
/** Each task's own priority, in the order their runs ask for a place. */
const TASKS = {
  holder: { title: "Build the meter app", priority: 2 },
  normal: { title: "Run the parser suite", priority: 2 },
  high: { title: "Install the chart tools", priority: 1 },
  rebuild: { title: "Round the axis ticks", priority: 2 },
  urgent: { title: "Repair the held batch", priority: 0 },
} as const;
type Name = keyof typeof TASKS;
const NAMES = Object.keys(TASKS) as Name[];

/**
 * INF-19640's approved plan, part rebuild-first-in-line: an approved change's rebuild starts
 * after urgent heavy runs and before high ones, and the line's words say why.
 *
 * - Promised result: with one owed rebuild and urgent, high and normal runs waiting, the runs
 *   start urgent, rebuild, high, normal, though the rebuild's task is normal and asked after both.
 * - Data: a project whose held open batch left one approved change out for a clash with a change it
 *   carries, and whose saved record told that change's crewmate to rebuild it on the batch's
 *   version (`toldRebuild`), the tell alone ranking it; the real channel, native wrapper and programs. The free space stand-in
 *   (`INFINITARY_DISK_FREE_GIB`, docs/e2e-contracts.md) reads 6 GiB, where the line runs one
 *   program at a time, so each start is the line's own next pick.
 * - Completion signal: each program's ready file and the line's own run facts.
 * - Platform prerequisites: hermetic Electron on macOS/Linux and Bash.
 * - Shared resources: none; its own userData, HOME, working folders and GitHub stand-in.
 */
test("an approved change's rebuild starts after an urgent run and before high and normal ones", async () => {
  test.setTimeout(3 * 60_000);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const userDataDir = scratchDir("infinitary-rebuild-first-");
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
  const work = (name: Name) => join(userDataDir, "worktrees", `t-${name}`);
  const keys = {} as Record<Name, string>;
  for (const name of NAMES) {
    mkdirSync(work(name), { recursive: true });
    keys[name] = seedTask(tasks, {
      id: `t-${name}`,
      title: TASKS[name].title,
      repoId: REPO,
      repoDir,
      branch: `inf/${name}`,
      status: "idle",
      worktreeDir: work(name),
    }).key;
    tasks.updateFields(`t-${name}`, { priority: TASKS[name].priority }, "host");
  }
  const approval = standingApproval({ approvedHead: APPROVED });
  seedDelivery(tasks, "t-rebuild", {
    mergeAuthorization: {
      ...approval,
      target: {
        repoId: REPO,
        host: "github.com",
        owner: "o",
        name: "meterlab",
        branch: "inf/rebuild",
        delivery: "direct-pr",
        method: "squash",
      },
      waiting: { on: "conflict", head: APPROVED, at: Date.now() },
    },
  });
  seedTask(tasks, {
    id: AHEAD.taskId,
    title: "Draw the axis grid",
    repoId: REPO,
    repoDir,
    branch: AHEAD.branch,
    status: "idle",
    worktreeDir: scratchDir("infinitary-rebuild-ahead-"),
  });
  const at = Date.now() - 60_000;
  const version = "c".repeat(40);
  const told = toldRebuild(
    {
      line: [],
      receipts: [],
      open: {
        branch: "infinitary-batch/1",
        base: "0".repeat(40),
        head: version,
        since: at,
        number: 31,
        url: "https://github.com/o/meterlab/pull/31",
        members: [{ ...AHEAD, title: "Draw the axis grid", body: "", at, commit: version }],
        hold: { reason: "checks", head: version, checks: ["unit-tests"], at },
        holds: 1,
      },
      leftOut: [
        {
          taskId: "t-rebuild",
          head: APPROVED,
          reason: "it clashes with an approved change ahead of it",
          at,
          ahead: AHEAD.taskId,
        },
      ],
    },
    { taskId: "t-rebuild", head: APPROVED },
    at,
  );
  new RepoRegistry(db, userDataDir).recordBatch(REPO, told.record);
  db.close();

  const launched = await launchApp({
    userDataDir,
    scenarios: [loadRun],
    withMockProvider: true,
    env: { ...github.env, INFINITARY_DISK_FREE_GIB: "6" },
  });
  const { page } = launched;
  const home = async () => {
    const view = await page.evaluate(() =>
      window.infinitary.plugins.read("computers.resources", {}),
    );
    return view.computers.find((computer) => computer.computerId === null);
  };
  const run = async (name: Name) =>
    (await home())?.load?.runs.find((held) => held.taskId === `t-${name}`);
  const waiting = async () =>
    ((await home())?.load?.runs ?? [])
      .filter((held) => held.state === "waiting")
      .sort((a, b) => a.ahead - b.ahead)
      .map((held) => held.taskId);
  const started = (name: Name) => existsSync(join(work(name), LOAD_RUN_READY));
  const release = (name: Name) => writeFileSync(join(work(name), LOAD_RUN_RELEASE), "done");
  try {
    await homeSchedulerOn(page);
    // The line holds nothing before its first disk reading.
    await expect
      .poll(
        async () => {
          const reading = (await home())?.reading;
          return reading?.status === "fresh"
            ? reading.observation.disk?.volumes[0]?.freeBytes
            : undefined;
        },
        { timeout: 30_000 },
      )
      .toBe(6 * 1024 ** 3);

    await test.step("each task's run asks for a place, the rebuild's after the normal and high ones", async () => {
      for (const name of NAMES) {
        await page.evaluate(([id, words]) => window.infinitary.task.steer(id, words), [
          `t-${name}`,
          LOAD_RUN_MARKER,
        ] as const);
        await expect
          .poll(async () => (await run(name))?.state, { timeout: 30_000 })
          .toBe(name === "holder" ? "running" : "waiting");
      }
      await expect.poll(waiting).toEqual(["t-urgent", "t-rebuild", "t-high", "t-normal"]);
    });

    await test.step("the task's record says why its run goes ahead", async () => {
      const held = await run("rebuild");
      if (!held) throw new Error("The rebuild's run is not in the line");
      expect(held).toMatchObject({ state: "waiting", ahead: 1, rebuild: true });
      expect((await run("high"))?.rebuild).toBeUndefined();
      await expandDock(page, "now");
      await pressRow(page, keys.rebuild);
      await expectRecordBody(page);
      const row = recordCard(page).locator("[data-task-load]");
      await expect(row).toContainText(m.uiTaskResourceRunRebuild());
      await expect(row).toHaveText(loadRunWords(held, HERE.this));
      if (evidence) {
        await regionShot(recordCard(page), join(evidence, "rebuild-run-row.png"));
        await heroShot(launched.app, page, {
          region: recordCard(page),
          name: "approved-rebuild-first-in-line",
          dir: evidence,
        });
      }
    });

    await test.step("as each run ends, the next starts: urgent, the rebuild, high, normal", async () => {
      const order: Name[] = ["holder", "urgent", "rebuild", "high", "normal"];
      for (const [at, name] of order.entries()) {
        await expect.poll(() => started(name), { timeout: 30_000 }).toBe(true);
        expect(order.slice(at + 1).filter(started)).toEqual([]);
        release(name);
      }
      const journal = readFileSync(join(userDataDir, "load", "journal.jsonl"), "utf8");
      if (evidence) writeFileSync(join(evidence, "rebuild-line-journal.txt"), journal);
      expect(
        journal
          .trim()
          .split("\n")
          .map((entry) => JSON.parse(entry) as { event: string; taskId?: string })
          .filter((entry) => entry.event === "admit")
          .map((entry) => entry.taskId),
      ).toEqual(order.map((name) => `t-${name}`));
    });
  } finally {
    for (const name of NAMES) release(name);
    await launched.close();
    await github.close();
  }
});
