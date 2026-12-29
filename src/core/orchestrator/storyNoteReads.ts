import type { CardPlace } from "@shared/cardPlace";
import { type Card, isStoryNote } from "@shared/cards";
import { currentCheckStatus } from "@shared/checkSnapshot";
import { currentChange, currentReceipt, mergingClose } from "../storage/changeProjection";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import { closeLineOf } from "../tasks/taskCloses";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { HeldMergeFact } from "./heldMergeWake";
import { candidateHead, standingApprovals, standingAuthorization } from "./mergeAuthorization";
import { endedByNewWork } from "./replacedApprovals";
import { storyNoteMergeReceipt } from "./settleCardFacts";
import {
  contributionStatusLine,
  hasMergeLine,
  mergedWithoutClick,
  receiptMergedLine,
} from "./settleWords";
import { taskContributesUpstream } from "./workShape";

/** A story note held off the stack for its task's merge (INF-2533). */
function heldForMerge(place: CardPlace | undefined): boolean {
  return place?.place === "waiting" && place.wait.for === "merge";
}

export function heldMergeFact(
  record: TaskRecord | undefined,
  cards: CardService,
  policies: Pick<StoryNoteReadsHost, "taskAutonomy">,
): HeldMergeFact | undefined {
  if (!record) return undefined;
  const approval = standingAuthorization(record.delivery);
  if (
    !approval ||
    approval.issuer === "captain" ||
    (approval.issuer === "autonomy" && !policies.taskAutonomy(record.id))
  )
    return undefined;
  const card = cards.get(approval.card.id);
  if (
    !card ||
    card.taskId !== record.id ||
    !isStoryNote(card) ||
    (approval.card.lifecycleId && approval.card.lifecycleId !== card.lifecycleId) ||
    !heldForMerge(cards.place(card.id))
  )
    return undefined;
  const head = candidateHead(approval);
  const current = currentChange(record.delivery, record.branch);
  const red =
    current.number === approval.target.prNumber &&
    current.branch === approval.target.branch &&
    (record.delivery?.checkTarget?.repoId ?? record.repoId) === approval.target.repoId &&
    record.delivery?.headSha === head &&
    currentCheckStatus(record.delivery) === "red";
  return {
    issuer: approval.issuer,
    heldNote: card.id,
    head,
    ...(red ? { checks: "red" as const } : {}),
  };
}

/** What the story note reads from the supervisor that builds it. */
export interface StoryNoteReadsHost {
  readonly options: CrewSupervisorOptions;
  taskAutonomy: (taskId: string) => boolean;
  /** Whether the direction behind an ended approval may still approve the newer version (`MergeDirections.mayApproveAgain`). */
  mayApproveAgain: (record: TaskRecord, ended: MergeAuthorization) => boolean;
}

/**
 * A story note's reads from its task's record: whether the note waits for its
 * merge, the merge line it shows once merged, and whether another change of
 * the task is still open.
 */
export class StoryNoteReads {
  constructor(private readonly host: StoryNoteReadsHost) {}

  /**
   * Whether a story note stays off the stack until its task's merge has a
   * result (INF-2533): a task that merges on its own, open, with a saved
   * story, whose change has not merged. A change a standing direction
   * merges keeps its note off the stack while that direction has yet to
   * approve a newer version, too (INF-17450).
   */
  holdsUntilMerge(card: Card): boolean {
    if (!card.taskId || !isStoryNote(card)) return false;
    const record = this.host.options.tasks.get(card.taskId);
    if (!record || TaskService.isClosed(record)) return false;
    if (
      taskContributesUpstream(
        record,
        record.repoId ? this.host.options.repos.get(record.repoId) : undefined,
      )
    )
      return false;
    const approvals = standingApprovals(record.delivery);
    for (const ended of endedByNewWork(record.delivery?.mergeAuthorization))
      if (this.host.mayApproveAgain(record, ended)) approvals.push(ended);
    // Removing the merge button makes a new offer in the same card lifecycle. The approval still belongs to that card, including on a quick task with no published story.
    const directed =
      record.pendingSettle?.direction?.cardId === card.id ||
      approvals.some(
        (approval) =>
          approval.issuer === "direction" &&
          approval.card.id === card.id &&
          approval.card.lifecycleId === card.lifecycleId,
      );
    if (!directed && !(record.delivery?.presentation && this.host.taskAutonomy(record.id)))
      return false;
    return storyNoteMergeReceipt(record, card) === undefined;
  }

