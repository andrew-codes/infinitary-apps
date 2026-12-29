import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { lockFolder } from "../helper/lock";
import { readStops, stopsFile, taskStopsCommand } from "../tasks/taskStops";
import { takeStopsLeftHere } from "./leavingStops";
import { MOVED_AWAY_DIR } from "./record";

/**
 * Outside request #2057: after a first mate moves to another computer, each
 * task's registered stops and keeps are still run or decided on the computer
 * that holds them. The computer the move left keeps them, so once its record
 * went aside each task's stops go to that task's folder in its own work,
 * where the new home's close order for the task runs them.
 */

const NOW = () => 1_700_000_000_000;
const BACKUP = {
  label: "the nightly backup",
  check: "launchctl print gui/501/com.example.backup",
  remove: "launchctl bootout gui/501/com.example.backup",
};

/** A data folder whose first mate moved away: its record aside, its work folder beside it. */
function leftHome() {
  const userData = scratchDir("infinitary-leaving-stops-");
  const aside = join(userData, MOVED_AWAY_DIR, "move-1");
  const workDir = join(userData, "work");
  const task = join(aside, "crewmates", "task-1");
  const stops = taskStopsCommand(task, NOW);
  stops.add({ label: "the dev server", command: "kill 4242" });
  const kept = stops.keep(BACKUP).kept;
  if (!kept) throw new Error("the keep was refused");
  mkdirSync(join(aside, "crewmates", "task-2", "sessions"), { recursive: true });
  writeFileSync(join(aside, "crewmates", "task-2", "sessions", "one.jsonl"), "{}\n");
  return { aside, workDir, task, file: readStops(task) };
}

describe("the stops a first mate's move left here", () => {
  it("go to each task's folder in this computer's work, as they were registered", async () => {
    const { aside, workDir, task, file } = leftHome();
    await expect(takeStopsLeftHere(aside, workDir, () => {})).resolves.toEqual(["task-1"]);
    expect(readStops(join(workDir, "tasks", "task-1"))).toEqual(file);
    expect(existsSync(stopsFile(task))).toBe(false);
    // A task that registered none leaves no folder in the work.
    expect(existsSync(join(workDir, "tasks", "task-2"))).toBe(false);
  });

  it("go after the stops the work already holds for that task", async () => {
    const { aside, workDir, file } = leftHome();
    const there = join(workDir, "tasks", "task-1");
    taskStopsCommand(there, NOW).add({ label: "the preview server", command: "kill 5151" });
    const held = readStops(there);
    await expect(takeStopsLeftHere(aside, workDir, () => {})).resolves.toEqual(["task-1"]);
    expect(readStops(there)).toEqual({
      next: 4,
      stops: [...held.stops, { ...file.stops[0], id: "s2" }],
      keeps: [{ ...file.keeps?.[0], id: "s3" }],
    });
  });

  it("stay with the moved record while a run holds the work folder", async () => {
    const { aside, workDir, task, file } = leftHome();
    const release = lockFolder(workDir, { pid: process.ppid, alive: () => true });
    try {
      const lines: string[] = [];
      await expect(takeStopsLeftHere(aside, workDir, (line) => lines.push(line))).resolves.toEqual(
        [],
      );
      expect(readStops(task)).toEqual(file);
      expect(lines).toHaveLength(1);
    } finally {
      release();
    }
  });
});
