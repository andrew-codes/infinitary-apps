import type { BatchRecord } from "@shared/batches";
import type { ChangeRecord, ChangeVersion } from "@shared/change";
import { isForkReview } from "@shared/mergeReview";
import { changeGoesInto, taskWorkBranch } from "@shared/workingBranch";
import { endedBuiltOnVersions, recordedVersions } from "../batches/branchVersions";
import { LEFT_OUT_WORDS, landedUnder } from "../batches/combine";
import { builtOnVersions, versionsCarrying } from "../batches/line";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { defaultBranchName, reviewDiffBase } from "../workspace/changeReading";
import { git } from "../workspace/git";

/**
 * The part a task was built on (`shape.built_on`) and that part's newest
 * approved version, while the part is live, unmerged and approved to merge
 * (docs/task-graph.md, "Following the part under it"). `from` is the version
 * the task's recorded base names now. Undefined for a task built on no part,
 * or once that part merged, closed or lost its approval: those are the
 * batch line's and the idle ladder's other rules.
 */
export function newestBase(
  tasks: TaskService,
  record: Pick<TaskRecord, "shape"> | undefined,
): { task: TaskRecord; branch: string; from: string; newest: string } | undefined {
  const builtOn = tasks.graph.unmergedBuiltOn(record);
  if (!builtOn || TaskService.isClosed(builtOn.task)) return undefined;
  const approval = builtOn.task.delivery?.mergeAuthorization;
  if (!approval || !TaskGraph.approvedToMerge(builtOn.task)) return undefined;
  return {
    task: builtOn.task,
    branch: approval.target.branch,
    from: builtOn.head,
    newest: TaskGraph.newestApproved(approval),
  };
}

/**
 * Follow the part under a task at a version of the task the host observes
 * (docs/task-graph.md, "Following the part under it"): when `head` holds the
 * newest approved version of the part the task was built on, the task's
 * recorded base moves to that version through its one writer; when it does
 * not, the batch line's own words say why that version cannot merge, which
 * a merge card refuses with. Undefined when nothing stands in the way,
 * including a `head` this checkout does not hold, which the batch line
 * still checks when it combines, and a contributor's pull request the task
 * reviews whose branch holds no version of that part: the contributor never
 * built on it, and the batch line takes that pull request with no part to
 * go behind (INF-18674).
 */
export async function followBase(
  tasks: TaskService,
  taskId: string,
  head: string,
  /** Each project's batch record: a version rebuilt on a batch that carries the part counts as built on it. */
  repos?: { get(repoId: string): { batch?: BatchRecord } | undefined },
): Promise<string | undefined> {
  const record = tasks.get(taskId);
  const base = newestBase(tasks, record);
  const builtOn = record?.shape?.built_on;
  if (!record?.repoDir || !base || !builtOn) return undefined;
  const held = await holds(record.repoDir, head, base.newest);
  if (held === null) return undefined;
  if (!held) {
    const batch = record.repoId ? repos?.get(record.repoId)?.batch : undefined;
    const carriers = batch
      ? versionsCarrying(batch, taskId, { taskId: base.task.id, head: base.newest })
      : [];
    for (const version of carriers)
      if (await holds(record.repoDir, head, version)) return undefined;
    if (await reviewHoldsNoPart(tasks, record, { taskId: base.task.id, from: base.from }, head))
      return undefined;
    return LEFT_OUT_WORDS.behindBase(base.newest);
  }
  if (base.newest !== base.from)
    tasks.placement.setBuiltOn(taskId, { ...builtOn, head: base.newest });
  return undefined;
}

/**
 * The question `reviewHoldsNoPart` puts to git, read from the record alone:
 * the checkout, the contributor's branch version (`head`, by default the
 * version its review read) and every version of the part its working copy
 * started on - `from`, the version it started on, and each pushed version
 * of that part. Undefined when `record` reviews no contributor's own pull
 * request, so nothing about the part changes for it.
 */
