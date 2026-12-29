import { join } from "node:path";
import type { ComputerMove } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import Database from "better-sqlite3";
import { afterAll, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { openDatabase } from "../storage/db";
import { movingOffLine } from "./movingOffLine";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// docs/heavy-runs.md, "A task that moves": a task's heavy runs leave a computer's
// line exactly while its move off that computer waits for a safe pause, unless it was
// asked while the computer was out of reach or the task's own independent review is
// open. The list is kept between task writes (INF-17248), so the rule is checked
// against every order of the writes that move a task on or off it.
//
// A bounded check: every sequence of BOUND steps, on the real task record in a file two
// connections share, as the app and its record process share it. The list is read before
// the first step and after each, so every shorter sequence is checked too and a step that
// failed to drop the kept list answers the one before it. What the list should hold is followed by hand from
// the steps, never read back.

const BOUND = 3;
const MINI = "mac-mini";
const STEPS = [
  "move",
  "move-while-away",
  "move-crosses",
  "move-cancelled",
  "review-opens",
  "review-closes",
  /** Another connection commits the move's cancel, as another process of the app would. */
  "cancelled-elsewhere",
  /** A caller's transaction asks for the move, reads the list and rolls back. */
  "move-rolled-back",
] as const;
type Step = (typeof STEPS)[number];

const folder = scratchDir("moving-off-line-");
const db = openDatabase(folder);
const other = new Database(join(folder, "firstmate.db"));
const tasks = new TaskService({ db, strict: true });
afterAll(() => {
  other.close();
  db.close();
});

const move = (more: Partial<ComputerMove> = {}): ComputerMove => ({
  from: RUNS_ON_THIS_MAC,
  to: MINI,
  by: "captain",
  at: 1,
  phase: "waiting",
  ...more,
});

class RolledBack extends Error {}

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

let index = 0;
const seeded = (more: { parentId?: string; review?: true } = {}) =>
  seedTask(tasks, {
    id: `${more.review ? "review" : "task"}-${index++}`,
    title: more.review ? "Review the journey suite fix" : "Run the journey suite",
    status: "running",
    ...(more.parentId ? { parentId: more.parentId } : {}),
    ...(more.review ? { shape: { kind: "review" as const } } : {}),
  }).id;

/** Plays one step on the record and answers whether the task's move waits after it. */
function play(step: Step, taskId: string, waits: boolean, reviews: string[]): boolean {
  switch (step) {
    case "move":
      tasks.placement.setComputerMove(taskId, move());
      return true;
    case "move-while-away":
      tasks.placement.setComputerMove(
        taskId,
        move({ away: { head: "4f0c2a8e6b1d4c3e9a572d8f1e0b7c64a1b2c3d4" } }),
      );
      return false;
    case "move-crosses":
      tasks.placement.setComputerMove(taskId, move({ phase: "moving" }));
      return false;
    case "move-cancelled":
      tasks.placement.setComputerMove(taskId, null);
      return false;
    case "review-opens":
      reviews.push(seeded({ parentId: taskId, review: true }));
      return waits;
    case "review-closes": {
      const review = reviews.pop();
      if (review) tasks.close(review, { status: "dropped", reason: "cancelled", actor: "host" });
      return waits;
    }
    case "cancelled-elsewhere":
      other
        .prepare(
          "UPDATE task_placement_requests SET value_json = json_remove(value_json, '$.computer_move') WHERE task_id = ?",
        )
        .run(taskId);
      return false;
    case "move-rolled-back":
      expect(() =>
        db.transaction(() => {
          tasks.placement.setComputerMove(taskId, move());
          expect(movingOffLine(tasks, RUNS_ON_THIS_MAC).includes(taskId)).toBe(!reviews.length);
          throw new RolledBack();
        })(),
      ).toThrow(RolledBack);
      return waits;
  }
}

it(`lists a task as leaving the line exactly while its move waits and no review of it is open, after every sequence of ${BOUND} steps`, () => {
  let checked = 0;
  for (const sequence of sequences(BOUND)) {
    const taskId = seeded();
    const reviews: string[] = [];
    let waits = false;
    expect(movingOffLine(tasks, RUNS_ON_THIS_MAC)).toEqual([]);
    for (const [at, step] of sequence.entries()) {
      waits = play(step, taskId, waits, reviews);
      expect(
        movingOffLine(tasks, RUNS_ON_THIS_MAC),
        `${sequence.slice(0, at + 1).join(", ")}`,
      ).toEqual(waits && reviews.length === 0 ? [taskId] : []);
    }
    expect(movingOffLine(tasks, MINI)).toEqual([]);
    tasks.placement.setComputerMove(taskId, null);
    checked += 1;
  }
  expect(checked).toBe(8 ** 3);
}, 20_000);

// INF-17248: a hundred held claims ask again in one turn when the line's places move.
it("reads no task row again while no task was written", () => {
  const taskId = seeded();
  tasks.placement.setComputerMove(taskId, move());
  seeded({ parentId: taskId, review: true });
  movingOffLine(tasks, RUNS_ON_THIS_MAC);
  const { result, runs } = statementsDuring(db, () => {
    for (let ask = 0; ask < 3; ask += 1) movingOffLine(tasks, RUNS_ON_THIS_MAC);
    return movingOffLine(tasks, RUNS_ON_THIS_MAC);
  });
  expect(result).toEqual([]);
  expect([...new Set(runs.map((run) => run.source))]).toEqual(["PRAGMA data_version"]);
});
