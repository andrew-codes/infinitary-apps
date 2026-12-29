import { isHostAssessment } from "@shared/planCritique";
import { isReviewAdvice } from "@shared/reviewAdvice";
import type { CrewMachines } from "../placed/crewMachines";
import { openedByTask, otherChangeNumbers, otherChangeRepoId } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import type { UnmergedWork } from "../workspace/unmergedWork";
import { unpushedCommits } from "./checkedOutHead";

/**
 * Whether a task is an independent review of the builder it is a part of:
 * its working copy starts at the builder's version it was assigned, never
 * at the main branch (`CrewStarts`, `ReviewReads.refreshReview`).
 */
export function readsBuilder(
  record:
    | { parentId?: string | null; shape?: { kind?: string; kind_source?: string } | null }
    | undefined,
): boolean {
  return record?.shape?.kind === "review" && !isHostAssessment(record.shape) && !!record.parentId;
}

/**
 * The version a review-kind task's working copy starts at and the task whose
 * copy holds it: a review's builder at its assigned version, or, for the
 * advice on a reviewer's findings, that reviewer's builder at the version the
 * findings read. Undefined for any other task, which starts on its own base.
 */
export function readsVersion(
  record: Pick<TaskRecord, "parentId" | "shape" | "delivery"> | undefined,
  tasks: { get(id: string): { parentId?: string | null } | undefined },
): { task: string; headSha: string } | undefined {
  const headSha = record?.delivery?.headSha;
  if (!headSha || !record?.parentId) return undefined;
  if (readsBuilder(record)) return { task: record.parentId, headSha };
  if (!isReviewAdvice(record.shape)) return undefined;
  const builder = tasks.get(record.parentId)?.parentId;
  return builder ? { task: builder, headSha } : undefined;
}

/**
 * The version a task's working copy started on that is another task's work,
 * which the holds on closing it never count as its own: a review's builder
 * version its latest assignment named (`delivery.headSha`), the version the
 * advice on its findings reads, or the approved
 * version of an earlier part a part started on (`shape.built_on.head`,
 * docs/task-graph.md, "A part that starts at approval"). Undefined for any
 * other task, whose copy starts on the main line.
 */
export function startedVersion(record: TaskRecord): string | undefined {
  if (readsBuilder(record) || isReviewAdvice(record.shape)) return record.delivery?.headSha;
  return record.shape?.built_on?.head;
}

type PullRead = { tasks: Pick<TaskService, "changeFor" | "changesFor">; batch: number | undefined };

/**
 * What a task's working copy holds of its own (#1112, INF-15700). A copy
 * that starts on another task's version (`startedVersion`) holds each of
 * that task's commits not yet on the main branch too, though that task
 * carries them on. Its own work is its edits and the commits its checkout
 * holds past that version, read where the copy lives (`unpushedCommits`).
 * The holds on closing and discarding it read this; its close still saves
 * the whole copy. Any other task's reading stands as read, and so does one
 * while nothing can say what lies past its version: a computer on an older
 * contract or out of reach, or no folder here.
 */
export async function ownWork(
  record: TaskRecord,
  work: UnmergedWork,
  machines?: Pick<CrewMachines, "unpushed">,
): Promise<UnmergedWork> {
  const started = startedVersion(record);
  // While its checks follow a change it selected, `headSha` is that change's
  // version, and the read past a version answers nothing.
  if (!started || record.delivery?.checkTarget || work.unlandedCommits === 0) return work;
  const past = await unpushedCommits(record, started, machines, null);
  if (past === null) return work;
  // Commits it took in from the main branch also lie past its version, and
  // the reading as read leaves those out, so the smaller count stands.
  const own = Math.min(work.unlandedCommits, past?.commits.length ?? 0);
  return { dirty: work.dirty, unlandedCommits: own };
}

/**
 * The task's own pull requests: each one it opened that has not merged -
 * its own branch's, which its record names while it is the current change
 * and its own change keeps after, and one its `open_change` opened on
 * another branch (`openedByTask`) or in another project the app manages,
 * where nothing else opens one (INF-2510). A pull request it only reviewed
 * or checked is someone else's, even while it is the current change. The
 * open batch's pull request in its project is the batch's, whichever task
 * read it: a close sends nothing to it, and only the batch's recorded
 * repair waits on its hold (`unansweredBatch`).
 */
export function ownPullNumbers(record: TaskRecord, { tasks, batch }: PullRead): Set<number> {
  const numbers = new Set<number>();
  const others = new Set(otherChangeNumbers(record));
  const opened = (number: number, repoId: string | null): boolean =>
    repoId !== record.repoId || openedByTask(record, number, repoId);
  const current = record.delivery?.prNumber;
  if (
    current !== undefined &&
    (!others.has(current) || opened(current, otherChangeRepoId(record, current) ?? record.repoId))
  )
    numbers.add(current);
  const own = tasks.changeFor(record.id);
  for (const change of tasks.changesFor(record.id)) {
    const number = change.handle?.number;
    if (number === undefined || change.receipt?.outcome === "merged") continue;
    if ((change.id === own?.id && !others.has(number)) || opened(number, change.repoId))
      numbers.add(number);
  }

  if (batch !== undefined && otherChangeRepoId(record, batch) === undefined) numbers.delete(batch);
  return numbers;
}