export function reviewPartQuestion(
  tasks: TaskService,
  record: Pick<TaskRecord, "repoDir" | "delivery">,
  part: { taskId: string; from: string },
  head = record.delivery?.checkTarget?.headSha,
): { dir: string; head: string; versions: string[] } | undefined {
  const review = record.delivery?.checkTarget;
  const dir = record.repoDir;
  if (!review || !isForkReview(review) || !dir || !head) return undefined;
  const versions = [
    part.from,
    ...(tasks.changeFor(part.taskId)?.versions ?? []).map((version) => version.head),
  ];
  return { dir, head, versions: [...new Set(versions)] };
}

/**
 * Whether `record` reviews a contributor's own pull request whose branch
 * holds no version of the part its working copy started on
 * (`reviewPartQuestion`; INF-18674, INF-19175). Such a pull request never
 * built on the part, so neither its merge card nor its crewmate's steers
 * follow that part. A `head` this checkout does not hold holds none of them.
 */
export async function reviewHoldsNoPart(
  tasks: TaskService,
  record: Pick<TaskRecord, "repoDir" | "delivery">,
  part: { taskId: string; from: string },
  head?: string,
): Promise<boolean> {
  const question = reviewPartQuestion(tasks, record, part, head);
  return question ? answerHoldsNoPart(question) : false;
}

/** `reviewHoldsNoPart`'s git read of a question `reviewPartQuestion` put. */
export async function answerHoldsNoPart(question: {
  dir: string;
  head: string;
  versions: string[];
}): Promise<boolean> {
  const carried = await Promise.all(
    question.versions.map((version) => holds(question.dir, question.head, version)),
  );
  return !carried.includes(true);
}

/**
 * Whether `head` builds on `ancestor`; null when `head` is not a commit in
 * this checkout. A commit the checkout holds comes with every commit it
 * builds on, so an `ancestor` missing here is one `head` does not build on.
 */
async function holds(repoDir: string, head: string, ancestor: string): Promise<boolean | null> {
  const here = await git(repoDir, ["cat-file", "-e", `${head}^{commit}`]).then(
    () => true,
    () => false,
  );
  if (!here) return null;
  return git(repoDir, ["merge-base", "--is-ancestor", ancestor, head]).then(
    () => true,
    () => false,
  );
}

/**
 * Every version a change of `record` may sit on now, as the record names
 * them (docs/delivery-rigor.md, "Repairs"): the version of the part it was
 * built on that it started on and that part's pushed versions, merged or
 * not, and each batch or practice version its change was rebuilt on
 * (`builtOnVersions`). Whether an approval may move onto one of them is
 * `repairBaseRefusal`'s to say (`./repairBase`).
 */
export function changeBaseCandidates(
  tasks: TaskService,
  record: TaskRecord,
  repos?: { get(repoId: string): { batch?: BatchRecord } | undefined },
): string[] {
  const part = tasks.graph.startedOn(record);
  const pushed = part
    ? (tasks.changeFor(part.task.id)?.versions ?? []).map((version) => version.head).reverse()
    : [];
  const batch = record.repoId ? repos?.get(record.repoId)?.batch : undefined;
  return [
    ...new Set([
      ...(part ? [part.head, ...pushed] : []),
      ...(batch ? builtOnVersions(batch, record.id) : []),
    ]),
  ];
}

/**
 * Every version an approved change of `record` may have been built on: those
 * it may sit on now (`changeBaseCandidates`) and each version of a batch
 * that has ended since (`endedBuiltOnVersions`). Which one an approved head
 * holds is git's to say (`approvedChangeBase`).
 */
export function approvedBaseCandidates(
  tasks: TaskService,
  record: TaskRecord,
  repos?: { get(repoId: string): { batch?: BatchRecord } | undefined },
): string[] {
  const batch = record.repoId ? repos?.get(record.repoId)?.batch : undefined;
  return [
    ...new Set([
      ...changeBaseCandidates(tasks, record, repos),
      ...(batch ? endedBuiltOnVersions(batch, record.id) : []),
    ]),
  ];
}

