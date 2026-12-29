import { STAY_ACTORS, type StayActor } from "@shared/stayDoors";
import type { StayHold, StayTaker } from "@shared/workStay";
import { describe, expect, it } from "vitest";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// Intent: one holder of a task's stay that every door checks (INF-15980, part
// "stay-holder" of INF-15289's approved plan; docs/helper/stay-holder.md). The rule, in one sentence: only an open stay accepts work; a move,
// a close or a discard takes the open stay and nothing else can, a move gives
// back the same stay or a new open one at its commit, a close ends it, and
// every actor asking while it is taken waits until it is open again or is
// refused, as its row in the actors' table says - a restart included, which
// opens again a stay a close or a discard held.
//
// A bounded check: every sequence of up to BOUND steps, after the task's first
// start, on the real task record and the real holder; after each step every
// actor asks its door, and at the end every actor enters and the stay is let
// go, and what each actor met is compared with the state worked out from the
// steps alone.

const TASK = "gauge-scale";
const ACTORS = Object.keys(STAY_ACTORS) as StayActor[];
type Step =
  | { kind: "take"; taker: StayTaker }
  | { kind: "give"; taker: StayTaker }
  /** The move that holds the stay commits where it lands, as `ComputerMoves` does. */
  | { kind: "commit" }
  /** The close or discard that holds the stay closes the task's record, as `TaskClosing` does. */
  | { kind: "close" }
  /** The task starts again on the computer it is on. */
  | { kind: "start" }
  /**
   * The app restarts: a new record service and holder over the same saved
   * record, whose boot recovers a stay a close or a discard held.
   */
  | { kind: "restart" };
const TAKERS: readonly StayTaker[] = ["move", "close", "discard"];
const STEPS: readonly Step[] = [
  ...TAKERS.map((taker) => ({ kind: "take" as const, taker })),
  ...TAKERS.map((taker) => ({ kind: "give" as const, taker })),
  { kind: "commit" },
  { kind: "close" },
  { kind: "start" },
  { kind: "restart" },
];
const BOUND = 4;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

const WORKSPACE = { repoDir: "/work/gauge", worktreeDir: "", branch: "inf/gauge-scale" };

function start(tasks: TaskService, id: string): void {
  tasks.starts.dispatch(id, { workspace: WORKSPACE, accountId: null, assignee: "crewmate" });
}

/** Runs `step` on the real record; the steps a holder alone takes run only while it holds the stay. */
function run(db: AppDatabase, tasks: TaskService, id: string, step: Step): TaskService {
  const hold = tasks.stays.hold(id);
  if (step.kind === "take") tasks.stays.take(id, step.taker);
  else if (step.kind === "give") tasks.placement.giveStayBack(id, step.taker);
  else if (step.kind === "commit") {
    if (hold.state !== "ending" || hold.taker !== "move") return tasks;
    const to = tasks.get(id)?.deviceId === "mini" ? "studio" : "mini";
    tasks.placement.commitComputerMove(id, {
      deviceId: to,
      ...WORKSPACE,
      move: { from: "home", to, by: "captain", at: 1, phase: "retiring" },
      actor: "captain",
      text: "moved",
    });
  } else if (step.kind === "close") {
    if (hold.state !== "ending" || hold.taker === "move") return tasks;
    tasks.close(id, { status: "dropped", reason: "cancelled", actor: "captain" });
  } else if (step.kind === "start") start(tasks, id);
  else return new TaskService({ db, strict: true, now: () => 1 });
  return tasks;
}

/** The stay the rule gives after `steps`, worked out from the steps alone. */
function expected(steps: readonly Step[]): StayHold {
  let hold: StayHold = { stay: 1, state: "open" };
  for (const step of steps) {
    if (step.kind === "take" && hold.state === "open")
      hold = { stay: hold.stay, state: "ending", taker: step.taker };
    else if (step.kind === "give" && hold.state === "ending" && hold.taker === step.taker)
      hold = { stay: hold.stay, state: "open" };
    else if (step.kind === "commit" && hold.state === "ending" && hold.taker === "move")
      hold = { stay: hold.stay + 1, state: "open" };
    else if (step.kind === "close" && hold.state === "ending" && hold.taker !== "move")
      hold = { stay: hold.stay, state: "ended" };
    else if (step.kind === "start" && hold.state === "ended")
      hold = { stay: hold.stay, state: "open" };
    // A close or a discard lives only in the process that ran it; its task's record is still open here.
    else if (step.kind === "restart" && hold.state === "ending" && hold.taker !== "move")
      hold = { stay: hold.stay, state: "open" };
  }
  return hold;
}

