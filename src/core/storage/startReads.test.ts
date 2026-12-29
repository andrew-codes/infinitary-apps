import { BOARD_RECENT_MS } from "@shared/tasks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { watchStatements } from "../../../tests/helpers/statementRuns";
import { TaskService } from "../tasks/taskService";
import { type AppDatabase, openDatabase } from "./db";
import { sqliteThread } from "./sqliteThread";
import { startReadsAhead } from "./startReads";
import { recordsOfTasks } from "./taskRecords";

const NOW = 1_800_000_000_000;
const OLD = NOW - 2 * BOARD_RECENT_MS;

let db: AppDatabase;
let tasks: TaskService;
let clock = OLD;

beforeEach(() => {
  db = openDatabase(scratchDir("infinitary-start-reads-"));
  tasks = new TaskService({ db, strict: true, now: () => clock });
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

function file(id: string, at: number, options: { parentId?: string; closed?: boolean } = {}) {
  clock = at;
  const { closed = false, ...rest } = options;
  tasks.create({ id, title: `Chart ${id}`, prompt: "Chart it", repoId: null, ...rest });
  if (closed) tasks.close(id, { status: "done", reason: "answered", actor: "captain" });
}

/** The tasks whose records the database thread has read so far. */
function readAhead(through: { mock: { calls: unknown[][] } }): string[] {
  return through.mock.calls
    .filter(([, sql]) => sql === recordsOfTasks("task_records"))
    .flatMap(([, , params]) => JSON.parse(String((params as string[])[0])))
    .sort();
}

// INF-17647: with none of the record in the system's file cache, the start's
// idle sweep and the board's first read waited for the disk on the main thread.
it("reads what the sweep needs first, then what the board shows, and nothing on the main thread", async () => {
  file("survey", OLD);
  file("soundings", OLD, { parentId: "survey", closed: true });
  tasks.close("survey", { status: "done", reason: "answered", actor: "captain" });
  file("origin", OLD, { closed: true });
  file("almanac", OLD, { closed: true });
  file("unrelated", OLD, { closed: true });
  // The part closed this week, the work it belongs to before.
  file("regatta", OLD);
  file("tides", NOW, { parentId: "regatta", closed: true });
  clock = OLD;
  tasks.close("regatta", { status: "done", reason: "answered", actor: "captain" });
  file("harbour", OLD);
  file("gauge", NOW, { parentId: "harbour" });
  // Work closed with a part still planned under it.
  clock = OLD;
  tasks.close("harbour", { status: "done", reason: "answered", actor: "captain" });
  tasks.graph.link("survey", "gauge", "blocks", "firstmate");
  tasks.graph.link("tides", "origin", "discovered-from", "firstmate");
  tasks.graph.link("almanac", "tides", "related", "firstmate");

  const through = vi.spyOn(sqliteThread(), "through");
  const onMainThread: string[] = [];
  const restore = watchStatements(db.prepare("SELECT 1"), (run) => onMainThread.push(run.source));
  try {
    const reads = startReadsAhead(db, NOW - BOARD_RECENT_MS);
    await reads.sweep;
    // The live tasks' own records are read before this (`readLiveTasksAhead`).
    expect(readAhead(through)).toEqual(["harbour", "soundings", "survey"]);
    await reads.board;
    expect(readAhead(through)).toEqual([
      "almanac",
      "harbour",
      "origin",
      "regatta",
      "soundings",
      "survey",
      "tides",
    ]);
    await reads.stop();
  } finally {
    restore();
  }
  expect(onMainThread).toEqual([]);
});

it("asks for nothing more once stopped, and closes its copy of the record", async () => {
  file("tides", NOW, { closed: true });
  const thread = sqliteThread();
  const through = vi.spyOn(thread, "through");
  const all = vi.spyOn(thread, "all");
  const close = vi.spyOn(thread, "close");
  const reads = startReadsAhead(db, NOW - BOARD_RECENT_MS);
  await reads.stop();
  expect(close).toHaveBeenCalledTimes(1);
  expect(through).not.toHaveBeenCalled();
  expect(all).not.toHaveBeenCalled();
  await Promise.all([reads.sweep, reads.board]);
});

it("lets the start go on when a read fails, says so, and still closes its copy", async () => {
  file("tides", NOW, { closed: true });
  const thread = sqliteThread();
  vi.spyOn(thread, "all").mockRejectedValueOnce(new Error("disk I/O error"));
  const close = vi.spyOn(thread, "close");
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  const through = vi.spyOn(thread, "through");
  const reads = startReadsAhead(db, NOW - BOARD_RECENT_MS);
  await reads.sweep;
  await reads.board;
  expect(warned.mock.calls).toEqual([
    ["[start] could not read the record ahead: Error: disk I/O error"],
  ]);
  // The board's own share does not depend on the sweep's.
  expect(readAhead(through)).toEqual(["tides"]);
  await reads.stop();
  expect(close).toHaveBeenCalledTimes(1);
});