/** A version of another task under a head, on the change of that task that holds it. */
type TaskVersion = { taskId: string; head: string; change: ChangeRecord };

/** The projects as the task records name them, for where work goes and what their batches carried. */
type Projects = {
  get(repoId: string): { batch?: BatchRecord; workingBranch?: string | null } | undefined;
};

const approvedAt = ({ consent }: ChangeVersion): boolean =>
  Boolean(consent?.click || consent?.direction || consent?.carried);

/**
 * The versions of other tasks `head` holds that `beyond` does not, whether
 * or not the change's own record names one: a crewmate may move its branch
 * onto another task's version by itself (INF-17102). Only a version of work
 * that goes in by itself counts (`approvedToMerge`) and ends in the branch this
 * change's ends in (`workEndsIn`), since any other work under the head goes in
 * with it, and never one that carries an earlier version of this change, whose
 * files it would hide. The one owner of that reading: a repair's approved
 * version (`stackedOnVersions`), a change in line (`unnamedBase`) and the work
 * under a repair's new base (`repairBaseRefusal`, `./repairBase`) are read by it
 * alike. It throws where git cannot read the range, since to a caller that asks
 * an approval of each version found, none found means none to ask.
 */
export async function otherVersionsUnder(
  tasks: TaskService,
  record: Pick<TaskRecord, "id" | "shape"> & { repoId: string },
  repoDir: string,
  head: string,
  beyond: string,
  repos: Projects | undefined,
  asked: {
    /** Versions that count too, whatever became of their task. */
    movedOnto?: (version: TaskVersion) => Promise<boolean>;
    /** Batch versions: what one under the head carried is left out. */
    batches?: readonly string[];
    /** Count work that ends in another branch too, for a caller that refuses it. */
    anyBranch?: true;
  } = {},
): Promise<TaskVersion[]> {
  const past = async (...held: string[]) =>
    (await git(repoDir, ["rev-list", `${head}^@`, ...held.map((commit) => `^${commit}`)]))
      .split("\n")
      .filter(Boolean);
  let commits = await past(beyond);
  let under = new Set(commits);
  // Only one the head holds: another may have carried a version the head sits on by itself.
  const batches = asked.batches?.filter((version) => under.has(version)) ?? [];
  if (batches.length) {
    commits = await past(beyond, ...batches);
    under = new Set(commits);
  }
  const { id, repoId } = record;
  const found = tasks.changesAt(repoId, commits).filter(({ taskId }) => taskId !== id);
  if (!found.length) return [];
  const own = (tasks.changeFor(id)?.versions ?? []).filter((version) => under.has(version.head));
  const endsIn = ({ id, shape }: Pick<TaskRecord, "id" | "shape">, change?: ChangeRecord) =>
    workEndsIn(tasks, { id, shape, repoId }, change, repoDir, repos);
  const into = asked.anyBranch
    ? undefined
    : ((await endsIn(record, changeHolding(tasks, record, head))) ?? (await endsIn(record)));
  const versions: TaskVersion[] = [];
  for (const { taskId, head: at } of found) {
    const change = changeHolding(tasks, { id: taskId, repoId }, at);
    if (!change) continue;
    const version = { taskId, head: at, change };
    const task = approvedToMerge(tasks, version);
    const goesIn =
      task !== undefined &&
      (asked.anyBranch || (into !== undefined && (await endsIn(task, change)) === into));
    if (!goesIn && !(await asked.movedOnto?.(version))) continue;
    const carried = await Promise.all(own.map((earlier) => holds(repoDir, at, earlier.head)));
    if (!carried.includes(true)) versions.push(version);
  }
  return versions;
}

/**
 * The change of a task that puts its version `head` in: the task's own, or
 * another's pull request at the version its merge approval covered. A task's
 * record also keeps each pull request it only reviewed or named, whose work
 * it never puts in.
 */