/** What `actor` meets at its door for a stay standing as `hold`, typed from the rule. */
function met(hold: StayHold, actor: StayActor): "pass" | "wait" | "refused" {
  if (hold.state === "open") return "pass";
  // A closed task's working copy takes the close's own orders, which save its work home and remove it.
  if (hold.state === "ended") return actor === "working-copy-order" ? "pass" : "refused";
  return STAY_ACTORS[actor].ending === "queue" ? "wait" : "refused";
}

/** Lets every settled promise's reactions run. */
async function drain(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe("a task's stay holder (INF-15980)", () => {
  it(`opens, takes, gives back, renews and ends the stay, and every door answers by it, for every sequence of up to ${BOUND} steps (bounded check)`, async () => {
    const db = openInMemoryDatabase();
    let tasks = new TaskService({ db, strict: true, now: () => 1 });
    let cases = 0;
    for (let length = 0; length <= BOUND; length += 1)
      for (const steps of sequences(length)) {
        const id = `${TASK}-${cases}`;
        const words = JSON.stringify(steps);
        seedTask(tasks, { id, title: "Show the gauge's scale", status: "queued" });
        start(tasks, id);
        for (const [index, step] of steps.entries()) {
          tasks = run(db, tasks, id, step);
          const hold = expected(steps.slice(0, index + 1));
          expect(tasks.stays.hold(id), words).toEqual(hold);
          for (const actor of ACTORS)
            expect(tasks.stays.door(id, actor).kind, `${words} ${actor}`).toBe(met(hold, actor));
        }

        // Every actor enters now: one that queues behind a taken stay goes on
        // only once it is let go, and then passes; every other answers at once.
        const hold = expected(steps);
        const answers = new Map<StayActor, string>();
        for (const actor of ACTORS)
          void tasks.stays.enter(id, actor).then((answer) => answers.set(actor, answer.kind));
        await drain();
        for (const actor of ACTORS) {
          const now = met(hold, actor);
          expect(answers.get(actor), `${words} ${actor} on entering`).toBe(
            now === "wait" ? undefined : now,
          );
        }
        if (hold.state === "ending") {
          tasks.placement.giveStayBack(id, hold.taker ?? "move");
          await drain();
          for (const actor of ACTORS)
            if (met(hold, actor) === "wait")
              expect(answers.get(actor), `${words} ${actor} once let go`).toBe("pass");
        }
        cases += 1;
      }
    // 1 + 10 + 10² + 10³ + 10⁴ sequences.
    expect(cases).toBe(11111);
  }, 600_000);

  // The move's own working copy orders and a close its steps start pass; a switch or a reopen a
  // listener starts inside the move's steps still meets the hold (the let-go tests in placedMoveLetGo).
  it("lets what holds the stay pass its working copy and close doors, and meet the hold at every other", async () => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => 1 });
    seedTask(tasks, { id: TASK, title: "Show the gauge's scale", status: "queued" });
    start(tasks, TASK);
    expect(tasks.stays.take(TASK, "move")).toBe(true);
    // A close while the move holds it: refused for anyone else, nothing taken.
    expect(tasks.stays.take(TASK, "close")).toBe(false);
    for (const actor of ACTORS) {
      const own = actor === "working-copy-order" || actor === "close";
      expect(await tasks.stays.asHolder(TASK, async () => tasks.stays.door(TASK, actor).kind)).toBe(
        own ? "pass" : met(tasks.stays.hold(TASK), actor),
      );
      expect(tasks.stays.door(TASK, actor).kind).toBe(met(tasks.stays.hold(TASK), actor));
    }
    const answer = tasks.stays.door(TASK, "account-switch");
    expect(answer.kind === "refused" && answer.words).toBe(
      `Refused: task ${TASK}'s move to another computer holds its stay 1, so switching its account was not done. Ask again once the move to another computer ends.`,
    );
  });

  // What a landed move starts, such as the crewmate's first turn there, keeps the move's async
  // context: its failure closes the task only once the move retired the copy it left.
  it("makes a close wait for a landed move's last step, asked from inside that move too", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => 1 });
    seedTask(tasks, { id: TASK, title: "Show the gauge's scale", status: "queued" });
    start(tasks, TASK);
    const passed: string[] = [];
    let closing: Promise<unknown> = Promise.resolve();
    await tasks.stays.asHolder(TASK, async () => {
      expect(tasks.stays.take(TASK, "move")).toBe(true);
      run(db, tasks, TASK, { kind: "commit" });
      for (const actor of ACTORS)
        expect(tasks.stays.door(TASK, actor).kind, actor).toBe(actor === "close" ? "wait" : "pass");
      closing = tasks.stays.enter(TASK, "close").then((door) => passed.push(door.kind));
      await drain();
      expect(passed).toEqual([]);
    });
    await closing;
    expect(passed).toEqual(["pass"]);
  });
});
