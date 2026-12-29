import {
  validationAssignment,
  validationRevision,
  validationStateRevision,
} from "@shared/liveValidation";
import { isHostAssessment } from "@shared/planCritique";
import { renderSavedAppToolMentions } from "../axi/appToolWords";
import { NotOpenThere } from "../placed/crewMachines";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { currentCarefulApproval, routineRepairReviewDeferred } from "./carefulRepair";
import type { CrewFacts } from "./crewFacts";
import type { PlacementRecord, TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { lostComputer } from "./lostStarts";
import type { WakeOpenReview } from "./reportWakes";
import { type ReviewBriefFacts, reviewBriefParts } from "./reviewBrief";
import { storeFilesTree } from "./reviewCarry";
import { readsBuilder } from "./reviewCopy";
import { type ReviewRead, renderReviewHandoff, reviewRead } from "./reviewHandoff";
import type { Reviews } from "./reviews";
import { innerFactsOf } from "./wakes";

/**
 * What a review turn serves of its assignment: the text, when it serves
 * any, and what the conversation holds once it read this turn.
 */
export type ReviewServed = { text?: string; read?: ReviewRead };

/** What the review owner reads from the supervisor that builds it. */
export interface ReviewReadsHost {
  readonly options: CrewSupervisorOptions;
  reviewFacts: Reviews["reviewFacts"];
  claimRepair: Reviews["claimRepair"];
  taskDelivery: CrewFacts["taskDelivery"];
  outOfReach: CrewFacts["outOfReach"];
}

/** The review still has the assignment its commission prepared, and never reported on it. */
function keepsFirstAssignment(review: TaskRecord): boolean {
  return Boolean(review.delivery?.headSha && !review.outcome);
}

/**
 * The reads of a builder and its independent review (delivery rigor phase 2):
 * which review is open, whether its next turn re-reads, which builder it
 * reads, and the brief a review turn starts from.
 */
export class ReviewReads {
  /** Reviews whose last turn lost its computer: their lanes wait for the next sweep. */
  private readonly lostTurns = new Set<string>();

  constructor(private readonly host: ReviewReadsHost) {}

  /**
   * The live review task of a builder, if one is open (delivery rigor phase
   * 2). A repair assessment (FI3-663) is not its review.
   */
  openReviewOf(builderId: string): TaskRecord | undefined {
    return this.host.options.tasks.graph
      .openChildren(builderId)
      .find(
        (record) =>
          !TaskService.isClosed(record) &&
          record.shape?.kind === "review" &&
          !isHostAssessment(record.shape),
      );
  }

  /**
   * A builder's open review whose last verdict - recorded from that very
   * review - was findings or blocked, while no cap holds its re-reviews:
   * the builder's next report may bring the head it re-reviews.
   */
  reviewToReread(builder: TaskRecord, currentHead?: string): WakeOpenReview | undefined {
    const verdict = builder.delivery?.reviewVerdict;
    if (verdict !== "findings" && verdict !== "blocked") return undefined;
    const open = this.openReviewOf(builder.id);
    if (!open || this.host.options.tasks.graph.verdictReviewOf(builder)?.id !== open.id)
      return undefined;
    const approval = currentCarefulApproval(builder);
    if (
      currentHead &&
      approval &&
      open.createdAt <= approval.at &&
      routineRepairReviewDeferred(builder, currentHead)
    )
      return undefined;
    const head = builder.delivery?.reviewSha;
    return {
      key: open.key || open.id,
      verdict,
      ...(head ? { head } : {}),
      ...(builder.delivery?.liveValidation
        ? {
            evidenceRevision: open.delivery?.validationAssignment?.revision ?? 0,
            currentEvidenceRevision: validationRevision(builder.delivery.liveValidation),
            stateRevision: open.delivery?.validationAssignment?.stateRevision ?? 0,
            currentStateRevision: validationStateRevision(builder.delivery.liveValidation),
          }
        : {}),
    };
  }

  /** The builder a review task reads: its parent, the one stored join. */
  reviewBuilderOf(record: PlacementRecord | undefined): TaskRecord | undefined {
    if (!readsBuilder(record) || !record?.parentId) return undefined;
    return this.host.options.tasks.get(record.parentId);
  }

  /**
   * Whether a review's next turn must wait for its builder: the turn reads the
   * builder on the builder's computer, which is away or has not caught up with
   * the builder's conversation, though it may have with the review's own.
   * A first assignment is already prepared and reads without it, and a closed
   * builder may never catch up, so neither waits. Any review waits for its next
   * sweep once a turn of its lost that computer (`lostTurns`).
   */
  awaitsBuilder(review: TaskRecord | undefined): boolean {
    if (!review) return false;
    if (this.lostTurns.has(review.id)) return true;
    if (keepsFirstAssignment(review)) return false;
    const builder = this.reviewBuilderOf(review);
    if (!builder || TaskService.isClosed(builder)) return false;
    return this.host.outOfReach(builder.id);
  }

  /** The review's lane is swept: a turn that lost its computer goes again. */
  swept(reviewId: string): void {
    this.lostTurns.delete(reviewId);
  }

  /**
   * What the review's turn reads and prepares on its builder's computer
   * (`readAssignment`). One that loses the computer on the way began nothing
   * its model heard, so its words go back to their lane unspent
   * (`NotOpenThere`) and wait there (`awaitsBuilder`).
   */
  async refreshReview(
    task: TaskRuntime,
    rows: readonly number[] = [],
    held?: ReviewRead,
  ): Promise<ReviewServed | undefined> {
    try {
      return await this.readAssignment(task, rows, held);
    } catch (caught) {
      const review = this.host.options.tasks.get(task.id);
      const builder = this.reviewBuilderOf(review);
      if (!review || !builder || !lostComputer(caught)) throw caught;
      // A closed builder may never be caught up with, so waiting for it could last forever.
      if (TaskService.isClosed(builder) && this.host.outOfReach(builder.id)) throw caught;
      // A closing connection refuses orders before the computer reads as gone,
      // so a turn that went again at once would repeat without a pause.
      if (!this.awaitsBuilder(review)) this.lostTurns.add(review.id);
      throw new NotOpenThere(review.id);
    }
  }

  /**
   * Refresh only between review turns; never move a checkout under a running reviewer.
   * A turn whose `rows` open a new conversation is served the assignment even when it
   * is still the first one, unless the restart reason carries the review section itself:
   * a review's carries only the rest of its brief (`CrewSessions.recordRestart`).
   * `held` is what this very conversation already read of its assignment: a turn then
   * serves only what changed since (`renderReviewHandoff`), and nothing when nothing did.
   */
  private async readAssignment(
    task: TaskRuntime,
    rows: readonly number[],
    held: ReviewRead | undefined,
  ): Promise<ReviewServed | undefined> {
    const restarted = rows.some((id) => {
      const facts = this.host.options.inbox.get(id)?.facts;
      return facts?.kind === "conversation-restart" && (!facts.brief || facts.reviewRest === true);
    });
    const review = this.host.options.tasks.get(task.id);
    const builder = this.reviewBuilderOf(review);
    if (!review || !builder) return undefined;
    if ((review.deviceId ?? null) !== (builder.deviceId ?? null))
      throw new Error(
        "This review started on another computer. Close it and commission a new review on the builder's computer.",
      );
    // A new conversation read nothing of the assignment, whatever the old one held.
    const read = restarted ? undefined : held;
    // The first assignment is already prepared and briefed at commission.
    // Keep it through retries while the builder's head is still that one;
    // a turn after a first turn that ended with no report, such as a
    // provider failure, takes the builder's newer commit like any later
    // turn (INF-3141). A head that cannot be read then keeps the prepared one.
    const firstAssignment = keepsFirstAssignment(review);
    const facts = await this.host.reviewFacts(builder, read?.head).catch((caught: unknown) => {
      if (firstAssignment) return undefined;
      throw caught;
    });
    if (!facts) {
      const kept = restarted ? renderSavedAppToolMentions(review.prompt) : "";
      return kept ? { text: kept } : undefined;
    }
    // A later turn whose prompt came back unread has moved the record's head already, so the brief
    // told this one only when it names it.
    if (
      firstAssignment &&
      !restarted &&
      facts.headSha === review.delivery?.headSha &&
      review.prompt.includes(facts.headSha)
    )
      return this.briefedRead(review, builder, facts);
    const approval = currentCarefulApproval(builder);
    if (
      approval &&
      review.createdAt <= approval.at &&
      rows.some((id) => this.host.options.inbox.get(id)?.facts?.kind === "review-handoff") &&
      routineRepairReviewDeferred(builder, facts.headSha)
    )
      return undefined;
    this.host.options.tasks.delivery.recordChangeEvidence(review.id, {
      validationAssignment: validationAssignment(builder.delivery?.liveValidation, facts.headSha),
    });
    const previousHead = review.delivery?.headSha;
    if (!review.intent) throw new Error("The review has no recorded brief to refresh.");
    if (facts.headSha !== previousHead) {
      const base = {
        task: builder.id,
        headSha: facts.headSha,
        ...(previousHead ? { previousHead } : {}),
      };
      if (review.deviceId) {
        await this.host.options.machines?.prepare(review.deviceId, review.id, review.repoId, base);
      } else {
        const copy = review.workspaceState === "present" ? review.worktreeDir : undefined;
        task.workspace = await this.host.options.workspace.createTaskWorktree(
          review.id,
          review.repoDir,
          copy ? { ...base, copy } : base,
          undefined,
          review.branch || undefined,
        );
      }
      this.host.options.tasks.delivery.recordChangeEvidence(
        review.id,
        {
          headSha: facts.headSha,
          ...(facts.changeReading
            ? { reviewChange: facts.changeReading }
            : { reviewChange: undefined }),
          reviewLines: facts.changeLines,
        },
        {
          kind: "review",
          text: `review assigned at ${facts.headSha.slice(0, 7)}`,
          feed: false,
        },
      );
      storeFilesTree(this.host.options.tasks, builder.id, facts.headSha, facts.filesTree);
    }
    // A review assigned at a repair's version its crewmate declared unknown settles that repair.
    if (facts.repair) this.host.claimRepair(builder.id, review.id, facts.headSha);
    const built = this.briefParts(review, builder, facts);
    if (read) {
      // The same conversation read an earlier assignment: only what changed since.
      const text = renderReviewHandoff({
        built,
        facts: this.scoped(review, facts),
        read,
        builder: builder.key || builder.id,
        reportCarried: rows.some((id) => {
          const row = innerFactsOf(this.host.options.inbox.get(id)?.facts);
          return row?.kind === "review-handoff" && row.excerpt === facts.builderReport;
        }),
      });
      return text === undefined
        ? undefined
        : { text, read: reviewRead(built, this.scoped(review, facts), read) };
    }
    // The whole assignment, on every turn of a conversation that holds none of it: the turn
    // leaves it out only when its conversation already read this very one (`CrewTurns.runTurn`,
    // `heldAssignment`), so a prompt that failed before the model read it sends it again.
    return {
      text: built.parts.flatMap((part) => part.lines).join("\n"),
      read: reviewRead(built, this.scoped(review, facts)),
    };
  }

  /** The scope set at commission holds for every turn (INF-401). */
  private scoped(review: TaskRecord, facts: ReviewBriefFacts): ReviewBriefFacts {
    const passedHead = review.delivery?.passedHead;
    return passedHead ? { ...facts, passedHead } : facts;
  }

  private briefParts(review: TaskRecord, builder: TaskRecord, facts: ReviewBriefFacts) {
    if (!review.intent) throw new Error("The review has no recorded brief to refresh.");
    return reviewBriefParts(
      review.intent,
      this.host.taskDelivery(builder.id) ?? "local-only",
      this.scoped(review, facts),
    );
  }

  /**
   * The first assignment its commission briefed, as the conversation holds it
   * once it read its brief: only when the review section the brief served is
   * this very assignment, so a later handoff is the difference against what
   * was actually served.
   */
  private briefedRead(
    review: TaskRecord,
    builder: TaskRecord,
    facts: ReviewBriefFacts,
  ): ReviewServed | undefined {
    if (!review.intent) return undefined;
    const joined = this.briefParts(review, builder, facts)
      .parts.flatMap((part) => part.lines)
      .join("\n");
    if (joined !== renderSavedAppToolMentions(review.prompt)) return undefined;
    return {
      read: reviewRead(this.briefParts(review, builder, facts), this.scoped(review, facts)),
    };
  }
}
