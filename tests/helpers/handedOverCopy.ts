import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { handOverCopy } from "../../src/core/homeMove/handOverCopies";
import { HandOverJournal } from "../../src/core/homeMove/handOverJournal";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git";

/**
 * A crewmate's work in a working copy, one thing at a time, for the tests of
 * what a hand-over brings into the project folder. Each leaves git naming
 * something no commit or tree of the branch holds: a file version only the
 * index names, or a commit only the history log names.
 */

const commit = (copy: string, message: string, ...args: string[]) =>
  git(copy, [...APP_GIT_IDENTITY, "commit", "--quiet", "--all", "-m", message, ...args]);

/** Each piece of work, given text no other piece writes. `page.html` is a file the branch holds. */
export const WORK = {
  commit: async (copy: string, text: string) => {
    writeFileSync(join(copy, "page.html"), `${text}\n`);
    await commit(copy, "fix: greet again");
  },
  /** Leaves the commit it replaces on the history log alone. */
  amend: async (copy: string, text: string) => {
    writeFileSync(join(copy, "page.html"), `${text}\n`);
    await commit(copy, "fix: greet anew", "--amend");
  },
  /** Leaves the commit it drops on the history log alone. */
  drop: async (copy: string) => {
    await git(copy, ["reset", "--quiet", "--hard", "HEAD~1"]);
  },
  stage: async (copy: string, text: string) => {
    writeFileSync(join(copy, "page.html"), `${text} staged\n`);
    await git(copy, ["add", "page.html"]);
  },
  /** `git add -N`: the index names an empty file, which the project may not hold. */
  later: async (copy: string, text: string) => {
    const name = `${text.replaceAll(" ", "-")}.txt`;
    writeFileSync(join(copy, name), `${text}\n`);
    await git(copy, ["add", "--intent-to-add", name]);
  },
  /**
   * A rebase onto a commit that changed the same line, its conflict resolved:
   * the index keeps the branch's own version from before the rebase.
   */
  rebase: async (copy: string, text: string) => {
    const branch = await git(copy, ["symbolic-ref", "--short", "HEAD"]);
    writeFileSync(join(copy, "page.html"), `${text} ours\n`);
    await commit(copy, "fix: greet our way");
    await git(copy, ["checkout", "--quiet", "-b", "theirs", "HEAD~1"]);
    writeFileSync(join(copy, "page.html"), `${text} theirs\n`);
    await commit(copy, "fix: greet their way");
    await git(copy, ["checkout", "--quiet", branch]);
    // The rebase stops at the conflict, which is how it ends with an error.
    await git(copy, [...APP_GIT_IDENTITY, "rebase", "--quiet", "theirs"]).catch(() => "");
    writeFileSync(join(copy, "page.html"), `${text} both\n`);
    await git(copy, ["add", "page.html"]);
    await git(copy, [...APP_GIT_IDENTITY, "rebase", "--continue"], {
      env: { GIT_EDITOR: "true" },
    });
    await git(copy, ["branch", "--quiet", "-D", "theirs"]);
  },
} as const;

/**
 * In a first mate's data folder `root`: a project folder whose branch has
 * `commits` commits, a work service's bare clone of it, and a task's working
 * copy of that clone.
 */
export async function serviceCopy(
  root: string,
  commits: number,
  format: "sha1" | "sha256" = "sha1",
) {
  const project = join(root, "project");
  const clone = join(root, "work", "repos", "clone");
  const copy = join(root, "work", "worktrees", "t1");
  await git(root, [
    "init",
    "--quiet",
    "--initial-branch=main",
    `--object-format=${format}`,
    project,
  ]);
  for (let n = 0; n < commits; n++) {
    writeFileSync(join(project, "page.html"), `start ${n}\n`);
    await git(project, ["add", "-A"]);
    await git(project, [...APP_GIT_IDENTITY, "commit", "--quiet", "-m", `chore: start ${n}`]);
  }
  mkdirSync(dirname(clone), { recursive: true });
  await git(root, ["clone", "--quiet", "--bare", project, clone]);
  await git(clone, ["worktree", "add", "--quiet", "-b", "inf/fix-title", copy]);
  return { project, copy };
}

/** Re-links the copy `serviceCopy` made to its project, and answers how it went, with what it said. */
export async function relinkCopy(root: string): Promise<string> {
  const lines: string[] = [];
  const how = await handOverCopy(
    {
      copy: join(root, "work", "worktrees", "t1"),
      project: join(root, "project"),
      task: "t1",
      aside: join(root, "aside"),
      pack: join(root, "packs", "t1.pack"),
    },
    new HandOverJournal([], () => {}, join(root, "made-since")),
    (line) => lines.push(line),
  );
  return [how, ...lines].join("\n");
}

/** Sets the service's clone aside, as a hand-over's end does. */
export function setCloneAside(root: string): void {
  const aside = join(root, "moved-away", "move-1", "work", "repos");
  mkdirSync(dirname(aside), { recursive: true });
  renameSync(join(root, "work", "repos"), aside);
}

/**
 * Takes out of the project what only the copy's index and history log name,
 * as a hand-over before `carryNamed` left it: the branch's commits and the
 * index's tree there, and the index and log naming more. That version
 * unpacked a copy with a file marked to be added later instead.
 */
export async function leaveAsBefore(copy: string, project: string): Promise<void> {
  const admin = await git(copy, ["rev-parse", "--absolute-git-dir"]);
  const tree = await git(copy, ["write-tree"]);
  const index = readFileSync(join(admin, "index"));
  const log = join(admin, "logs", "HEAD");
  renameSync(log, `${log}.kept`);
  rmSync(join(admin, "index"));
  await git(copy, ["read-tree", tree]);
  await git(project, ["gc", "--quiet", "--prune=now"]);
  writeFileSync(join(admin, "index"), index);
  renameSync(`${log}.kept`, log);
}

/** What git's own whole check finds the project lacks of what its working copies name, one line each. */
export async function lacks(project: string): Promise<string[]> {
  return git(project, ["fsck", "--connectivity-only", "--no-dangling", "--no-progress"]).then(
    () => [],
    (caught: { stdout?: string; stderr?: string }) =>
      `${caught.stdout ?? ""}\n${caught.stderr ?? ""}`
        .split("\n")
        .filter((line) => /\b[0-9a-f]{40}\b/.test(line)),
  );
}
