import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { NOTHING_SPAWNED } from "../../src/core/pi/crewTools";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { levelWord } from "../../src/shared/levelWords";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_MODEL_LABEL, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { seedQuotaFixture } from "./quotaFixtures";
import { feedLine, reportLine, startedLine, taskKey, taskLine } from "./rails";
import { readSavedData } from "./savedData";
import {
  BLOCKED_REPORT_PROMPT_MARKER,
  ESCALATE_PROMPT_MARKER,
  MOCK_BLOCKED_REPORT,
  routingEscalation,
} from "./scenarios/routingEscalation";

/**
 * Escalation on the regular spawn (intelligence-bucket routing S4,
 * captain-approved 2026-09-18, report section 4). The captain rejecting a
 * result in words is the ONLY trigger: it produces a fresh crewmate one
 * tier up, briefed with the failed attempt's report, linked
 * discovered-from it, with the rejected row closed superseded and one feed
 * line. A crewmate's own "I am blocked" arriving as an [fm-op] is refused
 * at the tool boundary, and nothing is created by that refusal.
 */

let launched: LaunchedApp;

type TaskRow = {
  id: string;
  key: string;
  title: string;
  status: string;
  closed_reason: string | null;
  difficulty: string | null;
  shape_json: string | null;
  prompt: string;
};

/** Routed work rows: the allowance refresh at launch files an unrouted row of its own. */
function readTasks(userDataDir: string): TaskRow[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT id, key, title, status, closed_reason, difficulty, shape_json, prompt FROM task_records WHERE difficulty IS NOT NULL ORDER BY created_at, seq",
        )
        .all() as TaskRow[],
  );
}

function readRetries(userDataDir: string) {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT task_id, ref, target_id FROM task_references WHERE kind = 'retry-of' ORDER BY task_id",
        )
        .all() as { task_id: string; ref: string; target_id: string | null }[],
  );
}

function readEvents(userDataDir: string, taskId: string) {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT kind, actor, text, data_json, feed FROM task_events WHERE task_id = ? ORDER BY at, id",
        )
        .all(taskId) as {
        kind: string;
        actor: string;
        text: string;
        data_json: string | null;
        feed: number;
      }[],
  );
}

test.beforeAll(async () => {
  const userDataDir = scratchDir("infinitary-escalation-");
  // The mock model with an allowance reading and a place at every level, as
  // a person's own model has them: a retry one tier up is never served on
  // the runtime default, so without both it waits for a model instead of
  // starting.
  const generatedAt = new Date().toISOString();
  const quota = seedQuotaFixture(
    join(userDataDir, "quota"),
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [
        {
          provider: MOCK_PROVIDER_ID,
          id: MOCK_MODEL_ID,
          label: MOCK_MODEL_LABEL,
          effectivePercentRemaining: 80,
        },
      ],
    },
  );
  const db = openDatabase(userDataDir);
  new SettingsStore(db).setModelSlots({
    version: 1,
    assignments: { [`${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`]: ["low", "medium", "high", "premium"] },
    seen: [`${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`],
  });
  db.close();
  launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [routingEscalation],
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  await launched.page.evaluate(() => window.infinitary.quota.refresh());
});

test.afterAll(async () => {
  await launched.close();
});

