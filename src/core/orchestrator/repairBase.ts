import { changeGoesInto } from "@shared/workingBranch";
import { batchBaseCarries } from "../batches/line";
import type { Forge } from "../forge";
import type { CarefulApproval, MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import { git } from "../workspace/git";
import { otherVersionsUnder } from "./baseFollow";
import type { ChangeContext, Located } from "./changeContext";
import { publicationRepo } from "./publicationRepo";
import { approvedWhere } from "./stackApproval";

type At = Pick<Located, "record" | "repo" | "forge" | "dir" | "elsewhere">;
type ApprovedAt = { [Key in "record" | "repo" | "forge"]: NonNullable<At[Key]> };

/**
 * Why a repair of an approved change may not sit on `newBase`, in words its
 * crewmate reads, or undefined when it may (docs/delivery-rigor.md,
 * "Repairs"): at any rigor, the work under it goes into the branch the change
 * merges into on an approval of its own. It is a commit of that branch, a
 * batch version whose changes still go in (`batchBaseCarries`), or another
 * task's version that a merge approval puts into that same branch with the
 * work under it (`stackGoesInto`), since a crewmate may move its branch onto
 * one by itself (INF-18671). A repair's paths are read from its new base, so
 * any other work under it would merge unnamed, under an approval that never
 * covered it (INF-18695).
 *
 * `kept` is the merge approval the repair starts from. `target` is where a
 * Careful approval merges the change when no merge approval stands.
 */
export async function repairBaseRefusal(
  context: ChangeContext,
  at: At,
  newBase: string,
  kept?: MergeAuthorization,
  target?: CarefulApproval["target"],
): Promise<string | undefined> {
  const { record, repo, forge, dir, elsewhere } = at;
  let into: string | undefined;
  try {
    into =
      (kept && repo ? await ownBranch(context, record, kept, repo, forge) : target?.base) ??
      (await context.workBranch(repo, forge, record));
    const here = repo && { record, repo, forge };
    if (here && (await batchGoesInto(context, here, into, newBase))) return undefined;
    if ((await forge.branchHead?.(into).catch(() => undefined)) === newBase) return undefined;
    const fork = await context.forkPoint(dir, elsewhere ? undefined : record, forge, into, newBase);
    // The default branch moves while a repair is checked, so any commit it holds stands.
    if (fork === newBase) return undefined;
    if (here && fork && (await stackGoesInto(context, { ...here, dir, fork }, into, newBase)))
      return undefined;
  } catch (caught) {
    const why = caught instanceof Error ? caught.message : String(caught);
    // i18n-exempt: tool refusal served only to the crewmate
    return `the host could not read whether ${newBase} is on ${into ?? "the branch this change merges into"} where the project lives (${why}). Declare it again; report it if the reading keeps failing.`;
  }
  // i18n-exempt: tool refusal served only to the crewmate
  return `the approval cannot move onto ${newBase}, since work under it is not approved to go into ${into} and would merge with this change. newBase must be a commit of ${into}, a batch version this change's record names whose changes are still approved, or a version of another task that its own merge approval covers for ${into}, with all the work under that version approved too. Bring only your own commits onto one of those and declare that push, or wait until that work is approved. If this change should carry that work itself, declare changed-work and put up a new merge card.`;
}

/**
 * Whether `newBase` is a batch version the record names whose other changes
 * all go into `into`. A change built on one is carried as its own difference
 * from it, so what lies under a change that version carried never comes along.
 */
async function batchGoesInto(
  context: ChangeContext,
  at: ApprovedAt,
  into: string,
  newBase: string,
): Promise<boolean> {
  const { record, repo, forge } = at;
  const batch = context.options.repos.get(repo.id)?.batch;
  const carried = batch && batchBaseCarries(batch, record.id, newBase);
  // The project's batches merge into its own working branch alone.
  if (
    !carried ||
    publicationRepo(record, repo).origin !== repo.origin ||
    (await context.workBranch(repo, forge)) !== into
  )
    return false;
  for (const { taskId, head } of carried)
    if (!(await approvalInto(context, at, into, head, taskId))) return false;
  return true;
}

/**
 * Whether merge approvals of other tasks put `newBase`, a version of one of
 * them, into `into` with all the work under it that goes in by itself: the
 * whole branch may merge from there, and a task's approval covers its own work
 * alone. Of the versions a version holds, those are the ones of the part its
 * task's record names and the one its approval last moved onto, whatever became
 * of either task, and any other that goes in by itself, into whatever branch
 * (`otherVersionsUnder`), since a branch may sit on one no record names. A task
 * this change's own record puts it behind needs no approval yet: the line holds
 * the change until that one merges.
 */
async function stackGoesInto(
  context: ChangeContext,
  at: ApprovedAt & { dir: string; fork: string },
  into: string,
  newBase: string,
): Promise<boolean> {
  const { record, repo, dir, fork } = at;
  const { tasks, repos } = context.options;
  const ahead = new Set<string>();
  for (
    let part = tasks.graph.unmergedBuiltOn(record);
    part && !ahead.has(part.task.id);
    part = tasks.graph.unmergedBuiltOn(part.task)
  )
    ahead.add(part.task.id);
  // The walk reaches each version added on the way, once.
  const versions = new Set([newBase]);
  for (const version of versions) {
    const found = await approvalInto(context, at, into, version);
    if (!found) return false;
    const { task, approval } = found;
    if (ahead.has(task.id)) continue;
    const holds = new Set((await git(dir, ["rev-list", version, `^${fork}`])).split("\n"));
    const part = tasks.graph.unmergedBuiltOn(task);
    const named = part ? (tasks.changeFor(part.task.id)?.versions ?? []) : [];
    const moved = approval.lineage.find((step) => step.toHead === version)?.newBase;
    const own = { id: task.id, shape: task.shape, repoId: repo.id };
    const under = await otherVersionsUnder(tasks, own, dir, version, fork, repos, {
      anyBranch: true,
    });
    const others = tasks
      .changesAt(repo.id, [
        ...[...named.map(({ head }) => head), ...(moved ? [moved] : [])].filter((head) =>
          holds.has(head),
        ),
        ...under.map(({ head }) => head),
      ])
      .filter(({ taskId }) => taskId !== record.id && taskId !== task.id);
    const heads = [...new Set(others.map(({ head }) => head))];
    // An approved version answers for its task's earlier ones, so only the nearest are asked.
    const nearest = heads.length
      ? (await git(dir, ["merge-base", "--independent", ...heads])).split("\n")
      : [];
    for (const head of nearest)
      if (!others.some((other) => other.head === head && ahead.has(other.taskId)))
        versions.add(head);
  }
  return true;
}

/** The merge approval of another task, `by` when named, that puts its `version` into `into`. */
async function approvalInto(
  context: ChangeContext,
  { record, repo, forge }: ApprovedAt,
  into: string,
  version: string,
  by?: string,
): Promise<{ task: TaskRecord; approval: MergeAuthorization } | undefined> {
  const place = publicationRepo(record, repo);
  for (const { task, approval } of context.options.tasks.graph.approvedBy(
    { id: record.id, repoId: repo.id },
    version,
  ))
    if (
      (by === undefined || task.id === by) &&
      approvedWhere(approval, place) === true &&
      (await approvedBranch(context, task, approval, repo, forge)) === into
    )
      return { task, approval };
  return undefined;
}

/** The rows of a task's change on the branch `approval` names, one for each request a row keeps. */
function changesOn(context: ChangeContext, taskId: string, { target }: MergeAuthorization) {
  return context.options.tasks
    .changesFor(taskId)
    .filter((item) => item.repoId === target.repoId && item.head.branch === target.branch);
}

/**
 * The branch the approval being repaired merges the change into, read from
 * that approval as another task's is: the request the task shows now may be
 * another one, into another branch. Undefined leaves it to the branch the
 * task's work goes into. It throws once every row names another request, since
 * the approved one's branch is then nobody's to guess.
 */
async function ownBranch(
  context: ChangeContext,
  record: TaskRecord,
  kept: MergeAuthorization,
  repo: ApprovedAt["repo"],
  forge: Forge,
): Promise<string | undefined> {
  const branch = await approvedBranch(context, record, kept, repo, forge);
  if (branch || kept.target.prNumber === undefined) return branch;
  const requests = changesOn(context, record.id, kept).flatMap(
    ({ handle }) => handle?.number ?? [],
  );
  if (requests.length && !requests.includes(kept.target.prNumber))
    throw new Error(
      `the record no longer says which branch request ${kept.target.prNumber} merges into`,
    );
  return undefined;
}

/**
 * The branch a task's merge approval puts its work into: the reviewed
 * request's own base, else that of the change the approval names by branch
 * and number. A branch's row follows its newest request, and an earlier one
 * keeps a row of its own only once it merged (`ChangeStore.keepEarlier`), so
 * a row under another number says nothing about this approval. Undefined
 * when no record says.
 */
async function approvedBranch(
  context: ChangeContext,
  task: TaskRecord,
  approval: MergeAuthorization,
  repo: ApprovedAt["repo"],
  forge: Forge,
): Promise<string | undefined> {
  if (approval.review) return approval.review.base;
  const { prNumber } = approval.target;
  const change = changesOn(context, task.id, approval).find(
    (item) => item.handle?.number === prNumber,
  );
  return change && changeGoesInto(change, () => context.workBranch(repo, forge, task));
}
