import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { KnowledgeStore } from "../../src/core/storage/knowledgeStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER, placementDirectedHoldWait } from "../../src/shared/placement";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { movableClockEntry, startQuarterHour } from "./appClock";
import { openDevices } from "./deviceFixtures";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { taskKey } from "./rails";
import { DIRECTION_HOLD_MARKER, directionHold, heldQuestions } from "./scenarios/directionHold";

/**
 * Automatic follows "not while I am using it" in a standing direction
 * (INF-14679, piece 1 of INF-14670's plan, kept in directions by the
 * captain's answer on INF-16603's plan; docs/helper.md, "Which computer a
 * new task starts on"): with only this computer and such a direction, the
 * computer question is asked about the one computer, with no time in it,
 * and a task its answer keeps off it for now waits whatever its room,
 * quoting the direction in its wait and on the computer's Settings ->
 * Devices row. The wait names
 * the computer as this computer, in lowercase mid-sentence (INF-16954).
 *
 * Real: the direction as the app stores it, the question as the app sends
 * it through the person's own model, the placement and every surface.
 * Stand-in: the model (`scenarios/directionHold.ts`), whose scripted answer
 * proves the host's side only; `pnpm score:computers` scores a real model's
 * reading of such a direction.
 */

const PROJECT = "ledger";
const PROJECT_ID = "repo-ledger";
const DIRECTION = "Run ledger work on this computer only while I am not using it.";
// Quotes drop the direction's closing period.
const QUOTED = "Run ledger work on this computer only while I am not using it";
const TITLE = `ledger footer ${DIRECTION_HOLD_MARKER}`;

let launched: LaunchedApp;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-direction-hold-");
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
  const now = Date.now();
  const knowledge = KnowledgeStore.open(join(userDataDir, "knowledge"));
  knowledge.saveDirection(
    {
      id: "d:ledger-not-in-use",
      scope: PROJECT_ID,
      text: DIRECTION,
      origin: "captain-turn",
      revision: 1,
      retired: false,
      createdAt: now,
      updatedAt: now,
    },
    "publish",
    "The captain's words.",
  );
  knowledge.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [directionHold],
    userDataDir,
    entry: movableClockEntry(),
  });
  // The person's own model answers decisions, as the chat-model adapter.
  await launched.page.evaluate(
    (offering) =>
      window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "adapted", offering },
        egress: {},
      }),
    `${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`,
  );
});

test.afterEach(async () => {
  await launched.close();
});

test("a task the directions keep off the only computer for now waits, quoting the direction in its wait and on the Devices row", async () => {
  test.setTimeout(180_000);
  const { page } = launched;
  // The row's line holds only in the quarter hour its answer came in (`computerChooser`).
  await startQuarterHour(launched.app);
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

  const held = placementDirectedHoldWait(null, DIRECTION).words;
  await expect.poll(async () => (await detail()).runsOn?.reason, { timeout: 60_000 }).toBe(held);
  const waiting = await detail();
  expect(waiting).toMatchObject({ status: "open", startedAt: null });
  // Activity says the wait in the same words.
  expect(waiting.events.map((event) => event.text)).toContainEqual(expect.stringContaining(held));

  // What the model received: the direction, the line on who uses the computer, which an isolated
  // run cannot read, and no fact that tells the time.
  expect(heldQuestions.length).toBeGreaterThan(0);
  for (const question of heldQuestions) {
    expect(question).toContain(QUOTED);
    expect(question).toContain("whether someone is using it now is unknown");
    expect(question).not.toMatch(/local_time|local_clock|time_zone/);
  }

  await openDevices(page);
  const row = page.locator('[data-device-row="this-mac"]');
  await expect(row.locator('[data-device-directed="not-now"]')).toHaveText(
    m.settingsDevicesDirectedNotNow({ direction: QUOTED }),
  );
});