test("the captain's rejection escalates a task one tier up as a fresh crewmate", async () => {
  const { page, userDataDir } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} Meter fix`);
  await input.press("Enter");

  const key = await taskKey(page, "Meter fix");
  await expect(startedLine(page, key)).toBeVisible({ timeout: 30_000 });
  await expect(reportLine(page, key)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => readTasks(userDataDir).length, { timeout: 15_000 }).toBe(1);
  const attempt = readTasks(userDataDir)[0] as TaskRow;
  // Every unoverridden spawn routes high until the classifier lands (S2),
  // so the rung above this attempt is premium.
  expect(attempt.difficulty).toBe("high");

  // The captain rejects the result in his own words. No new tool: the same
  // spawn_crewmate, carrying escalate_from.
  await input.click();
  await input.fill(`${ESCALATE_PROMPT_MARKER}Meter fix`);
  await input.press("Enter");

  await expect.poll(() => readTasks(userDataDir).length, { timeout: 30_000 }).toBe(2);
  const [rejected, fresh] = readTasks(userDataDir) as [TaskRow, TaskRow];

  expect(fresh.difficulty).toBe("premium");
  expect(JSON.parse(fresh.shape_json ?? "{}")).toMatchObject({
    escalation: { from: rejected.key, attempt: 1, floor: "premium" },
  });
  // The attempt it retries is its relationship (INF-1296 piece 2), beside the stamp.
  expect(readRetries(userDataDir)).toEqual([
    { task_id: fresh.id, ref: rejected.key, target_id: rejected.id },
  ]);

  // A FRESH crewmate (Q4 B), briefed with the failed attempt's report and
  // the captain's words - never a resume of the rejected session.
  expect(fresh.prompt).toContain(rejected.key);
  expect(fresh.prompt).toContain(`${ESCALATE_PROMPT_MARKER}Meter fix`);

  // The rejected attempt is closed superseded (O1), not deleted.
  await expect
    .poll(() => readTasks(userDataDir)[0]?.closed_reason, { timeout: 20_000 })
    .toBe("superseded");
  expect(readTasks(userDataDir)[0]?.status).toBe("dropped");

  const links = readSavedData(
    userDataDir,
    (db) =>
      db.prepare("SELECT from_id, to_id, type, actor FROM task_links").all() as {
        from_id: string;
        to_id: string;
        type: string;
        actor: string;
      }[],
  );
  expect(links).toContainEqual({
    from_id: fresh.id,
    to_id: rejected.id,
    type: "discovered-from",
    actor: "captain",
  });

  const rejectedEscalated = readEvents(userDataDir, rejected.id).filter(
    (event) => event.kind === "escalated",
  );
  expect(rejectedEscalated).toHaveLength(1);
  expect(rejectedEscalated[0]?.feed).toBe(1);
  expect(JSON.parse(rejectedEscalated[0]?.data_json ?? "{}")).toMatchObject({
    escalated_to: fresh.key,
    attempt: 1,
    tier: "premium",
  });
  const freshEscalated = readEvents(userDataDir, fresh.id).filter(
    (event) => event.kind === "escalated",
  );
  expect(freshEscalated).toHaveLength(1);
  expect(freshEscalated[0]?.feed).toBe(0);
  // The close that retired the rejected row says so on the record and stays
  // off the feed, so the escalation is one line, not two.
  const superseded = readEvents(userDataDir, rejected.id).find(
    (event) => event.kind === "status" && event.text === "superseded",
  );
  expect(superseded?.feed).toBe(0);

  const escalated = taskLine(page, rejected.key, "escalated");
  await expect(escalated).toContainText(fresh.key, { timeout: 20_000 });
  await expect(escalated).toContainText(levelWord("premium"));

  // A bug fix: the spawn is the retry's go (docs/task-graph.md, "A queued
  // task's go"), so its crewmate starts without the ready sweep that closing
  // the rejected attempt runs asking the Firstmate for that go again. The
  // wake's first sentence is the part no seat's tool wording changes, and a
  // request body holds it JSON-escaped.
  await expect(startedLine(page, fresh.key)).toBeVisible({ timeout: 30_000 });
  const readyStart = renderWake({
    facts: {
      kind: "ready-start",
      task: { id: fresh.id, key: fresh.key, title: fresh.title },
      at: 0,
    },
  });
  const askedAgain = JSON.stringify(readyStart.slice(0, readyStart.indexOf(". ") + 1)).slice(1, -1);
  expect(
    (launched.mockProvider?.requestBodies() ?? []).filter((body) => body.includes(askedAgain))
      .length,
  ).toBe(0);
});

test("an escalate_from on an [fm-op] wake is refused and creates nothing", async () => {
  const { page, userDataDir, mockProvider } = launched;
  const before = new Set(readTasks(userDataDir).map((task) => task.id));
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${BLOCKED_REPORT_PROMPT_MARKER}`);
  await input.press("Enter");

  // The crewmate says it is blocked; supervision hands that to the Firstmate,
  // which tries to escalate from the report alone.
  await expect(feedLine(page, new RegExp(MOCK_BLOCKED_REPORT.slice(0, 40)))).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(
      () => (mockProvider?.requestBodies() ?? []).some((body) => body.includes(NOTHING_SPAWNED)),
      { timeout: 30_000 },
    )
    .toBe(true);

  const tasks = readTasks(userDataDir);
  const created = tasks.filter((task) => !before.has(task.id));
  const blocked = created.find((task) => task.title.includes(BLOCKED_REPORT_PROMPT_MARKER));
  expect(blocked).toBeDefined();
  expect(created).toEqual([blocked]);
  if (!blocked) throw new Error("blocked crewmate row did not land");
  expect(blocked.title).toContain(BLOCKED_REPORT_PROMPT_MARKER);
  expect(blocked.status).toBe("active");
  expect(blocked.closed_reason).toBeNull();
  expect(readRetries(userDataDir).some((retry) => retry.ref === blocked.key)).toBe(false);
  expect(readEvents(userDataDir, blocked.id).some((event) => event.kind === "escalated")).toBe(
    false,
  );
});
