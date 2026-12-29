import { expect, test } from "@playwright/test";
import { CHECK_REFRESH_MS } from "../../src/core/orchestrator/checkWatch";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { TaskService } from "../../src/core/tasks/taskService";
import { onStage } from "../../src/shared/cards";
import { MERGE_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { hostRepo, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  ownBatch,
  ownBatchFitted,
  ownBatchGoal,
  ownBatchPrompt,
  ownBatchTask,
  ownBatchTitle,
} from "./scenarios/ownBatch";
import { completionAction, showCard } from "./stack";
import { pressKey } from "./windowKeys";

const PASSED = [{ name: "unit-tests", status: "completed", conclusion: "success" }];
const RUNNING = [{ name: "unit-tests", status: "in_progress", conclusion: null }];
const REPO = "repo-meterlab";
const ORIGIN = "https://github.com/o/meterlab.git";

/**
 * The captain's ask on the Batches panel's "7 not checked yet", "why we don't check and try to get
 * them fit into the batch?", as INF-19268's approved plan answers it in "Fit before checks": "A
 * change you approve while its own checks still run is tried at once, and so is a rebuilt version.
 * It joins the tip only once its checks pass."
 *
 * - Promised result: of two changes approved while their own checks run, the one that clashes with
 *   a waiting change has its crewmate told while they still run, and the one that fits stays out of
 *   the line and of the batch that forms, then goes in line once its checks pass.
 * - Data: four crewmates' real commits, two of them writing one file; real git for the combine and
 *   the push, and a stand-in GitHub that serves each pushed commit's checks.
 * - Completion signal: the project's saved batch record, the batch branches' commits and the
 *   requests the provider received.
 * - Platform prerequisites: desktop Electron and local git.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */
test("a change approved while its own checks run hears of a clash at once and goes in no batch before they pass", async () => {
  test.setTimeout(5 * 60_000);
  const userDataDir = scratchDir("infinitary-fit-before-checks-");
  const { repoDir } = seedRepo(userDataDir);
  const github = await startGitHubStub();
  const hosted = hostRepo(github, repoDir, ORIGIN);
  github.setChecks(PASSED);
  github.setOpenedChecks(RUNNING);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: ORIGIN,
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db });

  const changes = ["dates", "legend", "tint", "export"] as const;
  type Change = (typeof changes)[number];
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [ownBatch],
    userDataDir,
    env: { ...github.env, ...SHORT_TICK },
  });
  try {
    const { page } = launched;
    const batch = async () =>
      (await page.evaluate(() => window.infinitary.repos.list())).find((repo) => repo.id === REPO)
        ?.batch;
    const cardTitles = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title);
    const input = promptInput(page);
    await input.fill(ownBatchPrompt("meterlab", changes));
    await input.press("Enter");
    // INF-21168: the list holds a card before its crewmate's close-out puts it on the stage
    // (docs/card-threads.md, "When a card reaches the stage"), and showCard pages the stage.
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.infinitary.cards.list()))
            .filter(onStage)
            .map((card) => card.title)
            .sort(),
        { timeout: 120_000 },
      )
      .toEqual(changes.map(ownBatchTitle).sort());
    const board = (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
    const idOf = (change: Change) =>
      board.find((task) => task.title === ownBatchTask("meterlab", change))?.id ?? "";
    const headOf = (change: Change) => {
      const branch = readSavedData(userDataDir, (saved) =>
        new TaskStore(saved).get(idOf(change)),
      )?.branch;
      return hosted("rev-parse", `refs/heads/${branch}`);
    };
    const approve = async (change: Change) => {
      const title = ownBatchTitle(change);
      await showCard(page, title);
      await pressKey(await completionAction(page, title), "Enter");
      await expect.poll(cardTitles, { timeout: 20_000 }).not.toContain(title);
    };
    const inLine = async () => (await batch())?.line.map(({ title }) => title);
    const carried = (pull: number) =>
      hosted("log", "--reverse", "--format=%s", `main..${github.pulls()[pull]?.branch}`).split(
        "\n",
      );

    // One batch runs its checks, and one change that fits waits for the next.
    await approve("dates");
    await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
    await approve("legend");
    await expect
      .poll(async () => ownBatchFitted(await batch()), { timeout: 30_000 })
      .toEqual([ownBatchTitle("legend")]);

    // Two more are approved while their own checks run again.
    // The host reads a change's checks on the first tick after its crewmate's turn, then again once
    // that reading is a refresh interval old: its card offers the merge the new reading allows.
    const early = ["tint", "export"] as const;
    const saved = (change: Change) =>
      readSavedData(userDataDir, (data) => new TaskStore(data).get(idOf(change)));
    for (const change of early)
      await expect
        .poll(
          () => {
            const task = saved(change);
            return task?.idleSince != null && (task.delivery?.ciAt ?? 0) >= task.idleSince;
          },
          { timeout: 30_000 },
        )
        .toBe(true);
    for (const change of early) github.setCommitChecks(headOf(change), RUNNING);
    // e2e-writer-ok: the journey ages the green reading by a refresh interval, the way waiting would
    for (const change of early)
      seedDelivery(tasks, idOf(change), { ciAt: Date.now() - CHECK_REFRESH_MS });
    const offers = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).map(
        (card) => card.actions.find((action) => action.effect?.kind === "merge")?.label,
      );
    await expect
      .poll(offers, { timeout: 60_000 })
      .toEqual([MERGE_WORDS.whenChecksPass, MERGE_WORDS.whenChecksPass]);
    await approve("export");
    await approve("tint");
    await expect
      .poll(async () => (await batch())?.rebuilds?.map(({ taskId, head }) => [taskId, head]), {
        timeout: 30_000,
      })
      .toEqual([[idOf("tint"), headOf("tint")]]);
    // The version it is told to rebuild on carries the batch and the line, not the other early one.
    const told = (await batch())?.rebuilds?.[0];
    expect(told?.members.map(({ taskId }) => taskId)).toEqual([idOf("dates"), idOf("legend")]);
    expect(hosted("ls-tree", "--name-only", told?.on ?? "").split("\n")).not.toContain(
      "export.txt",
    );
    expect(await inLine()).toEqual([ownBatchTitle("legend")]);
    const heard = () =>
      (launched.mockProvider?.requestBodies() ?? [])
        .map((body) => providerMessages(body))
        .filter((messages) =>
          messages[0]?.text.split("\n").includes(`Goal: ${ownBatchGoal("tint")}`),
        )
        .flat()
        .find(({ text }) =>
          text.includes(
            `Your change at ${headOf("tint")} is approved and its own checks still run`,
          ),
        )?.text;
    await expect.poll(heard, { timeout: 60_000 }).toContain(`git fetch origin ${told?.branch}`);
    await test.info().attach("the clash its crewmate hears", {
      body: heard() ?? "",
      contentType: "text/plain",
    });

    // The next batch forms while those checks run: the change that fits is not in it.
    github.setPullChecks(100, PASSED);
    await expect.poll(() => github.pulls().length, { timeout: 60_000 }).toBe(2);
    expect(carried(1)).toEqual([ownBatchTitle("legend")]);
    expect(await inLine()).toEqual([]);

    // Its checks pass: it goes in line, and in the batch after.
    github.setCommitChecks(headOf("export"), PASSED);
    await expect
      .poll(async () => ownBatchFitted(await batch()), { timeout: 60_000 })
      .toEqual([ownBatchTitle("export")]);
    github.setPullChecks(101, PASSED);
    await expect.poll(() => github.pulls().length, { timeout: 60_000 }).toBe(3);
    expect(carried(2)).toEqual([ownBatchTitle("export")]);
  } finally {
    await launched.close();
    await github.close();
    db.close();
  }
});
