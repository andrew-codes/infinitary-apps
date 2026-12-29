import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { DecisionStore } from "../../src/core/storage/decisionStore";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { SPAWN_PROMPT_MARKER, STEER_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { latestServedTurn, sinceLastUser } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  AFTER_RESTART_REPORT,
  askHold,
  HOLD_REASON,
  MAIL_STEP,
  SECOND_MAIL_STEP,
  SETUP_REPORT,
  UNHEARD_TITLE,
  unheardReportsScenario,
  WAIT_STEP,
} from "./scenarios/unheardReports";
import { asScripted } from "./scriptedView";

/**
 * Issue #2004, end to end through the real app: what a held task reports
 * while its job runs wakes nobody and is named in its next report wake, after
 * a restart too, with the hold its turn ended; and a wait on the captain with
 * no card up reaches the first mate while a job runs, as its receipt says.
 * The models are the stand-in (`scenarios/unheardReports.ts`); the tools, the
 * sort, the record, the inbox and the restart are the app's own.
 */

let provider: Awaited<ReturnType<typeof startMockProvider>>;
let launched: LaunchedApp;
let userDataDir: string;

const launch = () => launchApp({ reuseMockProvider: provider, userDataDir, env: SHORT_TICK });

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-unheard-reports-");
  provider = await startMockProvider({ scenarios: [unheardReportsScenario] });
  launched = await launch();
});

test.afterAll(async () => {
  await launched.close();
  await provider.close();
});

async function send(words: string): Promise<void> {
  await waitForFirstmateIdle(launched.page);
  const input = promptInput(launched.page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

const steer = (words: string) => send(`${STEER_PROMPT_MARKER}${UNHEARD_TITLE}: ${words}`);

async function taskNow(): Promise<TaskView | undefined> {
  const { tasks } = await launched.page.evaluate(() => window.infinitary.tasks.board());
  return tasks.find((task) => task.title === UNHEARD_TITLE);
}

/** The rule each of the task's reports was sorted by, for the report that says `words`. */
const ruleOf = (words: string) =>
  readSavedData(userDataDir, (db) =>
    new DecisionStore(db)
      .recent(200)
      .filter((row) => row.wake.includes(`": ${words}`))
      .map((row) => row.model),
  );

/** Each report wake the first mate's model was served, once each. */
const reportWakes = () => [
  ...new Set(
    provider
      .requestBodies()
      .filter((body) => body.includes(FIRSTMATE_PERSONA))
      .flatMap((body) => (latestServedTurn(body)?.segments ?? []).map((segment) => segment.body))
      .filter((segment) => segment.includes(`"${UNHEARD_TITLE}": `)),
  ),
];
const wakeSaying = (words: string) => reportWakes().find((wake) => wake.includes(`": ${words}`));

/** What the crewmate's report tool answered in the turn that `step` started. */
const receiptOf = (step: string) =>
  provider
    .requestBodies()
    .filter((body) => !body.includes(FIRSTMATE_PERSONA))
    .map((body) => sinceLastUser(asScripted(body)))
    .filter((turn) => turn.user.includes(step))
    .flatMap((turn) => turn.results)
    .find((result) => result.includes("waits on the captain"));

test("a held task's quiet reports and its ended hold are named in its next wake after a restart, and its wait on the captain is heard while a job runs", async () => {
  try {
    await send(`${SPAWN_PROMPT_MARKER} ${UNHEARD_TITLE}`);
    await expect.poll(() => wakeSaying(SETUP_REPORT), { timeout: 30_000 }).toBeDefined();
    const key = (await taskNow())?.key ?? "";

    // The first mate holds the idle task; a mail then starts its crewmate's turn.
    const until = new Date(Date.now() + 6 * 60 * 60_000).toISOString();
    await send(askHold(key, until));
    await expect
      .poll(() =>
        readSavedData(userDataDir, (db) =>
          db.prepare("SELECT gate_reason FROM tasks WHERE title = ?").pluck().get(UNHEARD_TITLE),
        ),
      )
      .toBe(HOLD_REASON);

    // Two reports while its job runs: each is sorted quiet and wakes nobody.
    for (const step of [MAIL_STEP, SECOND_MAIL_STEP]) {
      await steer(step.steer);
      await expect
        .poll(() => ruleOf(step.report), { timeout: 30_000 })
        .toEqual(["rule:still-moving"]);
    }
    await waitForFirstmateIdle(launched.page);
    expect(reportWakes()).toHaveLength(1);

    // The quit stops the job, which the crewmate hears at the next start and reports on.
    await launched.close();
    launched = await launch();
    await expect.poll(() => wakeSaying(AFTER_RESTART_REPORT), { timeout: 60_000 }).toBeDefined();
    const caughtUp = wakeSaying(AFTER_RESTART_REPORT) ?? "";
    expect(caughtUp).toContain("ended your hold until ");
    expect(caughtUp).toContain(`(${HOLD_REASON})`);
    expect(caughtUp).toContain("2 earlier reports that are new to you:");
    expect(caughtUp.indexOf(MAIL_STEP.report)).toBeGreaterThan(0);
    expect(caughtUp.indexOf(SECOND_MAIL_STEP.report)).toBeGreaterThan(
      caughtUp.indexOf(MAIL_STEP.report),
    );
    expect(caughtUp).toContain(`key ${key}, field reports`);

    // A wait on the captain with no card up, while a new job runs.
    await steer(WAIT_STEP.steer);
    await expect.poll(() => wakeSaying(WAIT_STEP.report), { timeout: 30_000 }).toBeDefined();
    expect(ruleOf(WAIT_STEP.report)).toEqual(["rule:captain-gate"]);
    const asked = wakeSaying(WAIT_STEP.report) ?? "";
    expect(asked).toContain(`It waits on the captain to ${WAIT_STEP.wait}`);
    expect(receiptOf(WAIT_STEP.steer)).toContain("the first mate is woken to ask them");
    // The wake before it was taken, so this one repeats neither its reports nor its hold.
    expect(asked).not.toContain("new to you");
    expect(asked).not.toContain("ended your hold");
  } finally {
    const evidence = test.info().outputPath("evidence");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(
      join(evidence, "unheard-reports-record.json"),
      JSON.stringify(
        {
          wakesServedToFirstMate: reportWakes(),
          waitReceipt: receiptOf(WAIT_STEP.steer),
          sorts: Object.fromEntries(
            [MAIL_STEP, SECOND_MAIL_STEP, WAIT_STEP].map(({ report }) => [report, ruleOf(report)]),
          ),
        },
        null,
        2,
      ),
    );
  }
});
