import { existsSync, realpathSync } from "node:fs";
import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import { type SaidPart, saidPart } from "@shared/i18n/said";
import { SaidError } from "@shared/i18n/saidError";
import { defaultBranchName, isAncestor, resolveCommit } from "./changeReading";
import { configMatching, git, withWorktreeFiles } from "./git";

/**
 * A task's branch (docs/architecture.md, "A task's branch"): how a new one
 * is named, and which branches are the app's own task branches.
 *
 * A new task's branch is the exact name the first mate wrote. Only an
 * unnamed task gets a title slug and a short code (`nameTaskBranch`). The name
 * is chosen once, when the task's working copy is first made, and the
 * record keeps it until its builder declares the work rebuilt on another
 * branch (`adoptTaskBranch`, docs/forge.md "A rebuild on a new branch").
 *
 * The repository says which task a branch belongs to with a per-branch git
 * setting, `branch.<name>.infinitaryTask=<task id>`, which git moves with a
 * renamed branch and removes with a deleted one. A branch named
 * `fm/task-<id>` from before the mark existed is still the task's.
 */

/** The name every task branch had before the name came from the task: `fm/task-<id>`. */
export const TASK_BRANCH_PREFIX = "fm/task-";

/** The per-branch git setting that names the task a branch belongs to. */
const MARK = "infinitaryTask";

/** Every task's mark, as a pattern for `configMatching`. */
export const TASK_MARKS = `^branch\\..*\\.${MARK.toLowerCase()}$`;

/**
 * The branch a working copy is made on when no name reaches it: a computer
 * that runs work built before names were sent, and a task started before.
 */
export function defaultTaskBranch(taskId: string): string {
  return `${TASK_BRANCH_PREFIX}${taskId}`;
}

/** Where a task's branch starts when the first mate wrote no name: the built-in naming runbook's words. */
export const TITLE_BRANCH_PREFIX = "inf/";

/** A title slug's longest length, in characters, cut at a hyphen (the captain's plan). */
const SLUG_MAX = 48;

/** How many characters of the task's id its branch's code starts with. */
const CODE_START = 4;

/**
 * A title's words as a branch slug: Latin letters (accents dropped) and
 * digits, lowercased, joined by hyphens, cut at a hyphen to `SLUG_MAX`
 * characters. An apostrophe joins its word ("runbook's" is "runbooks").
 * Empty when the text has neither.
 */
