import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import * as m from "../../src/shared/i18n/messages.generated";
import { englishOf, said } from "../../src/shared/i18n/said";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { feedLine } from "./rails";
import { readSavedData } from "./savedData";
import {
  COPY_TASK,
  FOLDER_TASK,
  GO_ON,
  MID_TURN_FILE,
  movedFolder,
  NEXT_COMMIT,
  START_WORK,
  WAITING_TASK,
  WHERE_FILE,
} from "./scenarios/movedFolder";
import { settingsSection } from "./settings";
import { pressKey, pressWindowKey } from "./windowKeys";

const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["--no-optional-locks", "-C", folder, ...args], { stdio: "pipe" }).toString();

/** Every file under `dir` with its bytes, the entries named in `but` aside. */
function filesUnder(dir: string, but: string[] = []): [string, string][] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !but.includes(file))
    .sort()
    .map((file) => [file, readFileSync(file, "base64")]);
}

/** What a person would find in a working copy: its commit, branch, index and every file. */
function copyState(copy: string) {
  return {
    log: git(copy, "log", "--format=%H %s"),
    branch: git(copy, "symbolic-ref", "HEAD"),
    staged: git(copy, "diff", "--cached", "--binary"),
    status: git(copy, "status", "--porcelain=v1"),
    files: filesUnder(copy, [join(copy, ".git")]),
  };
}

/**
 * Intent: a project whose folder moved can use it there while its tasks are
 * open, and they come along with their unsaved edits (#1808).
 */
test("a project follows its moved folder with its open tasks, one of them mid-turn", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-moved-folder-");
  const place = realpathSync.native(scratchDir("infinitary-moved-place-"));
  const folder = join(place, "meterlab");
  mkdirSync(folder);
  // e2e-fixture: input -- Author the real project file the journey's work changes.
  writeFileSync(join(folder, "reading.txt"), "not read yet\n");
  git(folder, "init", "-q", "-b", "main");
  git(folder, "config", "user.name", "Test");
  git(folder, "config", "user.email", "test@localhost");
  git(folder, "add", ".");
  git(folder, "commit", "-q", "-m", "docs: start the meter");
  const { app, page, mockProvider, close } = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [movedFolder],
  });
  if (!mockProvider) throw new Error("The journey needs its stand-in model.");
  try {
    const { repo } = await page.evaluate(
      (path) => window.infinitary.repos.setup({ kind: "adopt", path }),
      folder,
    );
    const say = async (words: string) => {
      await promptInput(page).fill(words);
      await pressKey(promptInput(page), "Enter");
    };
    const task = (title: string) =>
      readSavedData(userDataDir, (db) => {
        const store = new TaskStore(db);
        const live = [...store.listByStatus("active"), ...store.listByStatus("open")];
        return live.find((record) => record.title === title);
      });
    const record = () => ({
      project: readSavedData(userDataDir, (db) => new RepoRegistry(db, userDataDir).get(repo.id)),
      tasks: [COPY_TASK, FOLDER_TASK, WAITING_TASK].map(task),
    });
    // A task that waits names its project alone, and no folder until it starts.
    const foldersNamed = () => {
      const { project, tasks } = record();
      return [project?.path, ...tasks.map((each) => each?.repoDir)];
    };
    // Told by its words, not through `projects.ts`: the journey selection stops
    // reading a page's hook once over 40 journeys reach it, and 40 reach that helper's.
    const settings = settingsSection(page, "projects");
    const field = settings.getByLabel(m.settingsProjectsFolderLabel());
    /** Settings → Projects → the project, with its Folder field naming `path`, saved. */
    const nameFolder = async (path: string): Promise<void> => {
      if (!(await field.isVisible())) {
        await pressWindowKey(app, ",", ["meta"]);
        await pressKey(page.locator('[role="tab"][id$="-tab-projects"]'), "Enter");
        await settings.getByRole("button", { name: repo.name }).click();
      }
      await field.fill(path);
      await pressKey(field, "Enter");
    };

    await say(`${START_WORK}${repo.name}`);
    // The copy's own turn is held open, and the folder's has ended.
    await expect.poll(() => mockProvider.heldThreadAnswers(), { timeout: 60_000 }).toBe(1);
    await expect
      .poll(() => [task(WAITING_TASK)?.status, task(FOLDER_TASK)?.activity], { timeout: 60_000 })
      .toEqual(["open", "idle"]);
    const copy = task(COPY_TASK)?.worktreeDir ?? "";
    const before = copyState(copy);
    expect(before.status).toBe(" M reading.txt\nA  staged.txt\n?? loose.txt\n");
    const recorded = record();

    // The folder has not moved yet: that is all it says, with three tasks open.
    await nameFolder(place);
    await expect(settings.getByRole("alert")).toHaveText(m.projectsFolderMoveFirst());

    // A fresh clone has the project's commits, but not the started task's work.
    const clone = join(place, "clone");
    git(place, "clone", "-q", folder, clone);
    const moved = join(place, "Work 2027", "meterlab");
    mkdirSync(join(place, "Work 2027"));
    renameSync(folder, moved);
    const onDisk = () => [clone, moved, copy].map((dir) => filesUnder(dir));
    const untouched = onDisk();
    await nameFolder(clone);
    await expect(settings.getByRole("alert")).toHaveText(
      m.projectsFolderLacksWork({ tasks: `${task(COPY_TASK)?.key} "${COPY_TASK}"` }),
    );
    expect(onDisk()).toEqual(untouched);
    expect(record()).toEqual(recorded);

    await nameFolder(moved);
    await expect.poll(foldersNamed).toEqual([moved, moved, moved, ""]);
    await expect(settings.getByRole("alert")).toHaveCount(0);
    expect(copyState(copy)).toEqual(before);
    // Escape goes back to the list of projects, then out of Settings.
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(promptInput(page)).toBeVisible();
    await expect(
      feedLine(page, englishOf(said("projectsFolderFollowed", { project: repo.name, count: 3 }))),
    ).toHaveCount(1);

    // The turn that ran all along goes on, and its git finds the moved folder.
    expect(mockProvider.heldThreadAnswers()).toBe(1);
    mockProvider.releaseThreadAnswer();
    const midTurn = join(git(copy, "rev-parse", "--absolute-git-dir").trim(), MID_TURN_FILE);
    await expect
      .poll(() => [task(COPY_TASK)?.activity, existsSync(midTurn)], { timeout: 60_000 })
      .toEqual(["idle", true]);
    expect(midTurn.startsWith(moved)).toBe(true);
    expect(readFileSync(midTurn, "utf8")).toBe("feat: read the meter\n");

    await say(`${GO_ON}${task(COPY_TASK)?.key}`);
    await expect
      .poll(() => git(copy, "log", "-1", "--format=%s"), { timeout: 60_000 })
      .toBe(`${NEXT_COMMIT}\n`);

    // The task that works in the folder itself goes on in the same conversation, there.
    await say(`${GO_ON}${task(FOLDER_TASK)?.key}`);
    await expect
      .poll(() => readFileSync(join(moved, ".git", WHERE_FILE), "utf8"), { timeout: 60_000 })
      .toBe(`${folder}\n${moved}\n`);
  } finally {
    await close();
  }
});
