import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PRIORITY_NOTICE_LEAD } from "../../src/core/orchestrator/priorityNotice";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { openDatabase } from "../../src/core/storage/db";
import { TaskService } from "../../src/core/tasks/taskService";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { type MockProviderServer, SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { sinceLastUser } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  askPriority,
  askTitle,
  PRIORITY_NOTICE_ANSWER,
  PRIORITY_NOTICE_TITLE,
  PRIORITY_NOTICE_WAIT,
  priorityNotice,
} from "./scenarios/priorityNotice";

/**
 * INF-17214's goal, end to end through the real app: a crewmate waiting on a
 * check-back is told once of each change of its task's priority, with the
 * old and new level, and keeps its wait; an edit that leaves the priority
 * alone tells it nothing. A notice read in a new conversation keeps the wait
 * too, from outside report #2004: "a turn that reads only the app's quiet look
 * or a priority notice leaves the task as it was even when a
 * conversation-restart row rides it". The models are the stand-in
 * (`scenarios/priorityNotice.ts`); the first mate's update_task, the inbox
 * and the crewmate's turn are the app's own.
 */

const NEW_TITLE = "Publish the July meter release";

let launched: LaunchedApp;
let mockProvider: MockProviderServer;
let userDataDir: string;

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-priority-notice-");
  mockProvider = await startMockProvider({ scenarios: [priorityNotice] });
  launched = await launchApp({
    reuseMockProvider: mockProvider,
    userDataDir,
    env: SHORT_TICK,
  });
});

test.afterAll(async () => {
  await launched?.close();
  await mockProvider?.close();
});

const bodies = () => mockProvider.requestBodies();

async function send(words: string): Promise<void> {
  await waitForFirstmateIdle(launched.page);
  const input = promptInput(launched.page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

/** The words of each crewmate request, oldest first, by what it was last told. */
const crewmateTold = () =>
  bodies()
    .filter((body) => !body.includes(FIRSTMATE_PERSONA) && body.includes(PRIORITY_NOTICE_TITLE))
    .map((body) => sinceLastUser(body).user);

/** Each notice the crewmate's model was sent, by the levels it names. */
const notices = () =>
  crewmateTold()
    .filter((words) => words.includes(PRIORITY_NOTICE_LEAD))
    .map((words) =>
      /priority changed from (.+?) to (.+?)\. /.exec(words)?.slice(1, 3).join(" -> "),
    );

async function taskNow(id?: string): Promise<TaskView | undefined> {
  const { tasks } = await launched.page.evaluate(() => window.infinitary.tasks.board());
  return tasks.find((task) => (id ? task.id === id : task.title === PRIORITY_NOTICE_TITLE));
}

/** What the saved record holds of the task's wait and of its reports. */
const saved = (taskId: string) =>
  readSavedData(userDataDir, (db) => {
    const row = db
      .prepare(
        `SELECT t.activity, t.gate_kind, t.gate_until, t.gate_reason, e.idle_since, e.turn_json
         FROM tasks t JOIN task_execution e ON e.task_id = t.id WHERE t.id = ?`,
      )
      .get(taskId) as
      | (Record<string, unknown> & { activity: string; turn_json: string | null })
      | undefined;
    if (!row) return undefined;
    const { activity, turn_json, ...wait } = row;
    const { checkBack } = JSON.parse(turn_json ?? "{}") as {
      checkBack?: { waitingFor?: string };
    };
    return { activity, wait: { ...wait, checkBack } };
  });

/** While the app is closed: the task's last conversation becomes a Claude one, which this provider cannot reopen. */
function leaveClaudeConversation(taskId: string): void {
  const db = openDatabase(userDataDir);
  try {
    new TaskService({ db }).turns.setSessionFile(taskId, "5b0c6d1e-2f7a-4c39-9d84-1e6a7b3c8f20");
  } finally {
    db.close();
  }
}

test("a waiting crewmate hears a raise and a lowering of its task's priority once each, keeps its wait, and hears nothing of other edits", async () => {
  await send(`${SPAWN_PROMPT_MARKER} ${PRIORITY_NOTICE_TITLE}`);
  await expect.poll(() => taskNow(), { timeout: 30_000 }).toBeDefined();
  const task = (await taskNow()) as TaskView;
  await expect
    .poll(() => saved(task.id), { timeout: 30_000 })
    .toMatchObject({ activity: "idle", wait: { checkBack: { waitingFor: PRIORITY_NOTICE_WAIT } } });
  const waiting = saved(task.id)?.wait;
  expect(waiting).toMatchObject({ gate_kind: "at-time" });

  // Before the raise: a new title, then the priority the task already has.
  const told = crewmateTold().length;
  await send(askTitle(task.key, NEW_TITLE));
  await expect.poll(async () => (await taskNow(task.id))?.title).toBe(NEW_TITLE);
  await send(askPriority(task.key, 2));
  await expect
    .poll(() => bodies().some((body) => body.includes(`${task.key} is unchanged.`)))
    .toBe(true);

  // The raise: one notice, and the crewmate's plain answer ends nothing.
  await send(askPriority(task.key, 0));
  await expect.poll(notices, { timeout: 30_000 }).toEqual(["normal (P2) -> urgent (P0)"]);
  await expect.poll(() => saved(task.id)).toEqual({ activity: "idle", wait: waiting });

  // The lowering: one more, from the level it was last told.
  await send(askPriority(task.key, 3));
  await expect
    .poll(notices, { timeout: 30_000 })
    .toEqual(["normal (P2) -> urgent (P0)", "urgent (P0) -> low (P3)"]);
  await expect.poll(() => saved(task.id)).toEqual({ activity: "idle", wait: waiting });

  // Only the two notices reached the crewmate, so neither other edit did.
  expect(crewmateTold()).toHaveLength(told + 2);

  // Its last conversation cannot be reopened, so it hears the next change in a new one.
  await waitForFirstmateIdle(launched.page);
  await launched.close();
  leaveClaudeConversation(task.id);
  launched = await launchApp({
    reuseMockProvider: mockProvider,
    userDataDir,
    env: SHORT_TICK,
  });
  expect(saved(task.id)).toEqual({ activity: "idle", wait: waiting });
  await send(askPriority(task.key, 1));
  await expect
    .poll(notices, { timeout: 30_000 })
    .toEqual(["normal (P2) -> urgent (P0)", "urgent (P0) -> low (P3)", "low (P3) -> high (P1)"]);
  expect(crewmateTold().at(-1)).toContain("Your conversation has restarted:");
  await expect.poll(() => saved(task.id)).toEqual({ activity: "idle", wait: waiting });

  // Its answers were no report: no first mate request carries them.
  await waitForFirstmateIdle(launched.page);
  expect(
    bodies().filter(
      (body) => body.includes(FIRSTMATE_PERSONA) && body.includes(PRIORITY_NOTICE_ANSWER),
    ),
  ).toEqual([]);

  const evidence = test.info().outputPath("evidence");
  mkdirSync(evidence, { recursive: true });
  writeFileSync(
    join(evidence, "priority-notice-record.json"),
    JSON.stringify(
      {
        crewmateTold: crewmateTold().slice(told),
        waitBefore: waiting,
        waitAfter: saved(task.id)?.wait,
      },
      null,
      2,
    ),
  );
});