export function branchSlug(text: string): string {
  const words =
    text
      .normalize("NFKD")
      .replace(/\p{M}+|['’]/gu, "")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [];
  let slug = "";
  for (const word of words) {
    const longer = slug ? `${slug}-${word}` : word;
    if (longer.length > SLUG_MAX) return slug || word.slice(0, SLUG_MAX);
    slug = longer;
  }
  return slug;
}

/**
 * Why git would refuse `name` as a branch, in words, or undefined when it
 * takes it: the rules of `git check-ref-format --branch`.
 */
function gitRefusal(name: string): string | undefined {
  if (!name) return "is empty";
  if (name === "HEAD") return "is HEAD";
  if (name.startsWith("-")) return "starts with a hyphen";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: git refuses control characters.
  if (/[\x00-\x20\x7f]/.test(name)) return "has a space or a control character";
  if (/[~^:?*[\\]/.test(name)) return "has one of ~ ^ : ? * [ \\";
  if (name.includes("..")) return "has two dots in a row";
  if (name.includes("@{")) return "has @{";
  if (name.startsWith("/") || name.endsWith("/") || name.includes("//"))
    return "starts or ends with a slash, or has two in a row";
  if (name.endsWith(".")) return "ends with a dot";
  if (name.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock")))
    return "has a part that starts with a dot or ends with .lock";
  return undefined;
}

/**
 * Filing checks Git syntax and reserves `fm/task-` names, `infinitary-batch`
 * and its descendants. Ownership and collisions need the destination at start.
 */
export function branchNameRefusal(name: string): string | undefined {
  const refused = gitRefusal(name);
  if (refused) return `The branch name "${name}" ${refused}; git takes no such branch name.`;
  if (name.startsWith(TASK_BRANCH_PREFIX))
    // i18n-exempt: the agent receives this refusal when filing a branch or declaring a rebuild.
    return `The branch name "${name}" starts with ${TASK_BRANCH_PREFIX}, which the app keeps for existing tasks.`;
  if (name === BATCH_BRANCH_PREFIX.slice(0, -1) || name.startsWith(BATCH_BRANCH_PREFIX))
    return `The branch name "${name}" starts with ${BATCH_BRANCH_PREFIX}, which the app keeps for its batches.`;
  return undefined;
}

/** The stem of an unnamed task, from its title or, without slug characters, its key. */
export function taskBranchStem(task: { id: string; key: string; title: string }): string {
  return `${TITLE_BRANCH_PREFIX}${branchSlug(task.title) || branchSlug(task.key) || task.id}`;
}

/** What a new task's branch is named from: its stem, and the names other tasks of its project saved. */
export type TaskBranchStem = ({ name: string } | { stem: string }) & {
  savedByAnother: (branch: string) => boolean;
};

/**
 * A started task's own branch, arriving where the task moves with its work
 * at an exact commit (docs/helper.md, "Moving a started task"). The name is
 * already the task's, so it is never chosen again there; a branch of that
 * name there is weighed by `takeLeftoverBranch`.
 */
export type MovingTaskBranch = { moving: string };

/** A placed working copy receives the home's final name; older orders carry the task ID's branch. */
function taskBranchRequest(
  named: string | TaskBranchStem | undefined,
  taskId: string,
): TaskBranchStem | undefined {
  return typeof named !== "string"
    ? named
    : named && named !== defaultTaskBranch(taskId)
      ? { name: named, savedByAnother: () => false }
      : undefined;
}

/**
 * A retry reuses the marked branch; only the task's own legacy name may
 * predate a mark, and an unmarked branch in the task's own working copy
 * `copy` that this start would name stands for one (`branchLeftUnmarked`).
 */
export async function branchForWorktree(
  repoDir: string,
  taskId: string,
  named: string | TaskBranchStem | MovingTaskBranch | undefined,
  targets: (string | null | undefined)[],
  copy?: string,
) {
  const owned = await markedTaskBranch(repoDir, taskId);
  if (owned) return { branch: owned, mayExist: true };
  const request =
    typeof named === "object" && "moving" in named ? named : taskBranchRequest(named, taskId);
  if (!request) return { branch: defaultTaskBranch(taskId), mayExist: true };
  const exact = "moving" in request ? request.moving : "name" in request ? request.name : null;
  if (exact && (targets.includes(exact) || exact === (await defaultBranchName(repoDir))))
    throw new Error(`${exact} is the branch work goes into. Give this task another branch name.`);
  // A remote-tracking copy of a moving task's branch, as another task's
  // fetch here leaves one, is that same branch; a branch of its name here is
  // weighed where the working copy is made (`takeLeftoverBranch`).
  if ("moving" in request) return { branch: request.moving, mayExist: true };
  const left = copy ? await branchLeftUnmarked(repoDir, taskId, request, copy) : undefined;
  if (left) return { branch: left, mayExist: true };
  return { branch: await unusedTaskBranch({ taskId, repoDir, ...request }), mayExist: false };
}

/**
 * The branch checked out in the task's own working copy `copy`, a checkout
 * of `repoDir`'s repository, when no other task's mark or saved name claims
 * it and `request` names it - its written name, or one its stem gives this
 * task: a start marks the task's branch only after git made it in the copy,
 * so a quit between the two leaves it so. Undefined for any other copy or
 * branch.
 */
async function branchLeftUnmarked(
  repoDir: string,
  taskId: string,
  request: TaskBranchStem,
  copy: string,
): Promise<string | undefined> {
  if (!existsSync(copy)) return undefined;
  try {
    const [top, common, head] = (
      await git(copy, [
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
        "--symbolic-full-name",
        "HEAD",
      ])
    ).split("\n");
    const own = await git(repoDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    // `git -C` walks up to an enclosing repository, so only the root of a checkout of this one counts.
    if (!top || !common || realpathSync(top) !== realpathSync(copy)) return undefined;
    if (realpathSync(common) !== realpathSync(own) || !head?.startsWith("refs/heads/"))
      return undefined;
    const branch = head.slice("refs/heads/".length);
    const names = "name" in request ? [request.name] : generatedNames(request.stem, taskId);
    if (!names.includes(branch) || request.savedByAnother(branch)) return undefined;
    return (await taskOfBranch(repoDir, branch)) === null ? branch : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a branch already in `repoDir` under a moving task's own name means
 * for its move (docs/helper.md, "Moving a started task"), read without
 * changing it: `takes` its tip when the task may take it at `head`, as it
 * belongs to no other task, is checked out in no working copy and holds no
 * commit `head` lacks; `refused` as the fact that says what lets the move pass;
 * `unread` its tip while `head` is not in `repoDir` yet, or not known, so
 * whether it holds a commit the task lacks is for whoever holds `head` to read.
 */
export async function leftoverBranchReading(
  repoDir: string,
  taskId: string,
  branch: string,
  head: string | undefined,
): Promise<{ takes: string } | { refused: SaidPart } | { unread: string }> {
  const ref = `refs/heads/${branch}`;
  const owner = await taskOfBranch(repoDir, branch);
  if (owner && owner !== taskId)
    return { refused: saidPart("crewmateMoveRefusedBranchOtherTask", { branch }) };
  const copies = await git(repoDir, ["worktree", "list", "--porcelain"]);
  // i18n-exempt: Git’s porcelain output uses the literal field name branch in every locale.
  if (copies.split("\n").includes(`branch ${ref}`))
    return { refused: saidPart("crewmateMoveRefusedBranchCheckedOut", { branch }) };
  const old = await git(repoDir, ["rev-parse", "--verify", `${ref}^{commit}`]);
  if (old === head) return { takes: old };
  if (!head || !(await resolveCommit(repoDir, head))) return { unread: old };
  if (!(await isAncestor(repoDir, old, head))) return { refused: leftoverHoldsMore(branch) };
  return { takes: old };
}

/** A moving task's branch name there holds a commit the task lacks. */
export function leftoverHoldsMore(branch: string): SaidPart {
  return saidPart("crewmateMoveRefusedBranchHoldsMore", { branch });
}

/**
 * Makes `branch`, already in `repoDir` under a moving task's own name, the
 * task's at `head`, the commit its work arrives at, when
 * `leftoverBranchReading` says it takes it, so moving it loses nothing.
 * Otherwise throws in words and leaves it as it was.
 */
export async function takeLeftoverBranch(
  repoDir: string,
  taskId: string,
  branch: string,
  head: string,
): Promise<void> {
  const reading = await leftoverBranchReading(repoDir, taskId, branch, head);
  if ("refused" in reading) throw new SaidError(reading.refused);
  // Its work's commits arrive before its working copy is made: a head still missing holds nothing the branch has.
  if ("unread" in reading) throw new SaidError(leftoverHoldsMore(branch));
  if (reading.takes === head) return;
  // The old value makes git refuse a branch that changed since it was read.
  await git(repoDir, ["update-ref", `refs/heads/${branch}`, head, reading.takes]);
}

/**
 * A written name is final. Only a generated name extends its stem with
 * a hyphen and the first characters of the task's id, one more for
 * as long as that name is taken - among the project's branches and
 * remote-tracking branches in `repoDir`, or as another task's saved branch
 * (`savedByAnother`). A branch the repository already marks as this
 * task's, left by a start that did not finish, is the name chosen then.
 * Throws in words when a branch blocks every such name, or all are taken.
 */
export async function nameTaskBranch(
  input: { taskId: string; repoDir: string | undefined } & TaskBranchStem,
): Promise<string> {
  const { taskId, repoDir } = input;
  const mine = repoDir ? await markedTaskBranch(repoDir, taskId) : undefined;
  return mine ?? unusedTaskBranch(input);
}

async function unusedTaskBranch(
  input: { taskId: string; repoDir: string | undefined } & TaskBranchStem,
): Promise<string> {
  const { taskId, repoDir } = input;
  const refs = repoDir
    ? await git(repoDir, [
        "for-each-ref",
        "--format=%(refname)",
        "refs/heads",
        "refs/remotes",
      ]).then((out) => out.split("\n"))
    : [];
  const names = new Set<string>();
  for (const ref of refs) {
    if (ref.startsWith("refs/heads/")) names.add(ref.slice("refs/heads/".length));
    // A remote-tracking branch's name follows its remote's: refs/remotes/<remote>/<name>.
    const remote = /^refs\/remotes\/[^/]+\/(.+)$/.exec(ref);
    if (remote?.[1]) names.add(remote[1]);
  }
  const available = (name: string) => {
    const blocker = [...names].find((other) => name.startsWith(`${other}/`));
    if (blocker)
      throw new Error(
        `The branch ${blocker} blocks ${name}, because git cannot keep a branch and branches under it of one name. Rename ${blocker}, or give this task another branch name.`,
      );
    return (
      !names.has(name) &&
      ![...names].some((other) => other.startsWith(`${name}/`)) &&
      !input.savedByAnother(name)
    );
  };
  if ("name" in input) {
    const refused = branchNameRefusal(input.name);
    if (refused) throw new Error(refused);
    if (!available(input.name))
      throw new Error(`The branch ${input.name} is taken. Give this task another branch name.`);
    return input.name;
  }
  for (const name of generatedNames(input.stem, taskId)) if (available(name)) return name;
  throw new Error(
    `Every branch name from ${input.stem} for this task is taken in this project. Give this task another branch name.`,
  );
}

/** Every name a stem gives a task, in the order a start tries them: its code one character longer each time. */
function generatedNames(stem: string, taskId: string): string[] {
  const names: string[] = [];
  for (let length = CODE_START; length <= Math.max(CODE_START, taskId.length); length++)
    names.push(`${stem}-${taskId.slice(0, length)}`);
  return names;
}

/**
 * The branch `repoDir` already marks as the task's: the name a start that
 * did not finish, or whose answer was lost, chose then. Undefined when none.
 */
export async function markedTaskBranch(
  repoDir: string,
  taskId: string,
): Promise<string | undefined> {
  return (await taskBranches(repoDir)).find((entry) => entry.taskId === taskId)?.branch;
}

/** Marks `branch` as the task's, so cleanup tells it apart from the person's own branches. */
export async function markTaskBranch(
  repoDir: string,
  branch: string,
  taskId: string,
): Promise<void> {
  // Several tasks arriving at one home at once mark their branches together (#1587).
  await withWorktreeFiles(repoDir, () =>
    git(repoDir, ["config", `branch.${branch}.${MARK}`, taskId]),
  );
}

/** Takes the task's mark off `branch`, which stays as an ordinary branch (`adoptTaskBranch`). */
export async function unmarkTaskBranch(repoDir: string, branch: string): Promise<void> {
  await withWorktreeFiles(repoDir, () =>
    git(repoDir, ["config", "--unset-all", `branch.${branch}.${MARK}`]),
  );
}

/**
 * Every task branch the repository holds, with the task it belongs to:
 * each marked branch, and each `fm/task-<id>` branch by its name. A mark
 * whose branch is gone is not one. Empty when the folder is no repository.
 */
export async function taskBranches(repoDir: string): Promise<{ branch: string; taskId: string }[]> {
  const heads = await headsIn(repoDir).catch(() => undefined);
  if (heads === undefined) return [];
  const settings = await configMatching(repoDir, TASK_MARKS).catch(() => new Map());
  return taskBranchesAmong(heads, settings);
}

const headsIn = (repoDir: string, limitMs?: number): Promise<string> =>
  git(repoDir, ["for-each-ref", "--format=%(refname)", "refs/heads"], limitMs ? { limitMs } : {});

function taskBranchesAmong(
  heads: string,
  settings: ReadonlyMap<string, readonly string[]>,
): { branch: string; taskId: string }[] {
  const found = new Map<string, string>();
  const existing = new Set<string>();
  for (const ref of heads.split("\n")) {
    const branch = ref.trim().slice("refs/heads/".length);
    if (!branch) continue;
    existing.add(branch);
    if (branch.startsWith(TASK_BRANCH_PREFIX))
      found.set(branch, branch.slice(TASK_BRANCH_PREFIX.length));
  }
  const suffix = `.${MARK.toLowerCase()}`;
  for (const [key, values] of settings) {
    if (!key.startsWith("branch.") || !key.endsWith(suffix)) continue;
    const branch = key.slice("branch.".length, -suffix.length);
    const taskId = values.findLast(Boolean);
    if (taskId && existing.has(branch)) found.set(branch, taskId);
  }
  return [...found].map(([branch, taskId]) => ({ branch, taskId }));
}

/** The task a branch belongs to, by its mark or its `fm/task-<id>` name; null for any other. */
export async function taskOfBranch(repoDir: string, branch: string): Promise<string | null> {
  const marked = await git(repoDir, ["config", "--get", `branch.${branch}.${MARK}`]).catch(
    () => "",
  );
  if (marked) return marked;
  return branch.startsWith(TASK_BRANCH_PREFIX) ? branch.slice(TASK_BRANCH_PREFIX.length) : null;
}

/** The branch the repository holds for a task: its marked branch, or `fm/task-<id>`. */
export async function branchOfTask(repoDir: string, taskId: string): Promise<string> {
  return (await markedTaskBranch(repoDir, taskId)) ?? defaultTaskBranch(taskId);
}

/**
 * `branchOfTask` for a caller that reads `TASK_MARKS` among settings of its
 * own, so one git reads them all. A git that fails fails this, where
 * `branchOfTask` takes it for no mark.
 */
export async function branchOfTaskFrom(
  repoDir: string,
  taskId: string,
  settings: Promise<ReadonlyMap<string, readonly string[]>>,
  limitMs: number,
): Promise<string> {
  const [heads, read] = await Promise.all([headsIn(repoDir, limitMs), settings]);
  return (
    taskBranchesAmong(heads, read).find((entry) => entry.taskId === taskId)?.branch ??
    defaultTaskBranch(taskId)
  );
}
