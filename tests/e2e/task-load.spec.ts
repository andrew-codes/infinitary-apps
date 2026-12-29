import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { loadRunWords } from "../../src/shared/load";
import { taskResourceWords } from "../../src/shared/resources";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { failHomeReading, homeSchedulerOn } from "./placementMemory";
import { promptInput } from "./prompt";
import { expandDock, expectRecordBody, pressRow, recordCard, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import {
  LOAD_RUN_DEMAND,
  LOAD_RUN_MARKER,
  LOAD_RUN_READY,
  LOAD_RUN_RELEASE,
  loadRun,
} from "./scenarios/loadRun";

/**
 * INF-1621 piece 2: a task shows its declared wait separately from measured Use,
 * then the actual wrapped program starts when fresh readings return and releases on exit.
 * Fixture: the real channel, native wrapper and a disposable Node program; the native
 * memory read deliberately fails, then the real adapter is restored (no invented reading).
 * Signal: actual load-view facts, task-record words, the program's ready file and group release.
 * Prerequisites: hermetic Electron on macOS/Linux, Bash and the native process reader.
 * Shared resources: none; the app's disposable data/HOME, keys and working folder only.
 */
test("a declared run waits visibly, starts after readings recover, and releases on natural exit", async () => {
  const app = await launchApp({ scenarios: [loadRun], withMockProvider: true });
  let work: string | undefined;
  try {
    const { page } = app;
    const restoreReading = await failHomeReading(app);
    await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${LOAD_RUN_MARKER}`);
    await promptInput(page).press("Enter");
    const key = await taskKey(page, LOAD_RUN_MARKER);
    const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (task) => task.key === key,
    );
    if (!task) throw new Error("Missing declared-run task");
    const ownRun = async () => {
      const view = await page.evaluate(() =>
        window.infinitary.plugins.read("computers.resources", {}),
      );
      return view.computers
        .find((computer) => computer.computerId === null)
        ?.load?.runs.find((run) => run.taskId === task.id);
    };
    await expect.poll(async () => (await ownRun())?.state).toBe("waiting");
    work = readSavedData(
      app.userDataDir,
      (db) =>
        (
          db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(task.id) as {
            dir: string;
          }
        ).dir,
    );
    if (!work) throw new Error("The load command has no prepared working folder");
    expect(existsSync(join(work, LOAD_RUN_READY))).toBe(false);
    const waiting = await ownRun();
    expect(waiting).toMatchObject({
      state: "waiting",
      reason: "unavailable",
      demand: LOAD_RUN_DEMAND,
    });
    if (!waiting) throw new Error("Missing waiting declaration");
    await expandDock(page, "now");
    await pressRow(page, key);
    await expectRecordBody(page);
    const row = recordCard(page).locator("[data-task-load]");
    await expect(row).toHaveText(loadRunWords(waiting, HERE.this));
    await expect(recordCard(page).locator("[data-task-resource-use]")).toHaveText(
      m.uiTaskResourceUseUnavailable(),
    );
    await restoreReading();
    await expect.poll(() => existsSync(join(work as string, LOAD_RUN_READY))).toBe(true);
    await expect.poll(async () => (await ownRun())?.state).toBe("running");
    const running = await ownRun();
    if (!running) throw new Error("Missing running declaration");
    await expect(row).toHaveText(loadRunWords(running, HERE.this));
    await expect
      .poll(async () => {
        const view = await page.evaluate(() =>
          window.infinitary.plugins.read("computers.resources", {}),
        );
        const home = view.computers.find((computer) => computer.computerId === null);
        const read = home?.reading.status === "fresh" ? home.reading.observation : undefined;
        const processes = read?.status === "sampled" ? read.processes : undefined;
        const share =
          processes?.status === "sampled" &&
          processes.tasks.find((share) => share.taskId === task.id);
        const use = await recordCard(page).locator("[data-task-resource-use]").textContent();
        return !!share && use === `${home?.label} · ${taskResourceWords(share)}`;
      })
      .toBe(true);
    writeFileSync(join(work, LOAD_RUN_RELEASE), "done");
    work = undefined;
    await expect.poll(ownRun).toBeUndefined();
    await expect(row).toHaveCount(0);
  } finally {
    if (work) writeFileSync(join(work, LOAD_RUN_RELEASE), "done");
    await app.close();
  }
});

/**
 * The captain's pick on the Dec 17 session audit, "Hold them only under 10 GiB, the pause
 * floor you chose", and for a disk that stays there: "Under 10 GiB, start one heavy run at a
 * time on that disk, never none". One task's declared run starts on such a disk; a second
 * task's run there waits for disk space, and its record says so with the free space.
 * Fixture: the real channel, native wrapper and disk watch; the development stand-in for
 * free space (`INFINITARY_DISK_FREE_GIB`, docs/e2e-contracts.md) reads 6 GiB.
 * Signal: the line's own run facts and the task record's Run words.
 * Shared resources: none; the app's disposable data/HOME, keys and working folders only.
 */
test("a second declared run waits for disk space while its disk reads under 10 GiB", async () => {
  const app = await launchApp({
    scenarios: [loadRun],
    withMockProvider: true,
    env: { INFINITARY_DISK_FREE_GIB: "6" },
  });
  const works: string[] = [];
  try {
    const { page } = app;
    await homeSchedulerOn(page);
    // The line holds nothing before its first disk reading, so tasks start once the
    // home has read its disk.
    await expect
      .poll(
        async () => {
          const view = await page.evaluate(() =>
            window.infinitary.plugins.read("computers.resources", {}),
          );
          const reading = view.computers.find((computer) => computer.computerId === null)?.reading;
          return reading?.status === "fresh"
            ? reading.observation.disk?.volumes[0]?.freeBytes
            : undefined;
        },
        { timeout: 30_000 },
      )
      .toBe(6 * 1024 ** 3);
    const start = async (title: string) => {
      await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await promptInput(page).press("Enter");
      const key = await taskKey(page, title);
      const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (task) => task.key === key,
      );
      if (!task) throw new Error("Missing declared-run task");
      const run = async () => {
        const view = await page.evaluate(() =>
          window.infinitary.plugins.read("computers.resources", {}),
        );
        return view.computers
          .find((computer) => computer.computerId === null)
          ?.load?.runs.find((run) => run.taskId === task.id);
      };
      await expect.poll(async () => (await run())?.state).toBeDefined();
      works.push(
        readSavedData(
          app.userDataDir,
          (db) =>
            (
              db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(task.id) as {
                dir: string;
              }
            ).dir,
        ),
      );
      return { key, run };
    };
    const first = await start(LOAD_RUN_MARKER);
    await expect.poll(async () => (await first.run())?.state).toBe("running");
    const second = await start(`${LOAD_RUN_MARKER} beside the first`);
    await expect.poll(async () => (await second.run())?.diskFreeBytes).toBe(6 * 1024 ** 3);
    const waiting = await second.run();
    expect(waiting).toMatchObject({ state: "waiting", demand: LOAD_RUN_DEMAND });
    if (!waiting) throw new Error("Missing waiting declaration");
    expect(existsSync(join(works[1] as string, LOAD_RUN_READY))).toBe(false);
    await expandDock(page, "now");
    await pressRow(page, second.key);
    await expectRecordBody(page);
    const row = recordCard(page).locator("[data-task-load]");
    await expect(row).toHaveText(loadRunWords(waiting, HERE.this));
  } finally {
    // The held run would start only once the first ends, so each run's wrapper group is
    // ended here, by the group the line saved, before the app closes.
    const groups = readHeldGroups(app.userDataDir);
    for (const group of groups) {
      try {
        process.kill(-group, "SIGTERM");
      } catch {
        // Already gone.
      }
    }
    await expect.poll(() => groups.filter(alive)).toEqual([]);
    for (const work of works) writeFileSync(join(work, LOAD_RUN_RELEASE), "done");
    await app.close();
  }
});

/** The process groups the app's own load line saved for its runs (`load/holds.json`). */
function readHeldGroups(userDataDir: string): number[] {
  try {
    const held = JSON.parse(readFileSync(join(userDataDir, "load", "holds.json"), "utf8")) as {
      pid: number;
    }[];
    return held.map((run) => run.pid);
  } catch {
    return [];
  }
}

function alive(group: number): boolean {
  try {
    process.kill(-group, 0);
    return true;
  } catch {
    return false;
  }
}
