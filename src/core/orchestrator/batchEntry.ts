import type { BatchChange } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import type { ForgeChange } from "../forge";
import type { ChangeContext, ChangeDeliveryOptions, Located } from "./changeContext";
import type { MergeBoundary, MergeGuard } from "./mergeOutcome";
import { admittedStack } from "./stackApproval";

/** What an approved version is read from on its way to the project's batch. */
type EntryOwner = { tasks: ChangeDeliveryOptions["tasks"]; context: ChangeContext };

/** The branch a stacked pull request joins the combine behind, until that branch's work is in. */
export async function stackedOn(
  located: Located,
  change: ForgeChange,
): Promise<string | undefined> {
  const into = await resolvedWorkBranch(located.repo?.workingBranch, () =>
    located.forge.defaultBranch(),
  );
  return change.number !== undefined && change.base && change.base !== into
    ? change.base
    : undefined;
}

/** The approved version as the project's batch takes it, in line or tried before it is. */
export function batchChange(
  { tasks, context }: EntryOwner,
  taskId: string,
  repo: RepoView,
  change: ForgeChange,
  guard: MergeGuard,
  from: { heldBase?: string; rangeBase?: string; stacked?: string },
  commit: { title: string; body: string; squashSubject?: string },
): BatchChange {
  const { heldBase, rangeBase, stacked } = from;
  const task = tasks.get(taskId);
  // A part built on an earlier part's approved version waits in line
  // behind it until that work is in (docs/task-graph.md, "A part that
  // starts at approval"), and keeps naming it once it merged, so the
  // combine carries only the part's own difference from it (INF-6854).
  const builtOn = stacked ? undefined : tasks.graph.startedOn(task);
  const admitted =
    !stacked && !heldBase && rangeBase
      ? admittedStack(tasks, task, repo, change.branch, change.headSha, rangeBase)
      : undefined;
  return {
    ...(admitted ? { admission: admitted } : {}),
    taskId,
    branch: change.branch,
    head: change.headSha,
    ...commit,
    // The line keeps the order of the approvals, not of the runs that carry them here.
    at: guard.approvedAt ?? context.now(),
    ...(change.number !== undefined ? { number: change.number } : {}),
    ...(stacked ? { base: stacked } : {}),
    ...(builtOn ? { base: builtOn.branch, after: builtOn.task.id } : {}),
    // The held version this approval verified the fix on goes with its repair as it enters the line.
    ...(heldBase ? { heldBase } : {}),
  };
}

/**
 * Has an approved version whose own checks still run tried on the project's waiting batch, so a
 * clash reaches its crewmate before those checks end (docs/forge.md, "A change rebuilt while it
 * waits"). It passes the same last looks as one that goes in line and changes nothing about its
 * merge, which waits for the checks either way: one that cannot be read here is tried in line.
 */
export async function tryEarly(
  owner: EntryOwner,
  taskId: string,
  repo: RepoView,
  located: Located,
  change: ForgeChange,
  guard: MergeGuard,
  boundary: MergeBoundary | undefined,
): Promise<void> {
  const { tasks, context } = owner;
  try {
    const record = tasks.get(taskId);
    const { heldBase, rangeBase } = await context.checkRange(
      record,
      change.branch,
      located.forge,
      change.headSha,
      record && change.branch === record.branch ? taskId : undefined,
      change.base,
    );
    const stacked = await stackedOn(located, change);
    if (
      guard.held?.() ||
      guard.beforeDispatch(change.headSha, true) ||
      boundary?.beforeDispatch(change.headSha, true)
    )
      return;
    const words = { title: change.title ?? record?.title ?? "", body: "" };
    context.batches?.tryEarly(
      repo.id,
      batchChange(owner, taskId, repo, change, guard, { heldBase, rangeBase, stacked }, words),
    );
  } catch (caught) {
    console.warn("[batches] trying a change while its checks run:", caught);
  }
}
