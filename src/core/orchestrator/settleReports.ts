import type {
  AfterMergeShown,
  FiledAfterMergeStep,
  FirstmateAfterMergeStep,
  RaisedRequiredAction,
} from "@shared/afterMerge";
import { currentCheckStatus } from "@shared/checkSnapshot";
import { withoutHoldWords } from "@shared/holds";
import { englishOf, type Said, type SaidPart, said } from "@shared/i18n/said";
import { mergeHoldSaid, settleProblemSaid } from "@shared/plainProblem";
import { QUIET_MERGE_WORDS } from "../prompts/quietMergeWords";
import type { MergeWait } from "../storage/taskRecords";
import { CLOSE_EVENT_KIND } from "../tasks/taskCloses";
import { captainMergeCard } from "../tasks/taskDeliveries";
import { SETTLE_FOLD } from "../tasks/taskFeed";
import { TaskService } from "../tasks/taskService";
import { keptFeedSaid, openWorkPart } from "./mergeAuthorization";
import type { MergeIssuer } from "./mergeIssuerWords";
import { localConflictFills } from "./settleCardFacts";
import type { SettleOutcome, SettleServiceHost } from "./settleHost";
import type { MergeActor } from "./settleRefusals";
import { cannotMergeSaid, placeOf } from "./settleWords";
import type { TaskClose } from "./taskClose";

/** What a settle's feed line reads of its outcome. */
type FeedOutcome = Pick<
  SettleOutcome,
  "ok" | "text" | "problem" | "plain" | "plainSaid" | "refusal" | "followup"
>;

/**
 * The feed line for a settle the captain clicked. An outcome with no raw
 * failure is already written in the app's words and reads as-is; one that
 * quotes a git, gh or network error says what it means instead (the
 * vocabulary's error row, `plainProblem`), and the raw text stays on the
 * task's timeline.
 */
export function settleFeedLine(mode: "merge-pr" | "land" | "discard", result: FeedOutcome): string {
  const line = settleFeedSaid(mode, result);
  return typeof line === "string" ? line : englishOf(line);
}

/**
 * The settle's feed line (`settleFeedLine`) as a fact where the app words
 * it; an outcome already written in words reads as written.
 */
export function settleFeedSaid(
  mode: "merge-pr" | "land" | "discard",
  result: FeedOutcome,
): string | Said {
  const hold = mode === "discard" || result.ok ? undefined : heldBy(result);
  if (hold) return cannotMergeSaid(hold);
  // A hold's sentence tells an agent how it passes; his line leaves it out.
  const plain = result.problem
    ? settleProblemSaid(result.problem)
    : (result.plainSaid ?? result.plain);
  if (!plain) return withoutHoldWords(result.text);
  if (mode === "discard") {
    if (!result.ok) return said("settleCouldNotDiscard", { problem: plain });
    return result.followup
      ? said("settleDiscardedPullOpenThen", { problem: plain, followup: result.followup })
      : said("settleDiscardedPullOpen", { problem: plain });
  }
  return cannotMergeSaid(plain);
}

/** The hold that refused a merge, as a catalog line; a raw failure or a reason only in English has none. */
function heldBy(result: FeedOutcome): string | SaidPart | undefined {
  if (result.problem) return undefined;
  if (result.plainSaid) return result.plainSaid;
  // The refusal carries its tasks as facts, so the line can name them; its text could only be read as words.
  if (result.refusal?.refused === "waits-on" || result.refusal?.refused === "children-open")
    return openWorkPart(result.refusal);
  return result.plain ? undefined : mergeHoldSaid(result.text);
}

/**
 * What a settle leaves behind (`SettleService`): its Activity lines, the row
 * a refusal writes on the task's record, and the wake that tells the first
 * mate how it ended. It holds no settle state of its own, only the host the
 * service reads the tasks through.
 */
export class SettleReports {
  constructor(private readonly host: SettleServiceHost) {}

  /**
   * A refused merge is a row on the task's record, whatever stopped it
   * (FI3-1189's rule 1), and the tasks the refusal names - the blockers it
   * waits on, the parts still open - read it too (`TaskService.note`'s
   * `about`). Contention is not an outcome, and a refused discard is a row
   * only with a problem, as before.
   */
  recordRefusal(
    taskId: string,
    mode: "merge-pr" | "land" | "discard",
    result: SettleOutcome,
  ): void {
    if (result.ok || result.contention || !this.host.tasks.get(taskId)) return;
    if (mode === "discard") {
      if (result.problem) {
        this.host.tasks.note(taskId, result.text, {
          news: true,
          data: { problem: result.problem },
        });
      }
      return;
    }
    if (result.localConflict)
      this.settleLine(taskId, said("mergeLocalConflict", localConflictFills(result.localConflict)));
    this.host.tasks.note(taskId, result.text, {
      news: true,
      data: { refused: mode, ...(result.problem ? { problem: result.problem } : {}) },
      about: result.refusal?.tasks.map((task) => task.id) ?? [],
    });
  }

