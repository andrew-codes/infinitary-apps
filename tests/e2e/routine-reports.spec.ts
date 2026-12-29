import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { REQUESTED_RESPONSE_OPENING } from "../../src/core/orchestrator/reportWakes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { DecisionStore } from "../../src/core/storage/decisionStore";
import { FIRSTMATE_RECIPIENT } from "../../src/core/storage/inboxStore";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import { isReplyCheck, SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { latestServedTurn } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  CREW_TITLES,
  type Order,
  passOn,
  routineReportsScenario,
  SETUP_REPORT,
} from "./scenarios/routineReports";

/**
 * Outside request #1748, end to end through the real app at the limits it
 * ships: while the first mate is busy a routine report starts no turn and
 * goes with the next one, with the third waiting, two minutes after the last
 * turn ended, or at once after a restart; an ask and an answer the first mate
 * asked for never wait behind it. The models are the stand-in
 * (`scenarios/routineReports.ts`); the tools, the sort, the inbox, the lane
 * and the restart are the app's own.
 */

const SECOND = 1_000;
/** Longer than the three seconds every wake waits for its siblings. */
const PAST_THE_WINDOW = 8 * SECOND;
/** The app's own limit after a turn, typed: the plan's two minutes. */
const AFTER_TURN = 120 * SECOND;

type Request = { at: number; starts: boolean; segments: string[] };

const SHIPPED_LIMITS = { INFINITARY_REPORT_HOLD_MS: "" };

let provider: Awaited<ReturnType<typeof startMockProvider>>;
let launched: LaunchedApp;
let userDataDir: string;
/** Every request the first mate's model got, with when it came. */
const requests: Request[] = [];

const launch = () =>
  launchApp({
    reuseMockProvider: provider,
    userDataDir,
    env: { ...SHIPPED_LIMITS, ...SHORT_TICK },
  });

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-routine-reports-");
  provider = await startMockProvider({ scenarios: [routineReportsScenario] });
  provider.recordRequests((body) => {
    const turn =
      body.includes(FIRSTMATE_PERSONA) && !isReplyCheck(body) ? latestServedTurn(body) : undefined;
    if (turn)
      requests.push({
        at: Date.now(),
        starts: turn.toolResults.length === 0,
        segments: turn.segments.map((segment) => segment.body),
      });
  });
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

const saying = (words: string) => (segment: string) => segment.includes(`": ${words}`);
/** The turns that opened with the crew report saying `words`. */
const turnsWith = (words: string) =>
  requests.filter((request) => request.starts && request.segments.some(saying(words)));

/** The turns that opened with the saved answer `words` to a question of the first mate's. */
const answered = (words: string) =>
  requests.filter(
    (request) =>
      request.starts &&
      request.segments.some(
        (segment) =>
          segment.startsWith(REQUESTED_RESPONSE_OPENING) &&
          segment.includes(`\nResponse: ${words}`),
      ),
  );

/** When the app saved that answer, if it has. */
const answeredAt = (words: string) =>
  readSavedData(userDataDir, (db) =>
    db.prepare("SELECT at FROM crew_responses WHERE text = ?").pluck().get(words),
  ) as number | undefined;

/** When the sort sent that report to the first mate, if it has. */
const arrived = (words: string): number | undefined =>
  readSavedData(
    userDataDir,
    (db) => new DecisionStore(db).recent(200).find((row) => row.wake.includes(`": ${words}`))?.at,
  );

const waitingRows = () =>
  readSavedData(userDataDir, (db) =>
    db.prepare("SELECT COUNT(*) FROM inbox WHERE recipient = ?").pluck().get(FIRSTMATE_RECIPIENT),
  );

/** The report is in, its gathering window is over, and no turn has taken it. */
async function heldPastTheWindow(words: string): Promise<void> {
  await expect.poll(() => arrived(words), { timeout: 30_000 }).toBeDefined();
  const at = arrived(words) ?? 0;
  await expect.poll(() => Date.now() - at, { timeout: 30_000 }).toBeGreaterThan(PAST_THE_WINDOW);
  expect(turnsWith(words)).toEqual([]);
}

