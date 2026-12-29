import { join } from "node:path";
import { pathExists } from "./worktreeLink";

/**
 * How the app asks git about a task's own clone where git would start another
 * git in a repository checked out inside it, such as a submodule. That inner
 * git reads the inner repository's own settings, which a command in the
 * container can write, and no setting of the outer one stops it
 * (`cloneSettings.ts`). So the outer git is told to leave inner repositories'
 * files alone, and the app asks each inner one itself, by its own settings.
 */
type CloneCommand =
  | { kind: "run"; args: string[] }
  | { kind: "status"; args: string[] }
  | { kind: "stage-all" };

/** Commands that look into inner repositories and that the app never asks of a clone. */
const REFUSED = new Set(["add", "commit", "stash", "submodule"]);

const LEAVE_INNER = "--ignore-submodules=dirty";

export function asCloneCommand(given: string[]): CloneCommand {
  let at = 0;
  while (given[at] === "-c") at += 2;
  const [command = "", ...rest] = given.slice(at);
  const withoutInner = () => [
    ...given.slice(0, at),
    command,
    LEAVE_INNER,
    ...rest.filter((arg) => !arg.startsWith("--ignore-submodules")),
  ];
  if (command === "status") return { kind: "status", args: withoutInner() };
  if (command === "diff") return { kind: "run", args: withoutInner() };
  if (command === "add" && ["-A", "--all -- ."].includes(rest.join(" ")))
    return { kind: "stage-all" };
  if (REFUSED.has(command))
    throw new Error(`git ${command} looks into the repositories inside a task's clone.`);
  return { kind: "run", args: given };
}

type Git = (dir: string, args: string[]) => Promise<string>;

/** Stages every change in `dir`, as `git add -A` does. `git` answers untrimmed. */
export async function stageAll(
  git: (args: string[], input?: string) => Promise<string>,
): Promise<void> {
  // First, since `update-index` refuses a file whose path is now a folder or leads through a link.
  const gone = await git(["diff-files", "-z", "--name-only", "--diff-filter=D", LEAVE_INNER]);
  if (gone) await git(["update-index", "-z", "--force-remove", "--stdin"], gone);
  const files = await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  // An untracked repository is listed as a folder, and staged by its name as one entry.
  const input = files.replaceAll("/\0", "\0");
  if (input) await git(["update-index", "-z", "--add", "--remove", "--replace", "--stdin"], input);
}

/** Each repository checked out inside `dir` that its index names, with the commit named there. `git` answers untrimmed. */
export async function innerCheckouts(
  git: Git,
  dir: string,
  paths: readonly string[] = [],
): Promise<{ path: string; commit: string }[]> {
  const only = paths.length ? ["--", ...paths] : [];
  const listed = await git(dir, ["ls-files", "-z", "--stage", ...only]);
  const found: { path: string; commit: string }[] = [];
  for (const [, commit = "", path = ""] of listed.matchAll(/160000 ([0-9a-f]+) \d\t([^\0]+)\0/g))
    if (await pathExists(join(dir, path, ".git"))) found.push({ path, commit });
  return found;
}

/**
 * What git answered `args` with, a status of `dir`, and a line in its words
 * for each inner repository holding work of its own, asked of that repository
 * itself. One whose checked-out commit moved is in git's answer already.
 */
export async function withInnerStatus(
  git: Git,
  dir: string,
  args: string[],
  said: string,
): Promise<string> {
  const split = args.includes("--") ? args.indexOf("--") : args.length;
  const flags = args.slice(0, split);
  const end = flags.includes("-z") ? "\0" : "\n";
  const lines = said.split(end).filter(Boolean);
  const untracked = flags.filter((flag) => flag.startsWith("--untracked-files"));
  for (const { path, commit } of await innerCheckouts(git, dir, args.slice(split + 1))) {
    if (lines.some((line) => line.endsWith(` ${path}`))) continue;
    if (!(await git(join(dir, path), ["status", "--porcelain", ...untracked]))) continue;
    lines.push(
      flags.includes("--porcelain=v2")
        ? `1 .M S.M. 160000 160000 160000 ${commit} ${commit} ${path}`
        : ` M ${path}`,
    );
  }
  return lines.map((line) => line + end).join("");
}
