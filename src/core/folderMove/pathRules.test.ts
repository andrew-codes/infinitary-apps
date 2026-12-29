import { join, posix, sep, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";

/**
 * #1550 (and #681): a home moved from Windows to Linux kept the old home's
 * Windows paths for its personal workspace and its tasks' working copies,
 * because the arrive matched them with this computer's separator. A home
 * that already moved so is repaired the next time it opens. The old home is
 * the other kind of computer from the one the test runs on.
 */
const other = sep === "\\" ? posix : win32;
const oldData =
  other === win32 ? "C:\\Users\\Ada\\AppData\\Roaming\\Infinitary" : "/home/ada/.config/Infinitary";
// A project that lay outside both folders landed in a folder named after its whole old path.
const landedApi = (home: string) =>
  join(home, "fleet", other === win32 ? "D:\\work\\api" : "/srv/work/api");

type Saved = {
  personal: string;
  api: string;
  worktree: string;
  repoDir: string;
  session: string;
};

function read(home: string): Saved {
  const db = openDatabase(home);
  try {
    const path = (id: string) =>
      (db.prepare("SELECT path FROM repos WHERE id = ?").get(id) as { path: string }).path;
    const task = db
      .prepare("SELECT repo_dir, worktree_dir FROM tasks WHERE id = 'task-1'")
      .get() as { repo_dir: string; worktree_dir: string };
    const setting = db
      .prepare("SELECT value FROM settings WHERE key = 'firstmate-session-file'")
      .get() as { value: string };
    return {
      personal: path("personal"),
      api: path("api"),
      worktree: task.worktree_dir,
      repoDir: task.repo_dir,
      session: JSON.parse(setting.value) as string,
    };
  } finally {
    db.close();
  }
}

/** The record as an arrive from the other kind of computer left it before the fix. */
function seedArrivedHome(home: string): void {
  const db = openDatabase(home);
  try {
    const repo = db.prepare(
      "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, delivery, autonomy, rigor, kind) VALUES (?, ?, ?, 1, ?, NULL, ?, ?, 'standard', ?)",
    );
    repo.run(
      "personal",
      other.join(oldData, "fleet", "personal"),
      "personal",
      "init",
      "local-only",
      1,
      "personal",
    );
    repo.run("api", landedApi(home), "api", "adopt", "direct-pr", 0, "project");
    seedTask(new TaskService({ db }), {
      id: "task-1",
      title: "Fix the footer",
      repoDir: landedApi(home),
      worktreeDir: other.join(oldData, "worktrees", "task-1"),
      status: "idle",
    });
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(
      "firstmate-session-file",
      JSON.stringify(other.join(oldData, "firstmate", "sessions", "rolling.jsonl")),
    );
  } finally {
    db.close();
  }
}

describe("the repair of a home moved from another kind of computer", () => {
  it("names this data folder in this computer's form at the next open, and keeps a project's landed folder", () => {
    const home = scratchDir("infinitary-foreign-home-");
    seedArrivedHome(home);

    const repaired: Saved = {
      personal: join(home, "fleet", "personal"),
      api: landedApi(home),
      worktree: join(home, "worktrees", "task-1"),
      repoDir: landedApi(home),
      session: join(home, "firstmate", "sessions", "rolling.jsonl"),
    };
    expect(read(home)).toEqual(repaired);
    // Opening again changes nothing.
    expect(read(home)).toEqual(repaired);
  });
});
