import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER, placementHoursWait } from "../../src/shared/placement";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { openDevices } from "./deviceFixtures";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { taskKey } from "./rails";
import { setThemeViaSettings } from "./theme";
import { pressKey } from "./windowKeys";

/**
 * INF-16603's plan, part 1 (the captain's words: "I should be able to tell
 * you which hours I want a machine to take work ... this machine's automatic
 * routing only takes work during those hours"): the captain sets this
 * computer's hours on its Settings -> Devices row, the row says them, and a
 * new task the app places on its own waits, outside them, naming when they
 * open; once the project names this computer, the task starts there anyway.
 * No standing direction and no decision model take part.
 *
 * Real: the row, its editor, the saved setting, placement and the wait.
 * Stand-in: the crew's model (`mockProvider`), which only spawns the task.
 */

const PROJECT = "ledger";
const PROJECT_ID = "repo-ledger";
const TITLE = "ledger footer outside its computer's hours";

let launched: LaunchedApp;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-work-hours-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: PROJECT_ID,
    path: repoDir,
    name: PROJECT,
    setupKind: "clone",
    origin: `https://github.com/o/${PROJECT}.git`,
    delivery: "direct-pr",
    rigor: "quick",
    runsOn: AUTOMATIC_COMPUTER,
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({ withMockProvider: true, userDataDir, env: SHORT_TICK });
});

test.afterEach(async () => {
  await launched.close();
});

/** An hour two hours on from now, on this computer's clock, and the instant it next begins. */
function closedHour(now: Date): { from: string; to: string; opens: number } {
  const hour = (now.getHours() + 2) % 24;
  const opens = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
  if (opens.getTime() <= now.getTime()) opens.setDate(opens.getDate() + 1);
  const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return { from: clock(hour), to: clock((hour + 1) % 24), opens: opens.getTime() };
}

test("this computer's hours, set on its Devices row, hold new work the app places until they open", async () => {
  test.setTimeout(180_000);
  const { page } = launched;
  const evidence = process.env.INFINITARY_WORK_HOURS_EVIDENCE;
  await resizeWindow(launched.app, page, { width: 1280, height: 860 });
  await openDevices(page);
  const line = page.locator('[data-device-work-hours="this"]');
  await expect(line.locator("[data-device-work-hours-line]")).toHaveText(
    m.settingsDevicesWorkHoursAny(),
  );
  if (evidence)
    await regionShot(page.locator("[data-device-inspector]"), join(evidence, "row-any-time.png"));

  const own = await page.evaluate(() => window.infinitary.devices.ownName());
  // Every day, one hour starting two hours from now, opened from the keyboard.
  const hours = closedHour(new Date());
  await pressKey(
    line.getByRole("button", {
      name: m.settingsDevicesWorkHoursChangeNamed({ device: own.chosen ?? own.name }),
    }),
    "Enter",
  );
  const editor = page.locator('[data-device-work-hours-editor="this"]');
  await expect(editor).toBeVisible();
  // Opening the editor puts focus on its first day, so Space ticks it.
  const sunday = editor.locator('[data-work-hours-day="0"]');
  await expect(sunday).toBeFocused();
  await page.keyboard.press("Space");
  await expect(sunday).toBeChecked();
  await pressKey(editor.locator('[data-work-hours-day="6"]'), "Space");
  await expect(editor.locator('[data-work-hours-day="6"]')).toBeChecked();
  await editor.locator("[data-work-hours-from]").fill(hours.from);
  await editor.locator("[data-work-hours-to]").fill(hours.to);
  if (evidence) await regionShot(editor, join(evidence, "row-editor.png"));
  await pressKey(editor.locator("[data-work-hours-save]"), "Enter");
  await expect(editor).toBeHidden();
  // Closing it gives focus back to Change hours.
  await expect(line.locator("[data-device-work-hours-change]")).toBeFocused();
  const said = page.locator('[data-device-work-hours="this"] [data-device-work-hours-line]');
  await expect(said).toContainText(m.settingsDevicesWorkHoursOnly({ hours: "" }).trim());
  const saved = await page.evaluate(() => window.infinitary.devices.ownName());
  expect(saved.workHours).toMatchObject({
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    windows: [
      {
        days: [0, 1, 2, 3, 4, 5, 6],
        from: Number(hours.from.slice(0, 2)) * 60,
        to: Number(hours.to.slice(0, 2)) * 60,
      },
    ],
  });
  if (evidence) {
    await regionShot(page.locator("[data-device-inspector]"), join(evidence, "row-hours.png"));
    // Settings is open here, so the theme helper returns to the Devices tab it left.
    await setThemeViaSettings(page, "light");
    await expect(page.locator("[data-devices]")).toBeVisible();
    await regionShot(
      page.locator("[data-device-inspector]"),
      join(evidence, "row-hours-light.png"),
    );
  }

  await page.keyboard.press("Escape");
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");
  const key = await taskKey(page, TITLE);
  const id = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (task) => task.key === key,
  )?.id as string;
  const detail = () =>
    page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id) as Promise<TaskDetail>;
  const waits = placementHoursWait(null, hours.opens).words;
  await expect.poll(async () => (await detail()).runsOn?.reason, { timeout: 60_000 }).toBe(waits);
  expect(await detail()).toMatchObject({ status: "open", startedAt: null });

  // A computer named for the work runs it whatever its hours: once the project names this
  // computer, the waiting task starts outside them.
  await page.evaluate((repoId) => window.infinitary.devices.runsOn(repoId, null), PROJECT_ID);
  await expect.poll(async () => (await detail()).startedAt, { timeout: 60_000 }).not.toBeNull();
});