  /**
   * A settle's line in Activity, on its task's record so it carries the
   * task's key: the click, then whatever became of it, each taking the
   * last one's place (`SETTLE_FOLD`, INF-1845).
   */
  settleLine(taskId: string, line: string | Said): void {
    if (!this.host.tasks.get(taskId)) return;
    // A line in the app's words is saved as a fact beside its English (docs/i18n.md, "Saved facts").
    const fact = typeof line === "string" ? undefined : line;
    this.host.tasks.note(taskId, fact ? englishOf(fact) : (line as string), {
      news: true,
      feed: true,
      data: { feedLine: true, feedOnce: SETTLE_FOLD, ...(fact ? { said: fact } : {}) },
    });
  }

  reportOutcome(
    taskId: string,
    title: string,
    mode: "merge-pr" | "land" | "discard",
    confirm: boolean | undefined,
    result: SettleOutcome & { issuer?: MergeIssuer },
    kept: MergeWait | undefined,
    clicked = true,
    actor?: MergeActor,
  ): void {
    // The persistent feed is always a receipt of the outcome; the wake below
    // is what makes a refusal actionable. The card that triggered this
    // already vanished on click (instant acknowledgement), and the host
    // raises no retry card of its own (cards/tasks/agents P0, WI-3): a retry
    // is the Firstmate re-settling, or a decision card it emits. A raw
    // failure never reaches the feed (the vocabulary's error row): the line
    // says what it means, the raw text is kept on the task's timeline one
    // click deeper, and the wake carries it verbatim for the Firstmate.
    this.recordRefusal(taskId, mode, result);
    if (result.localConflict) return;
    // The click's line on the task's record gives way to its outcome
    // (`SETTLE_FOLD`, INF-1845). A merge that closed the task already has
    // its line: the close's own ("Merged #709 on GitHub"), and so has a
    // discard whose close already explains how to recover the work.
    const record = this.host.tasks.get(taskId);
    const merged =
      (result.ok && result.continued) ||
      (result.ok &&
        record &&
        TaskService.isClosed(record) &&
        (mode !== "discard" || (!result.problem && !result.plain)));
    if (kept)
      this.settleLine(
        taskId,
        keptFeedSaid(
          kept,
          placeOf(this.host.repos, record, ""),
          currentCheckStatus(record?.delivery),
          record?.delivery?.pullReview,
          result.refusal,
          result.asked,
        ),
      );
    // Contention settled nothing: the attempt that owns the task says what became of it.
    else if (!merged && !result.contention) this.settleLine(taskId, settleFeedSaid(mode, result));
    // A wait in line for a batch needs no decision, card or first mate turn.
    if (kept === "queue") return;
    // Nor does a version the host's own merge queue holds: the host reads the queue on its own.
    if (kept === "host-queue") return;
    // A merge that went through is the feed line above and nothing more,
    // unless it freed work only a start begins (friction 7 of the
    // captain's Oct 22 audit: 45 of 62 merge wakes were idle turns).
    // It also wakes once when the merge filed its story's after-merge steps
    // (INF-2796), so the first mate can drop one another task already covers.
    // A step its story left to the first mate, a change in the app, wakes it
    // too, naming the row the merge filed for it. So does a required action
    // the merge raised, so the first mate can drop one another task already
    // does (INF-6496 part 2).
    const wentThrough = result.ok && mode !== "discard";
    const afterMerge = wentThrough ? this.host.tasks.delivery.filedAfterMergeSteps(taskId) : [];
    const firstmateSteps = wentThrough
      ? this.host.tasks.delivery.firstmateAfterMergeSteps(taskId)
      : [];
    const raised = wentThrough ? this.host.tasks.delivery.raisedRequiredActions(taskId) : [];
    // A clicked card's steps the merge filed none of wake it too, naming them.
    const unfiled =
      wentThrough && afterMerge.length === 0 && firstmateSteps.length === 0
        ? this.unfiledShownSteps(taskId, actor)
        : [];
    if (
      wentThrough &&
      afterMerge.length === 0 &&
      firstmateSteps.length === 0 &&
      raised.length === 0 &&
      unfiled.length === 0 &&
      !this.freesWorkAwaitingStart(taskId)
    )
      return;
    this.wakeOnSettle(
      taskId,
      title,
      confirm ? `${mode} (confirmed)` : mode,
      { ...result, text: result.text },
      afterMerge,
      clicked,
      firstmateSteps,
      unfiled,
      raised,
    );
  }