function changeHolding(
  tasks: TaskService,
  { id, repoId }: { id: string; repoId: string },
  head: string,
): ChangeRecord | undefined {
  const own = tasks.changeFor(id);
  if (own?.versions.some((version) => version.head === head)) return own;
  return tasks
    .changesFor(id)
    .find(
      (change) =>
        change.repoId === repoId &&
        change.versions.some((version) => version.head === head && approvedAt(version)),
    );
}

/**
 * The versions of other tasks an approved head holds that `newBase` does not
 * (`otherVersionsUnder`). None when git cannot read the range: the approved
 * change is then read from the recorded candidates alone, which asks for more
 * paths, never fewer.
 */
export async function stackedOnVersions(
  tasks: TaskService,
  record: TaskRecord,
  repoDir: string,
  approvedHead: string,
  newBase: string,
  repos?: Projects,
): Promise<string[]> {
  const { id, shape, repoId } = record;
  if (!repoId) return [];
  const versions = await otherVersionsUnder(
    tasks,
    { id, shape, repoId },
    repoDir,
    approvedHead,
    newBase,
    repos,
  ).catch(() => []);
  return [...new Set(versions.map((version) => version.head))];
}

/**
 * The other task a change in line sits on though its own record names none,
 * and that task's branch: what the line then goes by as it goes by a recorded
 * base (docs/forge.md, "Batches of your own"). It is the task of the nearest
 * versions its branch holds and the branch work goes into does not
 * (`otherVersionsUnder`, `nearestTask`). Undefined for a change whose record
 * names its base, for none held, and for two tasks' held on separate lines,
 * since the line waits behind one task. Throws where git cannot read the branch.
 */
export async function unnamedBase(
  tasks: TaskService,
  record: TaskRecord,
  repoDir: string,
  head: string,
  repos: Projects,
): Promise<{ after: string; base: string } | undefined> {
  const { id, shape, repoId } = record;
  if (!repoId || shape?.built_on) return undefined;
  const bases = repairBases(record, head);
  const movedOnto = async (version: TaskVersion) => {
    for (const base of bases) if (await holds(repoDir, base, version.head)) return true;
    return false;
  };
  const project = repos.get(repoId);
  // What a batch's version carried is `onBatch`'s and the combine's to judge.
  const batches = [
    ...(project?.batch ? recordedVersions(project.batch) : []),
    ...(project?.batch?.endedVersions ?? []),
  ].map((version) => version.head);
  const workBranch = await reviewDiffBase(repoDir, undefined, project?.workingBranch);
  const held: TaskVersion[] = [];
  const left: TaskVersion[] = [];
  for (const version of await otherVersionsUnder(
    tasks,
    { id, shape, repoId },
    repoDir,
    head,
    workBranch,
    repos,
    { movedOnto, batches },
  ))
    if (await lineFollows(tasks, version, repoDir, head, workBranch, movedOnto)) held.push(version);
    else if (await beyondMerged(tasks, version, repoDir, head)) left.push(version);
  // A task whose work is in already never keeps the change from waiting behind one whose is not.
  const on = await nearestTask(repoDir, held.length ? held : left);
  return on ? { after: on.taskId, base: on.change.head.branch } : undefined;
}

/**
 * Of the versions `held` under a head, the newest of the task whose versions
 * there hold the newest of each other task's. One task's may lie on separate
 * lines, as when it wrote its change again from the default branch, so any of
 * them may hold another's. Undefined when no task's do.
 */
async function nearestTask(
  repoDir: string,
  held: readonly TaskVersion[],
): Promise<TaskVersion | undefined> {
  const pushed = ({ change, head }: TaskVersion) =>
    change.versions.findIndex((version) => version.head === head);
  const newest = held.filter(
    (version) =>
      !held.some(
        (other) => other.change.id === version.change.id && pushed(other) > pushed(version),
      ),
  );
  for (const on of newest) {
    const its = held.filter(({ taskId }) => taskId === on.taskId);
    let nearest = true;
    for (const { taskId, head } of newest) {
      if (taskId === on.taskId) continue;
      const under = await Promise.all(its.map((version) => holds(repoDir, version.head, head)));
      if (!under.includes(true)) {
        nearest = false;
        break;
      }
    }
    if (nearest) return on;
  }
  return undefined;
}

