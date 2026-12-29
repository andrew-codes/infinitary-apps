import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ResourceObservation } from "@shared/resources";
import type { MoveEnding } from "@shared/workStay";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { keptLoadRunOf } from "../tasks/keptLoadRuns";
import { movingOffLine } from "../tasks/movingOffLine";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ComputerLoads } from "./computerLoads";
import { LoadLine, workLoadLine } from "./loadLine";
import { MovedPlaces, placesDueOn, placesHeld } from "./movedPlaces";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-15034, the captain: "moving a task should not break continuity of
// anything. it should be almost not perceivable by the user". The rule, in one
// sentence: a waiting run that leaves a line because its task moves is offered
// its place back exactly once, on the computer where the task continues, and
// its crewmate is woken exactly once, whatever way the move ends.
//
// A bounded check: both directions (the home's own line to a computer that
// runs work, and back), every way a move ends, 0, 1 or 2 waiting runs, and
// every sequence up to BOUND steps of the home's orders, lost orders, lost
// answers, home restarts and a second telling of the end around the end. Each
// runs the real lines, the real home receiver, the real task record and the
// real inbox; the link between the computers is stood in, and so are the
// move's own steps, which write the record as `TaskMoves` and
// `SourceConfirmations` do and then tell `MovedPlaces` the end
// (taskMoves.computerMoveEnded.test.ts checks those callers tell it).
// After the sequence, the home sends two orders, as its two-second rounds do,
// and the task's crewmate runs the same commands again.
// Fixture: recorded Mac ps rows, a wrapper (parent 4210) leading each group,
// and a 14-processor reading with 9.5 idle, so an 8-processor run of another
// task runs first on each line and every other run waits.

const BOUND = 2;
const STEPS = [
  /** The home's order reaches the computer that runs work and its answer comes back. */
  "order",
  /** The order never reaches that computer. */
  "order-lost",
  /** That computer answers, and the answer never reaches the home. */
  "answer-lost",
  /** The home's app restarts: a new receiver, remembering nothing it sent. */
  "home-restarts",
  /** Something tells the same end again, as a reopen at the next tick does. */
  "told-again",
] as const;
type Step = (typeof STEPS)[number] | "end";
const ENDS = [
  "landed",
  "failed-before-crossing",
  "failed-after-crossing",
  "cancelled",
  "quit-while-crossing",
] as const;
type End = (typeof ENDS)[number];

const MINI = "mac-mini";
const NAMES: Record<string, string> = { [RUNS_ON_THIS_MAC]: "MacBook Pro", [MINI]: "Mac mini" };
const gib = 1024 ** 3;
const minute = 60_000;
const WALL = Date.parse("2026-11-04T05:41:00Z");
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const rows: ProcessReading[] = [4302, 4304, 4306, 4308, 4310, 4312, 4314, 4316].flatMap(
  (pid) =>
    processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [],
);
const FRONT = { pid: 4302, demand: { cpu: 8, memoryBytes: 4 * gib } };
const LATER = { pid: 4304, demand: { cpu: 4, memoryBytes: gib } };
/** The moving task's runs, in the order they first joined. */
const RUNS = [
  { pid: 4306, demand: { cpu: 2, memoryBytes: gib } },
  { pid: 4308, demand: { cpu: 3, memoryBytes: 2 * gib } },
];
/** The same commands again, from new wrappers on the computer where the task continues. */
const AGAIN = [4310, 4312];
const EXTRA = 4314;
const ELSEWHERE = 4316;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

/** Every sequence up to BOUND steps, with the end at each place in it. */
function* plays(): Generator<Step[]> {
  for (let length = 0; length <= BOUND; length += 1)
    for (const sequence of sequences(length))
      for (let at = 0; at <= length; at += 1)
        yield [...sequence.slice(0, at), "end", ...sequence.slice(at)];
}

const db = openInMemoryDatabase();
const tasks = new TaskService({ db, strict: true });
const inbox = new InboxStore(db);
let index = 0;

