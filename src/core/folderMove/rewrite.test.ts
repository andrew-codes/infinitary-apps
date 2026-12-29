import { join, posix, sep, win32 } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { watchStatements } from "../../../tests/helpers/statementRuns";
import { openDatabase, openDatabaseForStart, openInMemoryDatabase } from "../storage/db";
import { sqliteThread } from "../storage/sqliteThread";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { writeMoveRecord } from "./record";
import { rewriteDatabases } from "./rewrite";

/**
 * INF-416 piece C (finding R8): a folder move rewrites every task's project
 * folder and working copy, and keeps a placed task's conversation file.
 * A home that already moved, and so still names the older folder on that
 * row, is repaired the next time it opens.
 */

type TaskPath = {
  id: string;
  repo_dir: string;
  worktree_dir: string;
  session_file: string | null;
};

function readTasks(dir: string): TaskPath[] {
  const db = openDatabase(dir);
  try {
    return db
      .prepare(
        `SELECT t.id, t.repo_dir, t.worktree_dir, x.session_file
         FROM tasks t LEFT JOIN task_execution x ON x.task_id = t.id ORDER BY t.id`,
      )
      .all() as TaskPath[];
  } finally {
    db.close();
  }
}

function seedMovedHome(dir: string, from: string, to: string): void {
  const db = openDatabase(dir);
  try {
    const tasks = new TaskService({ db });
    // A task held here: the older move already rewrote all three paths.
    seedTask(tasks, {
      id: "here",
      title: "Here",
      repoDir: join(to, "fleet", "site"),
      worktreeDir: join(to, "worktrees", "here"),
      sessionFile: join(to, "crewmates", "here", "sessions", "pi.jsonl"),
      status: "idle",
    });
    // A task held on another computer. Its project folder and working copy
    // name this Mac, and were left in the older folder. Its conversation
    // file is stored as a path into that same folder: the value a prefix
    // rewrite would change, which must keep naming the other computer's file.
    seedTask(tasks, {
      id: "placed",
      title: "Placed",
      deviceId: "mini",
      repoDir: join(from, "fleet", "site"),
      worktreeDir: join(from, "worktrees", "placed"),
      sessionFile: join(from, "crewmates", "placed", "sessions", "pi.jsonl"),
      status: "idle",
    });
  } finally {
    db.close();
  }
}

afterEach(() => vi.restoreAllMocks());

