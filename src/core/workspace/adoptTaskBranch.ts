import {
  configValues,
  effectiveConfigValues,
  git,
  inheritWorktreeRemotes,
  releaseTaskRemote,
  taskRemoteName,
} from "./git";
import { markTaskBranch, TASK_BRANCH_PREFIX, taskOfBranch, unmarkTaskBranch } from "./taskBranches";
import { bindCloneRemote, moveCloneBranch, restoreCloneBranch } from "./taskClone";
import { taskCloneAt } from "./taskCloneFile";

/**
 * The task's work was rebuilt on `to` (docs/forge.md, "A rebuild on a new
 * branch"), so the repository's second record of the task's branch follows
 * the task record: `to` takes the task's mark and its own remote, and
 * `from` loses both. `from` stays as an ordinary branch, which no close or
 * cleanup of the task's then deletes. Asked again after it is done, it
 * changes nothing.
 *
 * Without this, the working copy's checkout of `to` reads as no task branch
 * (`workspaceAt`), and every step that names the task's branch by its mark -
 * a computer's bundle home, a move, a remade copy, a close - acts on `from`.
 *
 * `restore` undoes a move the task's record did not take, whole or partway:
 * `from` is the rebuilt branch the working copy still has checked out, so it
 * needs no checkout of `to`, and it acts only when `from` carries the task's
 * mark, since a move refused before marking wrote no mark to undo; the note
 * of a task's own clone goes back either way.
 */
export async function adoptTaskBranch(input: {
  repoDir: string;
  /** The task's working copy, which has `to` checked out, or `from` when restoring. */
  cwd: string;
  taskId: string;
  from: string;
  to: string;
  restore?: boolean;
}): Promise<void> {
  const { repoDir, cwd, taskId, from, to } = input;
  if (input.restore) {
    // First, since a move can fail after the note changed and before any mark did.
    await restoreCloneBranch(cwd, to);
    if ((await taskOfBranch(repoDir, from)) !== taskId) return;
  } else if (from.startsWith(TASK_BRANCH_PREFIX))
    throw new Error(
      `${from} is the task's by its name, which no mark can take back, so the task's work cannot move off it.`,
    );
  const checkedOut = await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "");
  if (!input.restore && checkedOut !== to)
    throw new Error(`The working copy has ${checkedOut || "no branch"} checked out, not ${to}.`);
  const owner = await taskOfBranch(repoDir, to);
  if (owner && owner !== taskId) throw new Error(`${to} is another task's branch.`);
  // The new branch of a task's own clone reaches the project's repository first, to be marked there.
  if (!input.restore) await moveCloneBranch(cwd, to);
  // The task's own remote carries the addresses its pushes go to; the new
  // branch takes the same ones before the old remote goes.
  const remote = taskRemoteName(from);
  const origins = effectiveConfigValues(await configValues(repoDir, [], `remote.${remote}.url`));
  const pushes = effectiveConfigValues(await configValues(repoDir, [], `remote.${remote}.pushurl`));
  await markTaskBranch(repoDir, to, taskId);
  const [origin] = origins;
  if (origin) {
    const addresses = { origin, ...(pushes[0] ? { pushOrigin: pushes[0] } : {}) };
    await inheritWorktreeRemotes(repoDir, cwd, addresses, to);
    await releaseTaskRemote(repoDir, from);
    if (taskCloneAt(cwd)) {
      await bindCloneRemote(cwd, addresses, to);
      await releaseTaskRemote(cwd, from);
    }
  }
  if ((await taskOfBranch(repoDir, from)) === taskId) await unmarkTaskBranch(repoDir, from);
}