/**
 * The bases that accepted repairs moved a change onto, on the approval that
 * covers `head`. A repair's paths are read from its new base, so the work
 * under one was never approved with this change: it stays another task's, also
 * once that task's approval ended, it closed without merging, or its change
 * goes into another branch.
 */
function repairBases(record: TaskRecord, head: string): string[] {
  const approval = record.delivery?.mergeAuthorization;
  if (!approval || TaskGraph.newestApproved(approval) !== head) return [];
  return [...new Set(approval.lineage.map((step) => step.newBase))];
}

/**
 * Whether the line can follow `version`'s task as the base of a change at
 * `head`: the task is open and its merge closes it, since the line waits for a
 * task to close, or it closed by a merge whose commit on `workBranch` `head`
 * does not hold, or it closed unmerged after a repair moved the change onto it,
 * which leaves the change out. A branch that holds that commit was brought up
 * to date with it, so its own difference is already the one from that branch,
 * but for what a version beyond the merged one left there (`beyondMerged`).
 * The receipt names the commit; where it names none, or one `head` does not
 * hold, that branch's own history says whether the work was on it by then.
 */
async function lineFollows(
  tasks: TaskService,
  version: TaskVersion,
  repoDir: string,
  head: string,
  workBranch: string,
  movedOnto: (version: TaskVersion) => Promise<boolean>,
): Promise<boolean> {
  const task = tasks.get(version.taskId);
  if (!task) return false;
  const approval = task.delivery?.mergeAuthorization;
  if (!TaskService.isClosed(task)) return approval?.after !== "continue";
  const merged = TaskGraph.mergedAt(task);
  if (merged === undefined) return TaskGraph.closedUnmerged(task) && (await movedOnto(version));
  const landed = approval?.receipt?.sha;
  if (landed && (await holds(repoDir, head, landed))) return false;
  return !(await landedUnder(repoDir, head, merged, workBranch));
}

/**
 * Whether `version` may hold work its task's merged version dropped, on a
 * branch at `head` brought up to date with that merge: git keeps what only
 * this one had, unless the branch holds the merged version and that holds it.
 */
async function beyondMerged(
  tasks: TaskService,
  version: TaskVersion,
  repoDir: string,
  head: string,
): Promise<boolean> {
  const task = tasks.get(version.taskId);
  const merged = task && TaskGraph.mergedAt(task);
  if (!merged) return false;
  return !((await holds(repoDir, head, merged)) && (await holds(repoDir, merged, version.head)));
}

/**
 * The task of `version` when a merge approval of its own puts its change in, or
 * put it in: one was given at any of its versions, as each version's record
 * keeps it after the approval ends, and the task did not close without its work
 * merging. A task that did may have handed its work to the change built on it.
 */
function approvedToMerge(
  tasks: TaskService,
  { taskId, change }: TaskVersion,
): TaskRecord | undefined {
  const task = tasks.get(taskId);
  return task && !TaskGraph.closedUnmerged(task) && change.versions.some(approvedAt)
    ? task
    : undefined;
}

/**
 * The branch a task's work ends in: the one its change goes into
 * (`changeGoesInto`) or, for a request stacked on another task's branch, the
 * one that task's own change ends in, also once it merged, since the request's
 * record names that branch until the host moves it. Undefined when no record
 * says. Work that ends in another branch reaches this one only with the change
 * that holds it.
 */
