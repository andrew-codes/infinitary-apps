import type { Card } from "@shared/cards";
import { type SaidPart, said, saidPart } from "@shared/i18n/said";
import {
  adviceCounts,
  isReviewAdvice,
  REVIEW_ADVICE_ACTION,
  type ReviewAdviceVerdict,
  reviewAdviceVerdictOf,
} from "@shared/reviewAdvice";
import type { EmittedAction } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import type { ReviewAdvice, ReviewAdviceRun } from "../storage/taskRecordTypes";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { planCardVersion } from "./planCritiques";
import { askedQuestions, drawnWithAdvice, recommendedPicksOf } from "./reviewAdviceDraw";
import { reviewedTaskOf } from "./reviewCard";
import type { PickTarget } from "./reviewModelMenu";
import {
  closeSecondRead,
  endAway,
  endNotRun,
  pressSecondRead,
  redrawSecondRead,
  type SecondRead,
  type SecondReadAt,
  servedLabel,
  tellAuthor,
} from "./secondReads";

type Tasks = Pick<TaskService, "get" | "delivery" | "graph">;
type Cards = Pick<CardService, "get" | "put">;

const ADVICE_VERDICT_WORDS: Record<ReviewAdviceVerdict["verdict"], SaidPart> = {
  advised: saidPart("recordClosedReviewAdviceAdvised"),
  blocked: saidPart("recordClosedReviewAdviceBlocked"),
};

/** What a reviewer declares of its card, before the host adds anything. */
type PlanCardInput = Parameters<typeof planCardVersion>[0];
type FindingCardInput = Omit<PlanCardInput, "actions"> & {
  actions?: readonly (NonNullable<PlanCardInput["actions"]>[number] & {
    effect?: unknown;
    care?: unknown;
  })[];
};

/**
 * The builder an independent reviewer's card asks about, when that card is
 * one its captain may take advice on: the reviewer's own decision with one
 * default and no host effect. A first mate's card about a blocked review and
 * a merge card are none.
 */
function advisedBuilder(
  tasks: Tasks,
  reviewId: string,
  declared: FindingCardInput,
): string | undefined {
  const review = tasks.get(reviewId);
  if (review?.shape?.kind !== "review" || review.shape.kind_source !== "host:review")
    return undefined;
  const actions = declared.actions ?? [];
  if (actions.filter((action) => action.default).length !== 1) return undefined;
  if (actions.some((action) => action.effect || action.care)) return undefined;
  return review.parentId ?? undefined;
}

/** The advice kept for a card on the builder it asks about. */
export function reviewAdviceOf(
  builder: Pick<TaskRecord, "delivery"> | undefined,
  cardId: string,
): ReviewAdvice | undefined {
  return builder?.delivery?.reviewAdvice?.find((entry) => entry.cardId === cardId);
}

function writeAdvice(tasks: Tasks, builderId: string, entries: ReviewAdvice[]): void {
  tasks.delivery.recordChangeEvidence(builderId, {
    reviewAdvice: entries.length > 0 ? entries : undefined,
  });
}

/** A finding card's advice as `secondReads.ts` keeps it: one run for each card, on the builder it asks about. */
export const REVIEW_ADVICE: SecondRead<ReviewAdviceRun> = {
  run: (tasks, { ownerId, cardId }) => reviewAdviceOf(tasks.get(ownerId), cardId)?.run,
  write: (tasks, { ownerId, cardId }, run) => {
    const entries = tasks.get(ownerId)?.delivery?.reviewAdvice ?? [];
    writeAdvice(
      tasks,
      ownerId,
      entries.map((entry) => (entry.cardId === cardId ? { ...entry, run } : entry)),
    );
  },
  kept: (record) =>
    (record.delivery?.reviewAdvice ?? []).map(({ cardId }) => ({ ownerId: record.id, cardId })),
  cardOf: (tasks, { ownerId, cardId }) => reviewAdviceOf(tasks.get(ownerId), cardId)?.cardId,
  drawn: (tasks, ownerId, card, run) => {
    const kept = reviewAdviceOf(tasks.get(ownerId), card.id);
    if (!kept || reviewedTaskOf(card, tasks) !== ownerId) return undefined;
    const reviewer = card.taskId ? tasks.get(card.taskId) : undefined;
    return drawnWithAdvice(
      card as Card & { actions: (Card["actions"][number] & { advise?: true })[] },
      { ...kept, run },
      !reviewer || TaskService.isClosed(reviewer),
    );
  },
  words: {
    started: (words) =>
      words ? said("cardReviewAdviceStartedWords", { words }) : said("cardReviewAdviceStarted"),
    didNotStart: saidPart("recordNoteReviewAdviceDidNotStart"),
    notRun: (why) => said("recordNoteReviewAdviceNotRun", { why }),
    closeFailed: (error) => said("recordNoteReviewAdviceCloseFailed", { error }),
  },
};