  /** The close each closed task recorded, by task and close time (`mergedLineOf`). */
  private readonly closes = new Map<string, { actor?: string; sentence?: string }>();

  /**
   * A story note's merge line once its change's receipt says merged
   * (INF-2678): the card stack draws it whenever the task's record changes.
   * The close that merged adds who closed it and the first mate's closing
   * sentence; a merge that kept the task open says the task continued.
   */
  mergedLineOf(card: Card): string | undefined {
    if (!card.taskId || !isStoryNote(card) || !hasMergeLine(card.body)) return undefined;
    const record = this.host.options.tasks.get(card.taskId);
    if (
      taskContributesUpstream(
        record,
        record?.repoId ? this.host.options.repos.get(record.repoId) : undefined,
      ) &&
      (record?.delivery?.ci === "merged" ||
        record?.delivery?.contributionState?.state === "merged" ||
        record?.delivery?.contributionState?.state === "closed")
    )
      return contributionStatusLine(record);
    const merge = record ? storyNoteMergeReceipt(record, card) : undefined;
    if (!record || merge?.at == null) return undefined;
    return receiptMergedLine(
      record,
      { ...merge, at: merge.at },
      this.mergingCloseOf(record),
      card.id,
    );
  }

  /**
   * The close that merged, or undefined while the task is open and after a
   * close that merged nothing: a merge that kept its task open still says so
   * after such a close.
   */
  private mergingCloseOf(record: TaskRecord): { actor?: string; sentence?: string } | undefined {
    if (!TaskService.isClosed(record) || !mergingClose(record.closedReason)) return undefined;
    const key = `${record.id}:${record.closedAt}`;
    const known = this.closes.get(key);
    if (known) return known;
    const event = closeLineOf(this.host.options.tasks.timeline(record.id), record);
    const sentence = event?.data?.closingSentence;
    const close = {
      ...(event?.actor ? { actor: event.actor } : {}),
      ...(typeof sentence === "string" ? { sentence } : {}),
    };
    this.closes.set(key, close);
    return close;
  }

  /**
   * When the task's change merged leaving no note (docs/card-authoring.md,
   * "Merge notes turned off"): its repository's merge notes were off as the
   * merge was recorded, and neither the receipt nor the close names the
   * captain's click. A release and a contribution to someone else's project
   * keep their notes.
   */
  quietMergeAt(taskId: string): number | undefined {
    const record = this.host.options.tasks.get(taskId);
    const receipt = record ? currentReceipt(record) : undefined;
    if (!record || receipt?.outcome !== "merged" || !receipt.quiet || receipt.at === null)
      return undefined;
    if (record.closedReason === "released") return undefined;
    if (
      taskContributesUpstream(
        record,
        record.repoId ? this.host.options.repos.get(record.repoId) : undefined,
      )
    )
      return undefined;
    return mergedWithoutClick(receipt, this.mergingCloseOf(record)) ? receipt.at : undefined;
  }

  /**
   * Whether a story note never yet shown closes unshown: its merge left no
   * note, and its crewmate's latest report does not name it as what the
   * captain must read.
   */
  closesUnshown(card: Card): boolean {
    if (!card.taskId || !isStoryNote(card)) return false;
    if (this.quietMergeAt(card.taskId) === undefined) return false;
    if (this.mergedLineOf(card) === undefined) return false;
    const report = this.host.options.tasks.lastReportEntries(card.taskId).at(-1);
    return report?.declared.waitingOnCaptain?.cardId !== card.id;
  }

  /**
   * Another pull request the task's record keeps that has not ended,
   * besides its current one (INF-2525): its merge card's line reads it.
   */
  otherChangeOpen(taskId: string): boolean {
    const current = this.host.options.tasks.get(taskId)?.delivery?.prNumber;
    return this.host.options.tasks
      .changesFor(taskId)
      .some(
        (change) =>
          change.handle?.number !== undefined &&
          change.handle.number !== current &&
          !change.receipt,
      );
  }
}