/** Plays one sequence; answers what the rule reads after it, or null when its end could not come where it stands. */
async function play(from: string, end: End, runs: number, sequence: readonly Step[]) {
  const to = from === RUNS_ON_THIS_MAC ? MINI : RUNS_ON_THIS_MAC;
  const taskId = `move-${index++}`;
  seedTask(tasks, {
    id: taskId,
    title: "Chart the harbour",
    intent: { goal: "Chart the harbour.", userWords: "Chart the harbour for me." },
    status: "idle",
    ...(from === MINI ? { deviceId: MINI } : {}),
  });
  let clock = 0;
  const lineOptions = (name: string) => ({
    stateFile: join(scratchDir(`moved-places-${name}-`), "holds.json"),
    now: () => clock,
    wallClock: () => WALL + clock,
    processes: async () => rows,
    groupExists: () => true,
  });
  const home = new LoadLine({
    ...lineOptions("home"),
    moving: () => new Set(movingOffLine(tasks, RUNS_ON_THIS_MAC)),
  });
  const mini = workLoadLine(lineOptions("mini"));
  const lineOf = (computer: string) => (computer === MINI ? mini.line : home);
  let link: "deliver" | "order-lost" | "answer-lost" = "deliver";
  let confirmed = false;
  const work = {
    ask: async (_id: string, _channel: string, args: unknown) => {
      if (link === "order-lost") throw new Error("The order never arrived");
      const answer = mini.answer(args);
      if (link === "answer-lost") throw new Error("The answer never arrived");
      return answer;
    },
    inReach: () => true,
    takesCurrentWork: () => true,
    onWorkDevice: () => () => {},
  };
  const receiver = () =>
    new ComputerLoads({
      local: home,
      work,
      overrides: () => [],
      moving: (computer) => movingOffLine(tasks, computer),
      wallClock: () => WALL + clock,
      ended: (computer, ended, at) =>
        tasks.keepLoadRuns(
          ended.map((run) => ({ taskId: run.taskId, run: keptLoadRunOf(run, computer, at) })),
        ),
      places: {
        due: (computer) => placesDueOn(tasks, computer, WALL + clock),
        held: (ids) => placesHeld(tasks, ids),
        takes: () => true,
      },
    });
  let loads = receiver();
  const places = () =>
    new MovedPlaces({
      tasks,
      inbox,
      computerName: (computer) => NAMES[computer] ?? computer,
      resend: (computer) => void loads.refresh(computer === RUNS_ON_THIS_MAC ? null : computer),
      goesOn: () => true,
    });
  let moved = places();
  /** One two-second round: the home's own pass, then its order to the computer that runs work. */
  const round = async (how: typeof link) => {
    clock += 2_000;
    link = how;
    await loads.refresh(null);
    const answered = await loads.refresh(MINI);
    if (from === RUNS_ON_THIS_MAC || answered) confirmed = true;
  };

  for (const line of [home, mini.line]) {
    line.observe(reading, rows);
    await line.forTask("front").claim(FRONT);
  }
  const joined: number[] = [];
  for (const run of RUNS.slice(0, runs)) {
    clock += minute;
    joined.push(clock);
    await lineOf(from).forTask(taskId).claim(run);
  }
  clock += minute;
  for (const line of [home, mini.line]) await line.forTask("later").claim(LATER);

  const at = WALL + clock;
  const move = { from, to, by: "captain" as const, at, phase: "waiting" as const };
  tasks.placement.setComputerMove(taskId, move);
  let told: MoveEnding | undefined;
  const finish = () => {
    if (end === "landed") {
      tasks.placement.setComputerMove(taskId, { ...move, phase: "moving" });
      tasks.placement.commitComputerMove(taskId, {
        deviceId: to === RUNS_ON_THIS_MAC ? null : to,
        repoDir: "/work/harbour",
        worktreeDir: "",
        branch: "inf/chart-harbour",
        move: { ...move, phase: "retiring" },
        actor: "captain",
        text: "moved",
      });
      told = { move: at, outcome: "landed", from, to, by: "captain" };
    } else if (end === "cancelled") {
      tasks.placement.setComputerMove(taskId, null);
      told = { move: at, outcome: "called-off", from, to, by: "captain" };
    } else {
      if (end !== "failed-before-crossing")
        tasks.placement.setComputerMove(taskId, { ...move, phase: "moving" });
      // Infinitary stopped while the work crossed: the home starts again and ends the move.
      if (end === "quit-while-crossing") {
        loads.dispose();
        loads = receiver();
        moved = places();
      }
      const reason = "Mac mini could not open the working copy";
      tasks.placement.setComputerMove(taskId, { ...move, phase: "undoing", problem: reason });
      tasks.placement.setComputerMove(taskId, null);
      told = { move: at, outcome: "stayed", from, to, by: "captain", reason };
    }
    moved.moveEnded(taskId, told);
  };

  try {
    return await settle();
  } finally {
    loads.dispose();
    home.dispose();
    mini.line.dispose();
  }

  async function settle() {
    for (const step of sequence) {
      if (step === "end") {
        // A move crosses only once the line it leaves confirmed it; a cancel may come at any time.
        if (end !== "cancelled" && !confirmed) return null;
        finish();
      } else if (step === "home-restarts") {
        loads.dispose();
        loads = receiver();
        moved = places();
        await round("deliver");
      } else if (step === "told-again") {
        if (told) moved.moveEnded(taskId, told);
        await round("deliver");
      } else await round(step === "order" ? "deliver" : step);
    }
    await round("deliver");
    await round("deliver");

    const here = end === "landed" ? to : from;
    const there = lineOf(here);
    const wakes = inbox.allFor(taskId).flatMap((row) => {
      const facts = row.facts;
      return facts?.kind === "computer-move-ended" ? [facts] : [];
    });
    // A cancel before the line read the move leaves its runs waiting where they were, never left.
    const stayed = lineOf(from)
      .snapshot()
      .runs.some((run) => run.taskId === taskId);
    // The same commands again, the later one first: each takes its own place.
    const ages: number[] = [];
    for (let run = stayed ? -1 : runs - 1; run >= 0; run -= 1) {
      const command = RUNS[run];
      const again = AGAIN[run];
      if (!command || again === undefined) throw new Error("The recorded runs are missing");
      await there.forTask(taskId).claim({ pid: again, demand: command.demand });
    }
    const order = there.snapshot().runs.map((run) => {
      if (run.taskId === taskId) ages.push(run.ageMs ?? -1);
      return run.taskId;
    });
    // A third command of the same size, and one on the computer the task does not run on, join at the back.
    const first = RUNS[0];
    if (!first) throw new Error("The recorded runs are missing");
    const extra = await there.forTask(taskId).claim({ pid: EXTRA, demand: first.demand });
    const elsewhere = await lineOf(here === MINI ? RUNS_ON_THIS_MAC : MINI)
      .forTask(taskId)
      .claim({ pid: ELSEWHERE, demand: first.demand });
    const result = {
      wakes: wakes.map((wake) => (wake.kind === "computer-move-ended" ? wake.computer : "")),
      named: wakes.flatMap((wake) => (wake.kind === "computer-move-ended" ? wake.runs : [])).length,
      order,
      ages,
      expectedAges: joined.map((when) => clock - when),
      extraBehind: extra.ahead,
      elsewhereBehind: elsewhere.ahead,
      left: tasks.get(taskId)?.shape?.line_places ?? [],
      here: NAMES[here],
      taskId,
    };
    return result;
  }
}