/**
 * A reviewer's card as it goes up, with Advise, its Advice line and what the
 * advice left on it, by the version the reviewer declared.
 */
export function withReviewAdvice<
  C extends { title: string; body: string; actions: EmittedAction[] },
>(
  tasks: Tasks,
  reviewId: string,
  cardId: string | undefined,
  declared: FindingCardInput,
  card: C,
): C {
  const builder = advisedBuilder(tasks, reviewId, declared);
  // A reviewer's own choice named like Advise keeps its place, and the card offers none.
  if (!builder || card.actions.some((action) => action.id === REVIEW_ADVICE_ACTION)) return card;
  const kept = cardId ? reviewAdviceOf(tasks.get(builder), cardId) : undefined;
  const version = planCardVersion(declared);
  return drawnWithAdvice(card, { cardId: cardId ?? "", version, run: kept?.run }, false);
}

/**
 * Keep the finding card up now and its version on the builder it asks about,
 * which the Advise press and line read. One that asks nothing any more takes
 * its advice with it, and so does each card no longer up.
 */
export function keepFindingShown(
  tasks: Tasks,
  cards: Pick<CardService, "get">,
  reviewId: string,
  cardId: string,
  declared: FindingCardInput,
): void {
  const review = tasks.get(reviewId);
  const builderId = advisedBuilder(tasks, reviewId, declared);
  const about = builderId ?? (review?.shape?.kind === "review" ? review.parentId : undefined);
  const builder = about ? tasks.get(about) : undefined;
  if (!builder) return;
  const entries = builder.delivery?.reviewAdvice ?? [];
  const known = reviewAdviceOf(builder, cardId);
  if (!builderId && !known) return;
  const others = entries.filter((entry) => entry.cardId !== cardId && cards.get(entry.cardId));
  writeAdvice(tasks, builder.id, [
    ...others,
    ...(builderId ? [{ ...known, cardId, version: planCardVersion(declared) }] : []),
  ]);
}

/** End the Advise press's send-away of this card (`endAway`). */
export function endAdviceAway(
  tasks: Tasks,
  card: Pick<Card, "id" | "taskId" | "author" | "reviewTaskId">,
): void {
  const ownerId = reviewedTaskOf(card, tasks);
  if (ownerId) endAway(tasks, REVIEW_ADVICE, { ownerId, cardId: card.id });
}

/**
 * A review-kind task closed: advice that never reported says so on its card,
 * and a reviewer's cards show the advice nobody is left to answer.
 */
export function adviceAfterClose(tasks: Tasks, cards: Cards, closed: TaskRecord): void {
  const builderId = isReviewAdvice(closed.shape)
    ? closed.parentId && tasks.get(closed.parentId)?.parentId
    : closed.shape?.kind === "review" && closed.parentId;
  const entries = builderId ? tasks.get(builderId)?.delivery?.reviewAdvice : undefined;
  for (const { cardId, run } of entries ?? [])
    if (run?.reviewId === closed.id || run?.reviewerId === closed.id)
      redrawSecondRead(tasks, cards, REVIEW_ADVICE, { ownerId: builderId as string, cardId });
}

/**
 * The captain's Advise press on a reviewer's own Review finding card and the
 * advice it starts (docs/delivery-rigor.md, "Advising on review findings"):
 * the press closes, approves and files nothing; the advice is a review child
 * of the reviewer whose one typed verdict goes to the reviewer once, or onto
 * the card unchanged when the review has closed.
 */
export class ReviewAdvices {
  constructor(private readonly core: CrewCore) {}

  private get tasks(): TaskService {
    return this.core.options.tasks;
  }

  /** The press (`pressSecondRead`) on a finding card its builder's record names. */
  press(
    card: Card,
    words: string | undefined,
    /** Where the model picked on the button's menu leads; absent for Auto. */
    picked?: Promise<PickTarget>,
  ): Record<string, never> {
    const builderId = reviewedTaskOf(card, this.tasks);
    const kept = builderId ? reviewAdviceOf(this.tasks.get(builderId), card.id) : undefined;
    if (!builderId || !card.taskId || !kept || kept.run?.state === "running") return {};
    const trimmed = words?.trim() || undefined;
    const now = this.core.now();
    const run: ReviewAdviceRun = {
      reviewerId: card.taskId,
      version: kept.version,
      state: "running",
      recommended: recommendedPicksOf(askedQuestions(card)),
      ...(trimmed ? { words: trimmed } : {}),
      awayAt: now,
      at: now,
    };
    const at = { ownerId: builderId, cardId: card.id };
    pressSecondRead(this.core, REVIEW_ADVICE, at, run, picked, (model) =>
      this.core.intake.commissionAdvice(card.id, {
        ...(trimmed ? { words: trimmed } : {}),
        ...model,
      }),
    );
    return {};
  }