describe("the folder move's rewrite of a task's folders", () => {
  it("rewrites a placed task's project folder and working copy, and keeps its conversation file", () => {
    const from = scratchDir("infinitary-rewrite-from-");
    const staged = scratchDir("infinitary-rewrite-staged-");
    const to = join(scratchDir("infinitary-rewrite-to-"), "home");
    seedMovedHome(staged, from, from);
    rewriteDatabases(staged, [from], to);

    expect(readTasks(staged)).toEqual([
      {
        id: "here",
        repo_dir: join(to, "fleet", "site"),
        worktree_dir: join(to, "worktrees", "here"),
        session_file: join(to, "crewmates", "here", "sessions", "pi.jsonl"),
      },
      {
        id: "placed",
        repo_dir: join(to, "fleet", "site"),
        worktree_dir: join(to, "worktrees", "placed"),
        session_file: join(from, "crewmates", "placed", "sessions", "pi.jsonl"),
      },
    ]);
  });

  it("repairs a home that already moved, and leaves a folder the person kept", () => {
    const from = scratchDir("infinitary-rewrite-older-");
    const kept = scratchDir("infinitary-rewrite-kept-");
    const home = scratchDir("infinitary-rewrite-home-");
    seedMovedHome(home, from, home);
    seedMovedHome(kept, from, kept);
    const at = "2026-08-01T00:00:00.000Z";
    writeMoveRecord(home, { schemaVersion: 1, state: "done", from, to: home, at });
    writeMoveRecord(kept, { schemaVersion: 1, state: "kept-own", from, to: kept, at });

    const repaired = [
      {
        id: "here",
        repo_dir: join(home, "fleet", "site"),
        worktree_dir: join(home, "worktrees", "here"),
        session_file: join(home, "crewmates", "here", "sessions", "pi.jsonl"),
      },
      {
        id: "placed",
        repo_dir: join(home, "fleet", "site"),
        worktree_dir: join(home, "worktrees", "placed"),
        session_file: join(from, "crewmates", "placed", "sessions", "pi.jsonl"),
      },
    ];
    expect(readTasks(home)).toEqual(repaired);
    // Opening again changes nothing.
    expect(readTasks(home)).toEqual(repaired);
    expect(readTasks(kept)).toEqual([
      {
        id: "here",
        repo_dir: join(kept, "fleet", "site"),
        worktree_dir: join(kept, "worktrees", "here"),
        session_file: join(kept, "crewmates", "here", "sessions", "pi.jsonl"),
      },
      {
        id: "placed",
        repo_dir: join(from, "fleet", "site"),
        worktree_dir: join(from, "worktrees", "placed"),
        session_file: join(from, "crewmates", "placed", "sessions", "pi.jsonl"),
      },
    ]);
  });

  // INF-17565: a start holds the main thread under 50 ms at a time while it opens the record, also
  // when the system's file cache holds none of its pages. The repair reads every task's row, so the
  // main thread never makes it, and each move is repaired once.
  it("repairs a moved home once per move at a start, on the database thread", async () => {
    const from = scratchDir("infinitary-rewrite-start-older-");
    const home = scratchDir("infinitary-rewrite-start-home-");
    seedMovedHome(home, from, home);
    const moved = (at: string) =>
      writeMoveRecord(home, { schemaVersion: 1, state: "done", from, to: home, at });
    const placed = {
      repo_dir: join(home, "fleet", "site"),
      worktree_dir: join(home, "worktrees", "placed"),
    };
    const write = vi.spyOn(sqliteThread(), "write");
    const start = async () => {
      const onMainThread: string[] = [];
      const probe = openInMemoryDatabase();
      const restore = watchStatements(probe.prepare("SELECT 1"), ({ source }) =>
        onMainThread.push(source),
      );
      try {
        (await openDatabaseForStart(home)).close();
      } finally {
        restore();
        probe.close();
      }
      expect(onMainThread.filter((sql) => /\b(tasks|task_execution) SET\b/.test(sql))).toEqual([]);
    };

    moved("2026-08-01T00:00:00.000Z");
    await start();
    expect(write).toHaveBeenCalledTimes(1);
    expect(readTasks(home)[1]).toMatchObject(placed);

    await start();
    expect(write).toHaveBeenCalledTimes(1);

    // Another move into this folder leaves its own rows to repair.
    const db = openDatabase(home);
    seedTask(new TaskService({ db }), {
      id: "placed-later",
      title: "Placed later",
      deviceId: "mini",
      repoDir: join(from, "fleet", "site"),
      worktreeDir: join(from, "worktrees", "placed"),
      status: "idle",
    });
    db.close();
    moved("2026-09-01T00:00:00.000Z");
    await start();
    expect(write).toHaveBeenCalledTimes(2);
    expect(readTasks(home)[2]).toMatchObject({ id: "placed-later", ...placed });
  });

  it("repairs a moved home at a start whose database thread fails", async () => {
    const from = scratchDir("infinitary-rewrite-lost-older-");
    const home = scratchDir("infinitary-rewrite-lost-home-");
    seedMovedHome(home, from, home);
    const at = "2026-08-01T00:00:00.000Z";
    writeMoveRecord(home, { schemaVersion: 1, state: "done", from, to: home, at });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(sqliteThread(), "write").mockRejectedValue(new Error("the database thread stopped"));

    const db = await openDatabaseForStart(home);
    try {
      expect(
        db.prepare("SELECT repo_dir, worktree_dir FROM tasks WHERE id = 'placed'").get(),
      ).toEqual({
        repo_dir: join(home, "fleet", "site"),
        worktree_dir: join(home, "worktrees", "placed"),
      });
    } finally {
      db.close();
    }
  });

  // #1550: a home moved from Windows to Linux kept its Windows paths, because the arrive matched
  // them with this computer's separator. The old home is the other kind of computer from this one.
  it("rewrites paths another kind of computer wrote, by that computer's separator, into this computer's form", () => {
    const other = sep === "\\" ? posix : win32;
    const from =
      other === win32
        ? "C:\\Users\\Ada\\AppData\\Roaming\\Infinitary"
        : "/home/ada/.config/Infinitary";
    const staged = scratchDir("infinitary-rewrite-foreign-");
    const db = openDatabase(staged);
    try {
      seedTask(new TaskService({ db }), {
        id: "here",
        title: "Here",
        repoDir: other.join(from, "fleet", "site"),
        worktreeDir: other.join(from, "worktrees", "here"),
        sessionFile: other.join(from, "crewmates", "here", "sessions", "pi.jsonl"),
        status: "idle",
      });
    } finally {
      db.close();
    }
    rewriteDatabases(staged, [from], staged, other.sep);

    expect(readTasks(staged)).toEqual([
      {
        id: "here",
        repo_dir: join(staged, "fleet", "site"),
        worktree_dir: join(staged, "worktrees", "here"),
        session_file: join(staged, "crewmates", "here", "sessions", "pi.jsonl"),
      },
    ]);
  });
});
