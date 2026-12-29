import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
} from "../../../tests/helpers/crewHarness";
import { minutes, settle, wakesThroughInbox } from "../../../tests/helpers/idleLadderHarness";
import type { ReportDeclaration } from "../tasks/taskTurns";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

/**
 * The rule (the captain's pick on outside issue #2074's evaluation, INF-19783,
 * over their choice in INF-1244): a crewmate is asked about a job it left
 * running once, 15 minutes after its last turn ended, whatever restarts come
 * between - and never while the job is over, or that turn named a check-back,
 * a wait on the captain or finished work.
 *
 * A bounded check on the real host (a CrewSupervisor over its saved record):
 * every sequence of three of the events below, eight minutes apart so that
 * 15 minutes spans them, then a quiet stretch, read every minute. The minute
 * the question is due is worked out from the sequence alone.
 */
const STEP = 8;
const TAIL = 20;
const ASK_AFTER = 15;
const COMMAND = "pnpm test:unit && pnpm test:phone";

const REPORTS: Record<string, ReportDeclaration | undefined> = {
  "a turn": undefined,
  "a turn naming a check-back": { checkBack: { minutes: 600, waitingFor: "the tests" } },
  "a turn waiting on the captain": { wait: { reason: "Pick the colour" } },
  "a turn finishing the work": { finished: true },
};
const EVENTS = [...Object.keys(REPORTS), "nothing", "a restart", "the job's end"];
const CASES = EVENTS.flatMap((one) =>
  EVENTS.flatMap((two) => EVENTS.map((three): [string, string, string] => [one, two, three])),
);

/** The minute the question is due, counted from the first turn's end; undefined when never. */
function dueAt(events: string[]): number | undefined {
  let from: number | undefined = 0;
  for (let minute = 0; minute <= events.length * STEP + TAIL; minute++) {
    if (from !== undefined && minute - from >= ASK_AFTER) return minute;
    const event = minute % STEP === 0 ? events[minute / STEP] : undefined;
    if (event === "the job's end") return undefined;
    if (event !== undefined && event in REPORTS)
      from = REPORTS[event] === undefined ? minute : undefined;
  }
  return undefined;
}

async function askedAt(events: string[]): Promise<number[]> {
  const clock = { now: Date.now() };
  const now = () => clock.now;
  let running = true;
  const startedAt = clock.now;
  const jobs = {
    now,
    hasRunningJobs: () => running,
    oldestRunningJob: () =>
      running ? { jobId: "tests-1", command: COMMAND, startedAt } : undefined,
  };
  let crewmate = fakeCrewmate();
  const first = wakesThroughInbox(setup(crewmate, jobs));
  let { supervisor } = first;
  let specs: CrewmateSpec[] = first.specs;
  const { taskId } = await supervisor.intake.commission({ title: "Job", intent: intentOf("Go") });
  await settle();
  await endTurn(crewmate, taskId, "The tests run in the background.");
  const start = clock.now;
  const asked: number[] = [];

  const apply = async (event: string) => {
    if (event === "the job's end") running = false;
    if (event === "a restart") {
      supervisor.disposeAll();
      crewmate = fakeCrewmate();
      specs = [];
      const next = crewmate;
      const { paths, db, workspace, inbox } = first;
      supervisor = reboot(
        { paths, db, workspace },
        vi.fn(async () => next),
        { ...jobs, specs, inbox },
      );
      wakesThroughInbox({ supervisor, inbox, ops: [] });
    }
    if (!(event in REPORTS)) return;
    await supervisor.steer.steerCrewmate(taskId, "Rebase onto main.");
    await settle();
    const words = "The branch is rebased onto main.";
    const declared = REPORTS[event];
    if (declared) specs.at(-1)?.onReport?.(words, undefined, declared);
    await endTurn(crewmate, taskId, words);
  };

  for (let minute = 0; minute <= events.length * STEP + TAIL; minute++) {
    clock.now = start + minutes(minute);
    const before = crewmate.promptCalls.length;
    supervisor.watch.reconcileIdle(clock.now);
    await supervisor.watch.sweepGates(clock.now);
    await settle();
    const told = crewmate.promptCalls.slice(before);
    for (const words of told)
      if (words.includes("Report again with check_back")) asked.push(minute);
    if (told.length > 0) await endTurn(crewmate, taskId, "Not waiting on it.");
    const event = minute % STEP === 0 ? events[minute / STEP] : undefined;
    if (event !== undefined) await apply(event);
  }
  supervisor.disposeAll();
  return asked;
}

describe("the question about a job a turn left running", () => {
  it.each(CASES)(
    "comes once, 15 minutes after the last turn ended: %s, then %s, then %s",
    async (...events) => {
      const due = dueAt(events);
      expect(await askedAt(events)).toEqual(due === undefined ? [] : [due]);
    },
  );
});