async function workEndsIn(
  tasks: TaskService,
  { id, shape, repoId }: Pick<TaskRecord, "id" | "shape"> & { repoId: string },
  change: ChangeRecord | undefined,
  repoDir: string,
  repos: Projects | undefined,
  passed: readonly string[] = [],
): Promise<string | undefined> {
  const goes = await changeGoesInto(change ?? { base: null, handle: null }, () =>
    taskWorkBranch({ shape }, repos?.get(repoId), () => defaultBranchName(repoDir)),
  );
  if (!goes || passed.includes(goes)) return goes;
  const under = tasks.get(tasks.starts.branchSavedByAnother(repoId, goes, id) ?? "");
  if (!under || TaskGraph.closedUnmerged(under)) return goes;
  const on = { id: under.id, shape: under.shape, repoId };
  return workEndsIn(tasks, on, tasks.changeFor(under.id), repoDir, repos, [...passed, goes]);
}

/**
 * The version an approved change was built on, which its own difference is
 * read from: the nearest of the `candidates` the approved head holds and
 * where the approved head and `newBase` meet - the one each of the others
 * is an ancestor of. Where the approved head and `newBase` meet stands
 * alone when no candidate is held, or when two held ones are on separate
 * lines, since no one of them is then the change's own base. A version of
 * another task (`stackedOn`, `stackedOnVersions`) is the base instead when it
 * holds that one and each other of them. Last, where the approved head leaves
 * the branch work goes into (`workBranch`) is the base when it holds the one
 * found: `newBase` may be another task's merged version, older than the branch
 * the approved head sat on, and that branch's own commits are not the change's.
 */
export async function approvedChangeBase(
  repoDir: string,
  approvedHead: string,
  newBase: string,
  candidates: readonly string[] = [],
  stackedOn: readonly string[] = [],
  /** The ref this folder has the branch work goes into at; absent or unread, it is no base. */
  workBranch?: string,
): Promise<string> {
  const meet = await git(repoDir, ["merge-base", approvedHead, newBase]);
  const recorded = await nearestHeld(repoDir, approvedHead, meet, candidates);
  const base = await nearestHeld(repoDir, approvedHead, recorded, stackedOn);
  if (!workBranch) return base;
  const fork = await git(repoDir, ["merge-base", approvedHead, workBranch]).catch(() => "");
  // A head that branch already holds whole leaves it nowhere.
  return fork && fork !== approvedHead ? nearestHeld(repoDir, approvedHead, base, [fork]) : base;
}

/**
 * The ref `repoDir` has the branch a task's work goes into at: the task's own
 * where it names one, else its project's (`approvedChangeBase`'s `workBranch`).
 * Undefined when it cannot be read, which asks for more paths, never fewer.
 */
export async function workBranchRef(
  repoDir: string,
  taskId: string,
  repo: { workingBranch?: string | null } | undefined,
  workspace?: {
    taskReviewBase?(repoDir: string, taskId: string, fetch: boolean): Promise<string | undefined>;
  },
): Promise<string | undefined> {
  const own = await workspace?.taskReviewBase?.(repoDir, taskId, false).catch(() => undefined);
  return (
    own ?? (await reviewDiffBase(repoDir, undefined, repo?.workingBranch).catch(() => undefined))
  );
}

/** The one of `from` and the `candidates` that `head` holds which each of the others is an ancestor of; else `from`. */
async function nearestHeld(
  repoDir: string,
  head: string,
  from: string,
  candidates: readonly string[],
): Promise<string> {
  if (!candidates.length) return from;
  // A candidate `from` already holds is never the nearest and never keeps another from it, so
  // one read of what `head` adds over `from` answers for every candidate: two weeks of ended
  // batches name hundreds, and a git process for each would hold the declaration up.
  const added = new Set((await git(repoDir, ["rev-list", head, `^${from}`])).split("\n"));
  const held = [from, ...candidates.filter((sha) => added.has(sha))];
  return (await nearestOf(repoDir, held)) ?? from;
}

/** The one of `versions` which each of the others is an ancestor of; undefined when none is. */
async function nearestOf(
  repoDir: string,
  versions: readonly string[],
): Promise<string | undefined> {
  for (const sha of versions) {
    let nearest = true;
    for (const other of versions)
      if (other !== sha && !(await holds(repoDir, sha, other))) {
        nearest = false;
        break;
      }
    if (nearest) return sha;
  }
  return undefined;
}