test("routine reports ride with the first mate's next turn, and never past their limit", async () => {
  test.setTimeout(9 * 60_000);
  const record: Record<string, unknown> = {};
  try {
    for (const title of CREW_TITLES) await send(`${SPAWN_PROMPT_MARKER} ${title}`);
    const setupsTaken = () =>
      turnsWith(SETUP_REPORT).flatMap((turn) => turn.segments.filter(saying(SETUP_REPORT))).length;
    await expect.poll(setupsTaken, { timeout: 60_000 }).toBe(CREW_TITLES.length);
    await expect.poll(waitingRows, { timeout: 60_000 }).toBe(0);
    const ids = await launched.page.evaluate(async (titles) => {
      const { tasks } = await window.infinitary.tasks.board();
      return titles.map((title) => tasks.find((task) => task.title === title)?.id ?? "");
    }, CREW_TITLES);
    const order = (
      crew: number,
      afterMs: number,
      says: string,
      kind: Order["kind"] = "plain",
    ): Order => ({
      task: ids[crew] ?? "",
      afterMs,
      says,
      kind,
    });

    // Rides along: no turn of its own, then the captain's next message carries it whole.
    const ride = "The north charts are sorted by date, and the last page stays blank.";
    await send(passOn([order(0, SECOND, ride)]));
    await heldPastTheWindow(ride);
    const first = "The east charts are half sorted.";
    const second = "The north charts are packed again.";
    const third = "The south charts are packed too.";
    const threeOrders = passOn([
      order(2, SECOND, first),
      order(0, 6 * SECOND, second),
      order(1, 12 * SECOND, third),
    ]);
    await send(threeOrders);
    await expect.poll(() => turnsWith(ride).length).toBe(1);
    expect(turnsWith(ride)[0]?.segments.at(-1)).toContain(threeOrders);
    record.ridesAlong = turnsWith(ride);

    // Three wait: the third starts one turn with all three, in order.
    await expect.poll(() => turnsWith(third).length, { timeout: 60_000 }).toBe(1);
    const together = turnsWith(third)[0]?.segments ?? [];
    expect([first, second, third].map((words) => together.findIndex(saying(words)))).toEqual([
      1, 2, 3,
    ]);
    expect(together).toHaveLength(4);
    expect([turnsWith(first).length, turnsWith(second).length]).toEqual([1, 1]);
    record.threeWait = turnsWith(third);

    // An ask behind a waiting report goes at once and takes it along.
    const behind = "The east charts wait for a frame.";
    const ask = "The south charts have two scales.";
    await send(passOn([order(2, SECOND, behind), order(1, 10 * SECOND, ask, "asks")]));
    await heldPastTheWindow(behind);
    await expect.poll(() => turnsWith(ask).length, { timeout: 60_000 }).toBe(1);
    const askTurn = turnsWith(ask)[0];
    expect(askTurn?.segments.some(saying(behind))).toBe(true);
    expect((askTurn?.at ?? 0) - (arrived(ask) ?? 0)).toBeLessThan(15 * SECOND);
    record.askWithHeld = { arrived: arrived(ask), turn: askTurn };

    // So does an answer the first mate asked for. It asks in a crew report's
    // turn: an answer a captain's message waits on is served alone.
    const beside = "The north charts are rolled up.";
    const answer = "The south charts use one scale.";
    const question = passOn([order(0, SECOND, beside), order(1, 12 * SECOND, answer, "answers")]);
    await send(passOn([order(2, SECOND, question, "asks")]));
    await heldPastTheWindow(beside);
    await expect.poll(() => answered(answer).length, { timeout: 60_000 }).toBe(1);
    const answerTurn = answered(answer)[0];
    expect(answerTurn?.segments.some(saying(beside))).toBe(true);
    expect((answerTurn?.at ?? 0) - (answeredAt(answer) ?? 0)).toBeLessThan(15 * SECOND);
    expect(arrived(answer)).toBeUndefined();
    record.answerWithHeld = { arrived: answeredAt(answer), turn: answerTurn };

    // Its crewmate's own report comes when that turn ends, and the next message takes it.
    await expect.poll(() => arrived(answer), { timeout: 60_000 }).toBeDefined();

    // Nothing else happens: two minutes after the last turn ended, it goes by itself.
    const alone = "The north charts need a new box.";
    await send(passOn([order(0, SECOND, alone)]));
    await heldPastTheWindow(alone);
    const lastRequest = requests.at(-1)?.at ?? 0;
    await expect.poll(() => turnsWith(alone).length, { timeout: AFTER_TURN + 30 * SECOND }).toBe(1);
    const waited = (turnsWith(alone)[0]?.at ?? 0) - lastRequest;
    record.twoMinutes = { arrived: arrived(alone), lastRequest, waited, turn: turnsWith(alone)[0] };
    expect(waited).toBeGreaterThanOrEqual(AFTER_TURN);
    expect(waited).toBeLessThan(AFTER_TURN + 15 * SECOND);

    // A restart ends the wait.
    const across = "The east charts are framed.";
    await send(passOn([order(2, SECOND, across)]));
    await heldPastTheWindow(across);
    const quitAt = Date.now();
    await launched.close();
    expect(turnsWith(across)).toEqual([]);
    launched = await launch();
    const openAt = Date.now();
    await expect.poll(() => turnsWith(across).length, { timeout: 30_000 }).toBe(1);
    record.restart = { arrived: arrived(across), quitAt, openAt, turn: turnsWith(across)[0] };

    // None is left, and none came twice.
    await expect.poll(waitingRows, { timeout: 30_000 }).toBe(0);
    for (const words of [ride, first, second, third, behind, ask, beside, answer, alone, across])
      expect(turnsWith(words), words).toHaveLength(1);
    expect(answered(answer)).toHaveLength(1);
  } finally {
    const evidence = test.info().outputPath("evidence");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(
      join(evidence, "routine-reports-record.json"),
      JSON.stringify({ ...record, everyRequest: requests }, null, 2),
    );
  }
});
