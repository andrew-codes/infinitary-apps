import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER } from "../../src/shared/placement";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { crewComposer, crewmateView, sentBy } from "./crewmateTab";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { holdCpuBusy, homeReading, replayedCpu } from "./placementCpu";
import { replayedMemory, replayMemoryWithRoom } from "./placementMemory";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { openRecord, taskKey } from "./rails";
import { showTabByKeys } from "./taskBrowser";
import { focusOn, typeInto } from "./windowKeys";

/**
 * INF-16603's plan, part 1, item 5 (the captain's words: "this machine's
 * automatic routing only takes work during those hours"): a task the app
 * started on this computer, its only one, pauses at its turn's end once this
 * computer's saved hours leave it outside them, a message typed to it then
 * waits as the line says (INF-14681), and it continues once they allow it
 * again. No standing direction and no decision model take part.
 *
 * Real: the saved setting through the request the Devices row's editor
 * sends, the start, the turn, the hours-end sweep on its own tick, the pause
 * and its return in the task's events, and the message typed in the Crewmate
 * tab. Stand-ins: the crew's model
 * (`mockProvider`), which only spawns the task, and this computer's
 * processor and memory readings, recorded ones with room (`placementCpu.ts`,
 * `placementMemory.ts`), so the runner's own load does not keep the task
 * waiting for room.
 */

const PROJECT = "ledger";
const PROJECT_ID = "repo-ledger";
const TITLE = "ledger footer until its computer's hours end";
const LATER = "Check the footer totals too.";

let launched: LaunchedApp;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-work-hours-end-");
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
  await (await holdCpuBusy(launched))();
  await replayMemoryWithRoom(launched);
  await expect
    .poll(() => homeReading(launched), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: replayedMemory() },
    });
});

test.afterEach(async () => {
  await launched.close();
});

/** One hour every day, starting two hours from now on this computer's clock: closed now. */
function closedNow(now: Date) {
  const hour = (now.getHours() + 2) % 24;
  return {
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: hour * 60, to: ((hour + 1) % 24) * 60 }],
  };
}

test("work the app started pauses when this computer's saved hours end, keeps a message waiting, and continues once they allow it", async () => {
  test.setTimeout(240_000);
  const { page } = launched;
  await resizeWindow(launched.app, page, { width: 1280, height: 860 });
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
  // With no hours it starts here at once.
  await expect.poll(async () => (await detail()).startedAt, { timeout: 90_000 }).not.toBeNull();

  await page.evaluate(
    (hours) => window.infinitary.devices.setHours("this", hours),
    closedNow(new Date()),
  );
  const paused = m.placeWorkHoursPaused({ computer: HERE.this });
  const texts = async () => (await detail()).events.map((event) => event.text);
  await expect.poll(texts, { timeout: 150_000 }).toContainEqual(paused);
  expect(await detail()).toMatchObject({ status: "active" });

  // "Messages to it wait": the crewmate is idle, so a line not held would start its turn and
  // lose its queued mark; held, it keeps it.
  await openRecord(page, key, id);
  await showTabByKeys(page, "crewmate");
  const field = crewComposer(crewmateView(page, id));
  await focusOn(field);
  await typeInto(field, LATER);
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  const sent = sentBy(crewmateView(page, id), "captain").filter({ hasText: LATER });
  await expect(sent).toHaveAttribute("data-crew-queued", "");
  expect(
    (await texts()).filter((text) => text === paused),
    "still paused once the message is kept",
  ).toHaveLength(1);

  // Any time again: the pause ends with no model asked.
  await page.evaluate(() => window.infinitary.devices.setHours("this", null));
  const resumed = m.placeWorkHoursResumed({ computer: HERE.this });
  await expect.poll(texts, { timeout: 150_000 }).toContainEqual(resumed);
  const events = await texts();
  expect(events.filter((text) => text === paused)).toHaveLength(1);
  expect(events.indexOf(resumed)).toBeGreaterThan(events.indexOf(paused));
});