describe("a waiting run that leaves a line because its task moves is offered its place back exactly once, on the computer where the task continues, and its crewmate is woken exactly once, whatever way the move ends", () => {
  // One test per run count, so each checks its 86 sequences within the unit cohort's own time limit.
  for (const from of [RUNS_ON_THIS_MAC, MINI])
    for (const end of ENDS)
      it.each([0, 1, 2])(
        `off ${NAMES[from]}, ${end}, with %i waiting runs, every sequence up to ${BOUND} steps around the end`,
        async (runs) => {
          let checked = 0;
          for (const sequence of plays()) {
            const where = `${runs} runs: ${sequence.join(", ")}`;
            const seen = await play(from, end, runs, sequence);
            if (!seen) continue;
            checked += 1;
            expect(seen.wakes, `woken other than once in ${where}`).toEqual([seen.here]);
            expect(seen.left, `a place still on the record in ${where}`).toEqual([]);
            // A move crosses only after its line answered, which brought every run that left;
            // a cancel may come first, and a run that left later is offered without being named.
            if (end !== "cancelled") expect(seen.named, `a run unnamed in ${where}`).toBe(runs);
            // Each run back at its first join: ahead of the run that joined after it, its wait counted on.
            expect(seen.order, `out of place in ${where}`).toEqual([
              "front",
              ...Array(runs).fill(seen.taskId),
              "later",
            ]);
            expect(seen.ages, `its wait restarted in ${where}`).toEqual(seen.expectedAges);
            expect(seen.extraBehind, `a place given twice in ${where}`).toBe(runs + 1);
            expect(seen.elsewhereBehind, `a place on the wrong computer in ${where}`).toBe(1);
          }
          expect(checked).toBeGreaterThan(0);
        },
      );
});