  /**
   * The after-merge steps the merge card the captain clicked showed, when the
   * merge that went through filed none of them: the click trusted they
   * follow, so the task's record says so, once. Read from the clicked offer
   * as recorded, never from the story the merge read, which is what missed
   * them. The click is the one the filing read (`captainMergeCard`), which
   * weighs who merged: the close's actor when the merge closed the task,
   * else this settle's `actor`, as a merge that keeps the task open hands
   * it to the filing (`finishContinued`). Empty when no click of the
   * captain's merged it or the card showed no step.
   */
  private unfiledShownSteps(taskId: string, actor: MergeActor | undefined): AfterMergeShown[] {
    const record = this.host.tasks.get(taskId);
    const closing = record?.closedReason ? CLOSE_EVENT_KIND[record.closedReason] : undefined;
    const closedBy = closing
      ? this.host.tasks.timeline(taskId).findLast((event) => event.kind === closing)?.actor
      : actor && closeActor(actor);
    const card = record && captainMergeCard(record, closedBy);
    if (!card) return [];
    const shown = this.host.offeredAfterMerge?.(card.id, card.offerId) ?? [];
    if (shown.length === 0) return shown;
    const fact = said("mergedFiledNoShownStep", {
      steps: shown.map((step) => `"${step.title}"`).join(", "),
    });
    this.host.tasks.note(taskId, englishOf(fact), {
      news: true,
      feed: false,
      actor: "host",
      data: {
        said: fact,
        afterMergeUnfiled: { card: card.id, offer: card.offerId, steps: shown },
      },
    });
    return shown;
  }

  /**
   * Whether this merged task held open work that now waits on nothing and
   * that the ready sweep will not start - on request, or held by a gate
   * (`TaskService.graph.awaitsStart`). Only the Firstmate or the captain begins
   * it, and a task the Firstmate linked to wait on this merge - one its
   * report says it covers - is such work, so its after-merge check runs.
   * An active waiter needs no wake: the ready sweep steers it when this
   * task closes (`dependency-closed`).
   */
  private freesWorkAwaitingStart(taskId: string): boolean {
    const tasks = this.host.tasks;
    return tasks.graph
      .blocking(taskId)
      .some(
        (record) =>
          record.status === "open" &&
          tasks.graph.waitingOn(record.id).length === 0 &&
          tasks.graph.awaitsStart(record),
      );
  }

  /**
   * A host-owned settle the captain triggered - a card's land, merge-pr or
   * discard, and the shell's delete - comes back to the Firstmate as a
   * wake, exactly as a declared card choice would. The host answered on the
   * agent's behalf, so the agent hears the answer.
   *
   * Every refusal and failure wakes, and every discard: there is
   * deliberately no branch sorting the orchestratable ones from the rest,
   * because that classification is what broke this path - a discard
   * refused for want of `confirm` reads "call again with confirm true
   * after the captain chooses", an instruction that reached only the feed,
   * so no one could act on it. A merge or land that went through wakes
   * only when it freed work that only a start begins
   * (`freesWorkAwaitingStart`); any other success is its feed line alone.
   *
   * Three things this must get right:
   * - It runs only once the settle has fully resolved and after any close
   *   purge, so its task ref survives while anchoring the consuming decision.
   * - Only host-initiated settles come through here. Firstmate's own
   *   settle_task receives this same text as its tool result, so waking
   *   there too would deliver it twice.
   * - Contention is not an outcome (see SettleOutcome): nothing was
   *   settled, and the attempt that owns the task reports its own result.
   *   Waking here would announce a settle that never ran.
   *
   * A structured refusal (WI-12) rides the wake as its prose plus a fenced
   * JSON block, so the Firstmate can answer with one card whose actions
   * carry the `ways` as effects. The feed line stays the prose alone.
   *
   * A merge that did not go through raises no card of the host's own
   * (INF-2913): the captain sees only its Activity line, so the wake marks
   * it `unseen` and the Firstmate raises a card only when the next step is
   * the captain's. `clicked` false is the app's own merge under autonomy
   * (INF-2744): no click was made and its card is back up, so it is not
   * marked.
   */
  wakeOnSettle(
    taskId: string,
    title: string,
    chose: string,
    result: SettleOutcome & { issuer?: MergeIssuer },
    afterMerge: FiledAfterMergeStep[] = [],
    clicked = true,
    firstmateSteps: FirstmateAfterMergeStep[] = [],
    unfiledSteps: AfterMergeShown[] = [],
    raisedActions: RaisedRequiredAction[] = [],
  ): void {
    if (result.contention) return;
    this.host.notifyOp(
      {
        facts: {
          kind: "settled",
          issuer: result.issuer,
          task: { id: taskId, title },
          chose,
          outcome:
            result.ok && this.host.askEnding.leavesNoNote(taskId)
              ? `${result.text} ${QUIET_MERGE_WORDS}`
              : result.text,
          // A clicked merge that did not go through shows the captain no
          // card of the host's own (INF-2913): the wake says so.
          ...(clicked && !result.ok && !chose.startsWith("discard")
            ? { unseen: true as const }
            : {}),
          ...(result.refusal ? { refusal: result.refusal } : {}),
          ...(afterMerge.length ? { afterMerge } : {}),
          ...(firstmateSteps.length ? { firstmateSteps } : {}),
          ...(unfiledSteps.length ? { unfiledSteps } : {}),
          ...(raisedActions.length ? { raisedActions } : {}),
        },
      },
      "agent",
      taskId,
    );
  }
}

export function closeActor(actor: MergeActor): TaskClose["actor"] {
  return actor === "app" ? "host" : actor;
}