  /**
   * The captain answered a finding card, or the app did under Decide
   * automatically, while its advice still ran: nothing is left to advise on.
   */
  async answered(card: Card): Promise<void> {
    const builderId = reviewedTaskOf(card, this.tasks);
    const run = builderId ? reviewAdviceOf(this.tasks.get(builderId), card.id)?.run : undefined;
    const advice = run?.reviewId ? this.tasks.get(run.reviewId) : undefined;
    if (run?.state !== "running" || !advice || TaskService.isClosed(advice)) return;
    await this.core.settling.closing.closeTask(advice.id, {
      status: "dropped",
      reason: "superseded",
      actor: "host",
      said: said("recordClosedReviewAdviceAnswered"),
      feed: false,
    });
  }

  /**
   * The advice reported: its typed verdict is its only answer. The counts go
   * on the builder's record and the card's line, the advice goes to the
   * reviewer once, and the advice closes. With the review closed, the card
   * shows it unchanged and comes back at once. No verdict, or a blocked one,
   * did not run.
   */
  async settle(task: TaskRuntime, result: unknown): Promise<void> {
    const advice = this.tasks.get(task.id);
    if (!advice || !isReviewAdvice(advice.shape)) return;
    const verdict = reviewAdviceVerdictOf(result);
    const reviewer = advice.parentId ? this.tasks.get(advice.parentId) : undefined;
    const builder = reviewer?.parentId ? this.tasks.get(reviewer.parentId) : undefined;
    const kept = builder?.delivery?.reviewAdvice?.find((entry) => entry.run?.reviewId === task.id);
    if (reviewer && builder && kept?.run && !TaskService.isClosed(builder))
      this.record(task, builder, reviewer, { ...kept, run: kept.run }, verdict);
    await closeSecondRead(
      this.core,
      REVIEW_ADVICE,
      advice.id,
      said("recordClosedReviewAdvice", {
        verdict: verdict
          ? ADVICE_VERDICT_WORDS[verdict.verdict]
          : saidPart("recordClosedReviewPlanNoVerdict"),
      }),
    );
  }

  private record(
    task: TaskRuntime,
    builder: TaskRecord,
    reviewer: TaskRecord,
    kept: ReviewAdvice & { run: ReviewAdviceRun },
    verdict: ReviewAdviceVerdict | undefined,
  ): void {
    const { cardId, run } = kept;
    const at = { ownerId: builder.id, cardId };
    if (!verdict || verdict.verdict === "blocked" || verdict.questions.length === 0) {
      const blocked = verdict?.verdict === "blocked";
      // i18n-exempt: an English record note
      const why = blocked
        ? verdict.blocked_reason.trim() || "it gave no reason"
        : "it reported no typed verdict";
      const host = { tasks: this.tasks, cards: this.core.cards, now: () => this.core.now() };
      endNotRun(host, REVIEW_ADVICE, at, run, { notRun: blocked ? "blocked" : "failed", why });
      return;
    }
    const counts = adviceCounts(verdict.questions, run.recommended);
    // Advice started with no model routed names the one its session ran on.
    const model = run.model ?? servedLabel(this.core.options.router, task);
    const card = this.core.cards.get(cardId);
    const told = card && run.toldAt === undefined && !TaskService.isClosed(reviewer);
    const now = this.core.now();
    REVIEW_ADVICE.write(this.tasks, at, {
      ...run,
      ...(model ? { model } : {}),
      state: "done",
      counts,
      questions: verdict.questions,
      at: now,
      ...(told ? { toldAt: now } : {}),
    });
    this.tasks.note(
      builder.id,
      said("recordNoteReviewAdviceFinished", {
        findings: String(counts.findings),
        correct: String(counts.correct),
        picks: String(counts.picks),
        options: String(counts.options),
      }),
      { news: true },
    );
    redrawSecondRead(this.tasks, this.core.cards, REVIEW_ADVICE, at);
    if (card && told) this.tellReviewer(at, reviewer, kept, model, verdict);
  }

  private tellReviewer(
    at: SecondReadAt,
    reviewer: TaskRecord,
    kept: ReviewAdvice & { run: ReviewAdviceRun },
    model: string | undefined,
    verdict: ReviewAdviceVerdict,
  ): void {
    const { run } = kept;
    const wake = {
      facts: {
        kind: "review-advice" as const,
        task: { id: reviewer.id, key: reviewer.key, title: reviewer.title },
        cardId: at.cardId,
        earlier: kept.version !== run.version,
        questions: verdict.questions,
        ...(model ? { model } : {}),
        ...(run.words ? { words: run.words } : {}),
      },
      once: `review-advice:${run.reviewId ?? run.at}`,
    };
    tellAuthor(this.core, REVIEW_ADVICE, at, reviewer.id, wake);
  }
}
