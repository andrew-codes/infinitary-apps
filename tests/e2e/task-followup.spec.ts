import { expect, test } from "@playwright/test";
import {
  FOLLOWUP_PROVENANCE_OPENING,
  renderAnswerShapeSection,
} from "../../src/core/orchestrator/intentBrief";
import { REPORT_WORDS } from "../../src/core/orchestrator/reportWakes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { taskReadTable } from "../../src/core/storage/taskRecordFields";
import { parseServedInput } from "../../src/shared/servedFrame";
import { waitForFirstmateIdle } from "./crew";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { MOCK_COMPLETION_TEXT, MOCK_FOLLOWUP_TITLE, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { crewmateToolNames, latestContext, providerMessages } from "./providerRequest";
import {
  expectRecordBody,
  feedLine,
  nowFrame,
  pressRow,
  recordBarButton,
  recordCard,
  reportLine,
  taskKey,
} from "./rails";
import { readSavedData } from "./savedData";
import {
  ASKED_CARD_TITLE,
  FILE_FOLLOWUP_PROMPT_MARKER,
  FILE_HIGH_MARKER,
  FILE_NORMAL_MARKER,
  fileFollowup,
  HIGH_FILING_TITLE,
  MOCK_FOLLOWUP_GOAL,
  MOCK_PROGRESS_TEXT,
  NORMAL_FILING_TITLE,
  SECOND_NORMAL_FILING_TITLE,
  STILL_READING_REPORT,
} from "./scenarios/fileFollowup";
import { SPAWNED_TASK_START } from "./taskTimeline";

/**
 * The words a report wake puts between the crewmate and its task, read from
 * the report's own wording (`REPORT_WORDS.report`).
 */
const REPORTED_ON_TASK = (() => {
  const crewmate = "crewmate-named-here";
  const task = "task-named-here";
  const text = REPORT_WORDS.report(
    { kind: "report", crewmate, task: { id: task, title: "" }, excerpt: "", filed: [], cards: [] },
    { ways: [], text: "" },
  );
  const words = text.slice(text.indexOf(crewmate) + crewmate.length, text.indexOf(task));
  if (!words.trim()) throw new Error("A report wake names its crewmate and task in no words");
  return words;
})();

/**
 * The task graph (task-system P2) from the crewmate's side: a crewmate on
 * a real Pi session files a follow-up with its own tool, and the record
 * shows it as an on-request task of ITS OWN - discovered from the
 * crewmate's task, never a child of it, so it can never hold that task's
 * merge up - with the crewmate's progress line on the origin's timeline;
 * the feed says so in one line, and the filing rides the crewmate's report
 * wake (cards/tasks/agents P0, WI-4) - never a wake of its own, never a card.
 * Started from its record, a follow-up the classifier sorts as research is
 * served as the answer it is: no Delivery line and no tool to open a pull
 * request (FI3-598).
 */

let launched: LaunchedApp;

type TaskRow = {
  id: string;
  key: string;
  parent_id: string | null;
  kind: string;
  status: string;
  start_policy: string;
  title: string;
  goal: string | null;
  project_id: string;
};

function readTasks(userDataDir: string): TaskRow[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          `SELECT id, key, parent_id, kind, status, start_policy, title, goal, project_id FROM ${taskReadTable(db)} ORDER BY created_at, seq`,
        )
        .all() as TaskRow[],
  );
}

test.beforeAll(async () => {
  launched = await launchApp({
    scenarios: [fileFollowup],
    withMockProvider: true,
    env: SHORT_TICK,
  });
});

test.afterAll(async () => {
  await launched.close();
});

