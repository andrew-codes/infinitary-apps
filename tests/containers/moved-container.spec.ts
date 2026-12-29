import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { RUNS_ON_THIS_MAC } from "../../src/shared/repos";
import { launchApp } from "../e2e/launch";
import { SPAWN_PROMPT_MARKER } from "../e2e/mockProvider";
import { promptInput } from "../e2e/prompt";
import { pressRow, recordBar, taskKey } from "../e2e/rails";
import { endRunWork, ME, RUN_START_TIMEOUT_MS, user, work } from "../e2e/runWork";
import { pressKey, runFromSearch } from "../e2e/windowKeys";
import { grokModels, seedGrokKey, seedGrokQuota } from "../e2e/workComputerSecrets";
import { scratchDir } from "../helpers/scratchDirs";
import { MARK, MOVING_TITLE, markStop, movingCrew } from "./containerCrew";
import { containers, RUNTIME, readInside, runtimeEnv, startBystander } from "./runtime";

/**
 * A task in a container moves to another computer and back, then closes
 * (docs/worker-environments.md, "Its life"; INF-18976's goal: "Close runs the
 * task's stops inside, then destroys only its own container", on "the home and
 * every computer that runs work"). Each stop looks for a mark that only its
 * own container holds, so one run on the computer, or in another container,
 * fails and says so on the task's timeline. Both computers are the built app,
 * each its own process; the model is a stand-in.
 */

test.afterEach(endRunWork);

const COMPUTER = "Mac mini";

/** The task as its record has it: where it runs, and what its timeline says. */
const recordOf = (page: Page, key: string) =>
  page.evaluate(async (key) => {
    const { tasks } = await window.infinitary.tasks.board();
    const task = tasks.find((one) => one.key === key);
    if (!task) throw new Error(`No task ${key}`);
    const { events } = await window.infinitary.tasks.detail(task.id);
    return {
      id: task.id,
      on: task.executionDeviceId ?? null,
      moving: task.computerMove !== undefined,
      movable: task.movable === true,
      refused: task.startNotice?.reason,
      lines: events.map((event) => event.text),
    };
  }, key);

test("a task's container and its stops end on each computer it leaves, and at its close", async () => {
  test.setTimeout(8 * 60_000);
  const userDataDir = scratchDir("infinitary-moved-container-");
  seedGrokKey(userDataDir);
  const bystander = `infinitary-moved-bystander-${process.pid}`;
  const removeBystander = startBystander(bystander);
  const before = containers();
  const kept = new Set<string>();
  const reached = runtimeEnv();
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [movingCrew(kept)],
    modelsJson: grokModels,
    userDataDir,
    env: { ...reached, ...seedGrokQuota(userDataDir) },
  });
  try {
    const { app, page, mockProvider } = launched;
    if (!mockProvider) throw new Error("The stand-in provider did not start.");
    const there = user();
    seedGrokKey(there.dataDir);
    mkdirSync(join(there.dataDir, "pi-base"), { recursive: true });
    writeFileSync(join(there.dataDir, "pi-base", "models.json"), grokModels(mockProvider.port));
    const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
    const joined = await joinHome({
      text: invite.link,
      dataDir: there.dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: COMPUTER, user: { name: "builder", uid: ME.uid + 1 } },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    const { deviceId } = joined.grant;
    const running = work(["run"], { ...there.env, ...reached });
    await expect
      .poll(() => running.lines().join("\n"), { timeout: RUN_START_TIMEOUT_MS })
      .toContain("is in reach.");

    await page.evaluate(async (runsIn) => {
      const { repo } = await window.infinitary.repos.setup({ kind: "init", name: "website" });
      await window.infinitary.repos.configure(repo.id, { runsIn });
      await window.infinitary.devices.runsOn(repo.id, null);
    }, RUNTIME);
    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${MOVING_TITLE}`);
    await input.press("Enter");
    const key = await taskKey(page, MOVING_TITLE);

    /** The one container the task has now, once its crewmate there rests with its stop kept. */
    const settled = async (on: string | null, left?: string) => {
      const mine = () => containers().filter((name) => !before.includes(name) && name !== left);
      await expect
        .poll(
          async () => {
            const task = await recordOf(page, key);
            return [task.refused, task.on, task.moving, task.movable, mine().length];
          },
          { timeout: 2 * 60_000 },
        )
        .toEqual([undefined, on, false, true, 1]);
      const [name = ""] = mine();
      if (left) await expect.poll(containers, { timeout: 60_000 }).not.toContain(left);
      let mark = "";
      // The container is there before the crewmate's first command writes its mark.
      await expect(() => {
        mark = readInside(name, MARK);
        expect(kept.has(mark)).toBe(true);
      }).toPass({ timeout: 60_000 });
      return { name, mark };
    };
    const move = (to: string) =>
      page.evaluate(
        async ({ key, to }) => {
          const { tasks } = await window.infinitary.tasks.board();
          const id = tasks.find((task) => task.key === key)?.id ?? "";
          return window.infinitary.task.move(id, to);
        },
        { key, to },
      );
    const ran = (mark: string) => expect.stringContaining(`stop "${markStop(mark)}" ran`);

    const first = await settled(null);

    const second =
      await test.step("moved, it leaves no container here, and its stop ran in that one", async () => {
        await move(deviceId);
        const now = await settled(deviceId, first.name);
        expect(now.mark).not.toBe(first.mark);
        expect((await recordOf(page, key)).lines).toContainEqual(ran(first.mark));
        return now;
      });

    const third = await test.step("moved back, it leaves none there", async () => {
      await move(RUNS_ON_THIS_MAC);
      const now = await settled(null, second.name);
      expect([first.mark, second.mark]).not.toContain(now.mark);
      await expect
        .poll(async () => (await recordOf(page, key)).lines)
        .toContainEqual(ran(second.mark));
      return now;
    });

    await test.step("closed, its last stop ran inside too, and every other container stays", async () => {
      await pressRow(page, key);
      await runFromSearch(app, page, "task.close-done");
      await pressKey(recordBar(page).locator("[data-record-close-done-confirm]"), "Enter");
      await expect.poll(containers, { timeout: 90_000 }).toEqual(before);
      expect(before).toContain(bystander);
      const { lines } = await recordOf(page, key);
      expect(lines).toContainEqual(ran(third.mark));
      expect(lines.filter((line) => /stop "server .*(failed|time)/.test(line))).toEqual([]);
      expect(existsSync(MARK)).toBe(false);
    });
  } finally {
    await launched.close();
    removeBystander();
  }
});