test("a crewmate's follow-up is its own task, not a child, and the Firstmate hears about it", async () => {
  const { page, userDataDir, mockProvider } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${FILE_FOLLOWUP_PROMPT_MARKER}`);
  await input.press("Enter");

  const filed = feedLine(page, new RegExp(MOCK_FOLLOWUP_TITLE));
  await expect(filed).toBeVisible({ timeout: 30_000 });
  await expect(reportLine(page, await taskKey(page, FILE_FOLLOWUP_PROMPT_MARKER))).toBeVisible({
    timeout: 30_000,
  });
  await waitForFirstmateIdle(page, 20_000);

  await expect.poll(() => readTasks(userDataDir).length, { timeout: 10_000 }).toBe(2);
  const [origin, followup] = readTasks(userDataDir);
  expect(
    (await page.evaluate(() => window.infinitary.cards.list())).some(
      (card) => card.taskId === origin?.id || card.taskId === followup?.id,
    ),
  ).toBe(false);
  expect(origin).toMatchObject({ key: "SCR-1", kind: "work", parent_id: null });
  expect(followup).toMatchObject({
    key: "SCR-2",
    kind: "work",
    // Discovery is provenance, not containment: no parent edge, so the work
    // the captain asked for still lands on its own merits. The project is
    // still inherited from the origin.
    parent_id: null,
    status: "open",
    start_policy: "on-request",
    title: MOCK_FOLLOWUP_TITLE,
    goal: MOCK_FOLLOWUP_GOAL,
    project_id: origin?.project_id,
  });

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
  expect(links).toEqual([
    { from_id: followup?.id, to_id: origin?.id, type: "discovered-from", actor: "crewmate" },
  ]);
  const originEvents = readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT kind, actor, text, feed FROM task_events WHERE task_id = ? ORDER BY at, id",
        )
        .all(origin?.id) as { kind: string; actor: string; text: string; feed: number }[],
  );
  // The decision records (R2 provenance) ride the same timeline; the work's
  // own story reads the same without them.
  expect(
    originEvents.some((event) => event.kind === "decided" && event.actor === "firstmate"),
  ).toBe(true);
  const workEvents = originEvents.filter((event) => event.kind !== "decided");
  expect(workEvents.map((event) => event.kind)).toEqual([
    ...SPAWNED_TASK_START,
    "linked",
    "progress",
    "report",
  ]);
  expect(originEvents.find((event) => event.kind === "progress")).toMatchObject({
    actor: "crewmate",
    text: MOCK_PROGRESS_TEXT,
    feed: 0,
  });
  expect(workEvents.at(-1)?.text).toBe(MOCK_COMPLETION_TEXT);
  const followupEvents = readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare("SELECT kind, actor FROM task_events WHERE task_id = ? ORDER BY at, id")
        .all(followup?.id) as { kind: string; actor: string }[],
  );
  expect(followupEvents).toEqual([
    { kind: "created", actor: "crewmate" },
    { kind: "note", actor: "crewmate" },
  ]);

  // The crewmate stopped with nothing else running, so its report wakes the
  // Firstmate and lists what it filed; no wake of its own reached anyone.
  await expect
    .poll(
      () =>
        (mockProvider?.requestBodies() ?? []).some(
          (body) =>
            body.includes(FIRSTMATE_PERSONA) &&
            body.includes("reported on task") &&
            body.includes(
              `Filed this turn: SCR-2 \\"${MOCK_FOLLOWUP_TITLE}\\" (normal priority, not blocking)`,
            ),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  // No wake of its own: every first mate turn whose wake names the follow-up
  // is the crewmate's report, worded by its owner (`REPORT_WORDS.report`).
  const requests = mockProvider?.requestBodies() ?? [];
  const followupWakes = requests
    .filter((body) => body.includes(FIRSTMATE_PERSONA))
    .map((body) => {
      // The turn's own input, less the context snapshot that lists the board.
      const input = providerMessages(body)
        .filter((message) => message.role === "user")
        .at(-1);
      const segments = parseServedInput(input?.text ?? "");
      return segments
        ? segments
            .filter((segment) => segment.kind !== "context")
            .map((segment) => segment.body)
            .join("\n")
        : (input?.text ?? "");
    })
    .filter((wake) => wake.includes(MOCK_FOLLOWUP_TITLE));
  expect(followupWakes).not.toEqual([]);
  for (const wake of followupWakes) expect(wake).toContain(REPORTED_ON_TASK);
  // The Firstmate's next turn counts the follow-up in its project's
  // backlog, waiting on request; the context lists only started work, and
  // the tasks read names where it was found (INF-1712).
  await askFirstmate(page, "what is on the board?", 20_000);
  await expect
    .poll(
      () =>
        (mockProvider?.requestBodies() ?? [])
          .filter((body) => body.includes(FIRSTMATE_PERSONA))
          .at(-1)
          ?.includes("what is on the board?"),
      { timeout: 20_000 },
    )
    .toBe(true);
  const latest =
    (mockProvider?.requestBodies() ?? [])
      .filter((body) => body.includes(FIRSTMATE_PERSONA))
      .at(-1) ?? "";
  expect(latestContext(latest)?.backlog).toEqual(
    expect.arrayContaining([expect.objectContaining({ project: "SCR", on_request: 1 })]),
  );
  expect(latestContext(latest)?.crew.map((entry) => entry.task_id)).not.toContain(followup?.id);

  await test.step("started, a follow-up the classifier sorts as research is told it ships nothing, and gets no tool to ship (FI3-598)", async () => {
    // The follow-up was filed with its origin's posture, before any kind.
    const filedBrief = await page.evaluate(
      (id) => window.infinitary.tasks.detail(id).then((task) => task.brief),
      followup?.id ?? "",
    );
    expect(filedBrief).toContain("Delivery: ");

    const backlog = nowFrame(page).locator('[data-now-group-header="backlog"]');
    if ((await backlog.getAttribute("aria-expanded")) === "false") {
      await backlog.evaluate((el) => (el as HTMLElement).click());
    }
    await pressRow(page, "SCR-2");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", followup?.id ?? "");
    await expectRecordBody(page);
    await recordBarButton(page, "next").click();

    // The mock classifier sorts it as research, so the record says it
    // delivers an answer and takes no rigor.
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), followup?.id ?? ""), {
        timeout: 30_000,
      })
      .toMatchObject({ status: "active", deliverable: "answer", rigor: null });

    // What its crewmate was served: the brief and the tools on its first
    // request. Its brief names the origin, so the origin's own request is
    // the one without the filing's provenance line.
    const crewRequests = () =>
      (mockProvider?.requestBodies() ?? []).filter((body) => body.includes("You are a crewmate"));
    const filedAs = FOLLOWUP_PROVENANCE_OPENING;
    await expect
      .poll(() => crewRequests().find((body) => body.includes(filedAs)) ?? null, {
        timeout: 30_000,
      })
      .not.toBeNull();
    const served = crewRequests().find((body) => body.includes(filedAs)) as string;
    const brief = providerMessages(served).find((message) => message.role === "user")?.text ?? "";
    await test.info().attach("follow-up served brief", { body: brief, contentType: "text/plain" });
    expect(brief).toContain(MOCK_FOLLOWUP_GOAL);
    expect(brief).not.toContain("Delivery: ");
    // The focused brief tests own the wording; this proves the answer guidance reached the model.
    expect(brief).toContain(renderAnswerShapeSection());
    // FI3-1006's time rule reads the captain's zone from the first turn, not
    // the stamped prompt, and only the app's own home wiring passes it there
    // (`startHomeCrew`).
    expect(brief).toMatch(/The captain's local time zone is \S+ \(UTC[+-]\d{2}:\d{2}\)\./);

    // The tools agree with the brief: the change that filed it could open a
    // pull request, the answer cannot, and both can still read checks.
    const originTools = crewmateToolNames(
      crewRequests().find(
        (body) => body.includes(FILE_FOLLOWUP_PROMPT_MARKER) && !body.includes(filedAs),
      ) ?? "",
    );
    const followupTools = crewmateToolNames(served);
    await test.info().attach("crewmate tools", {
      body: JSON.stringify({ origin: originTools, followup: followupTools }, null, 2),
      contentType: "application/json",
    });
    expect(originTools).toEqual(expect.arrayContaining(["open_change", "check_change"]));
    expect(followupTools).toContain("read_workflow");
    expect(followupTools).not.toContain("open_change");
    expect(followupTools).not.toContain("check_change");
  });
});

// INF-17646's plan, part followup-priority: the captain found that judging
// every filing put too much on the first mate, so a normal one never wakes
// them by itself and a high one always does, even past the captain's card.
test("a normal follow-up from work still under way leaves the Firstmate alone, and a high one filed beside a card reaches them with its priority", async () => {
  const app = await launchApp({
    scenarios: [fileFollowup],
    withMockProvider: true,
    env: SHORT_TICK,
  });
  try {
    const { page, userDataDir, mockProvider } = app;
    const filed = () =>
      readSavedData(
        userDataDir,
        (db) =>
          db
            .prepare(`SELECT id, title, priority, status, start_policy FROM ${taskReadTable(db)}`)
            .all() as { id: string; title: string; priority: number }[],
      );
    /** Asks for the work, then waits for its report; returns the task that filed the follow-up. */
    const run = async (marker: string, filing: string, report: string) => {
      await askFirstmate(page, `${SPAWN_PROMPT_MARKER} ${marker}`, 30_000);
      const origin = () =>
        readSavedData(
          userDataDir,
          (db) =>
            db
              .prepare(
                `SELECT to_id FROM task_links WHERE type = 'discovered-from'
                 AND from_id = (SELECT id FROM ${taskReadTable(db)} WHERE title = ?)`,
              )
              .get(filing) as { to_id: string } | undefined,
        )?.to_id;
      await expect.poll(origin, { timeout: 30_000 }).toBeTruthy();
      const id = origin() as string;
      await expect
        .poll(() => page.evaluate((task) => window.infinitary.tasks.detail(task), id), {
          timeout: 30_000,
        })
        .toMatchObject({ outcome: report });
      return id;
    };
    const reportWakes = (id: string) =>
      (mockProvider?.requestBodies() ?? []).filter(
        (body) => body.includes(FIRSTMATE_PERSONA) && body.includes(`${REPORTED_ON_TASK}${id}`),
      );

    const quiet = await run(FILE_NORMAL_MARKER, NORMAL_FILING_TITLE, STILL_READING_REPORT);
    await waitForFirstmateIdle(page, 20_000);
    expect(filed().find((row) => row.title === NORMAL_FILING_TITLE)).toMatchObject({
      priority: 2,
      status: "open",
      start_policy: "on-request",
    });

    const loud = await run(FILE_HIGH_MARKER, HIGH_FILING_TITLE, MOCK_COMPLETION_TEXT);
    expect(
      (await page.evaluate(() => window.infinitary.cards.list())).find(
        (card) => card.taskId === loud,
      )?.title,
    ).toBe(ASKED_CARD_TITLE);
    await expect.poll(() => reportWakes(loud).length, { timeout: 30_000 }).toBeGreaterThan(0);
    const wake = reportWakes(loud)[0] ?? "";
    expect(wake).toContain(`\\"${SECOND_NORMAL_FILING_TITLE}\\" (normal priority, not blocking)`);
    expect(wake).toContain(`\\"${HIGH_FILING_TITLE}\\" (high priority, not blocking)`);
    expect(filed().find((row) => row.title === HIGH_FILING_TITLE)).toMatchObject({
      priority: 1,
      status: "open",
      start_policy: "on-request",
    });
    // The later wake went out, so the earlier report's would have too.
    expect(reportWakes(quiet)).toEqual([]);
  } finally {
    await app.close();
  }
});
