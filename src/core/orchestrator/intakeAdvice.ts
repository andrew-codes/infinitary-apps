import { randomUUID } from "node:crypto";
import { said } from "@shared/i18n/said";
import type { Slot } from "@shared/modelSlots";
import {
  isReviewAdvice,
  REVIEW_ADVICE_SOURCE,
  REVIEW_ADVICE_VERDICT_SCHEMA,
} from "@shared/reviewAdvice";
import { renderFinding } from "@shared/rigor";
import { shortTaskTitle } from "@shared/taskTitle";
import type { MessageFile } from "../overflow";
import { NOTHING_SPAWNED } from "../pi/crewTools";
import { tierFor } from "../routing/policy";
import type { RouteResult } from "../routing/router";
import { expectTaskProject, forgetTaskProject } from "../routing/taskProjects";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { briefCarriesPictures } from "./crewBrief";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TaskIntakeHost } from "./intake";
import { refuseUnservedName } from "./intakeReviews";
import { handedCard, threadLines } from "./planCritiqueFacts";
import { askedQuestions } from "./reviewAdviceDraw";
import { REVIEW_ADVICE, reviewAdviceOf } from "./reviewAdvices";
import { type ReviewAdviceFacts, renderReviewAdviceBrief } from "./reviewAdviceWords";
import { reviewAvoids } from "./reviewAvoids";
import { reviewedTaskOf } from "./reviewCard";
import { reviewPick, reviewPickSaid } from "./reviewPick";
import { endNotRun, nameOpenedModel, redrawSecondRead, servedLabel } from "./secondReads";
import { switchedShape } from "./switchLines";
import { withBasisVerdict } from "./workShape";

/** The name the finding card goes by in the advisor's hand-over folder. */
const FINDING_CARD_FILE = "review-finding-card.html";

/**
 * The advice on a reviewer's findings: the commission of the advisor
 * crewmate an Advise press starts (docs/delivery-rigor.md, "Advising on
 * review findings"). `TaskIntake` builds it and delegates its ask here.
 */
export class IntakeAdvice {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskIntakeHost,
  ) {}

  /**
   * What the advisor reads: the captain's words, the builder's goal and
   * report, the finding card, its thread and the findings the review
   * recorded, at the version they read. Never a session. The approved plan
   * rides the brief's basis section, whose basis is the builder.
   */
  private async facts(
    builder: TaskRecord,
    reviewer: TaskRecord,
    card: NonNullable<ReturnType<TaskIntakeHost["cards"]["get"]>>,
    words: string | undefined,
  ): Promise<{ facts: ReviewAdviceFacts; files: MessageFile[] }> {
    // The round whose questions the card asks: this reviewer's newest record
    // that holds a finding for the captain. A later pass holds none.
    const round = builder.delivery?.liveValidation?.reviews.findLast(
      (entry) =>
        entry.reviewer === reviewer.id &&
        entry.findings?.some((finding) => finding.action === "ask-user"),
    );
    const headSha = round?.head ?? reviewer.delivery?.headSha;
    if (!headSha) throw new Error("The review records no version its findings read.");
    const read = await this.host.reviews.reviewFacts(builder).catch(() => undefined);
    const base = read?.builtOn?.head ?? read?.base;
    const { served, files } = handedCard(this.options, card, FINDING_CARD_FILE);
    return {
      facts: {
        builderTitle: builder.title,
        builderKey: builder.key || builder.id,
        goal: builder.intent?.goal?.trim() || builder.goal?.trim() || builder.title,
        userWords: builder.intent?.userWords ?? "",
        ...(words ? { pressWords: words } : {}),
        thread: threadLines(this.host.cards, card.id),
        card: served,
        asked: askedQuestions(card),
        findings: (round?.findings ?? [])
          .filter((finding) => finding.action === "ask-user")
          .map(renderFinding),
        headSha,
        ...(base ? { base } : {}),
        builderReport: builder.outcome ?? "",
      },
      files,
    };
  }

  /**
   * Starts the advice on a finding card as shown. The advisor is a read-only
   * review child of the reviewer, in a fresh copy of the builder's change at
   * the version the findings read, on the builder's computer. With no model
   * to take it, nothing starts and the card's line says so.
   */
  async commissionAdvice(
    cardId: string,
    input: { words?: string; named?: string; level?: Slot },
  ): Promise<void> {
    const { tasks } = this.options;
    const card = this.host.cards.get(cardId);
    const builderId = card ? reviewedTaskOf(card, tasks) : undefined;
    const builder = builderId ? tasks.get(builderId) : undefined;
    const reviewer = card?.taskId ? tasks.get(card.taskId) : undefined;
    const kept = reviewAdviceOf(builder, cardId);
    if (!card || !builder || !reviewer || !kept?.run || TaskService.isClosed(builder))
      throw new Error(`${NOTHING_SPAWNED} No Review finding card is up to advise on.`);
    const run = kept.run;
    const at = { ownerId: builder.id, cardId };
    const taskId = randomUUID().slice(0, 8);
    const { facts, files } = await this.facts(builder, reviewer, card, input.words);
    const brief = renderReviewAdviceBrief(facts);
    // i18n-exempt: a task title the advisor and the record read, like a review's
    const title = shortTaskTitle(`Advice: ${builder.title}`);
    const asked = withBasisVerdict(tasks, {
      kind: "review",
      kind_source: REVIEW_ADVICE_SOURCE,
      basis: builder.id,
      result_schema: REVIEW_ADVICE_VERDICT_SCHEMA as unknown as Record<string, unknown>,
      ...(input.named ? { override_model_id: input.named } : {}),
    });
    const leveled = input.level ? switchedShape(asked, { level: input.level }) : asked;
    const route = {
      ...reviewAvoids(this.options.router, { shape: asked, parentId: reviewer.id }),
      images: briefCarriesPictures(tasks, taskId, asked),
    };
    const pick = input.named
      ? undefined
      : await reviewPick(this.options, this.host.placement, {
          builder,
          reviewId: taskId,
          brief: brief,
          shape: leveled,
          route,
          started: "advice",
          ...(input.words ? { words: input.words } : {}),
        });
    // Advice never waits: a model a direction says to wait for stays a preference.
    const shape = pick ? { ...leveled, review_model: pick.key } : leveled;
    const machine = builder.deviceId ?? null;
    const unserved = (routed: RouteResult | undefined) =>
      !this.host.placement.startFindsModel(machine, routed);
    // The captain may have answered or the reviewer withdrawn the card meanwhile.
    const stillAsked = () =>
      this.host.cards.get(cardId) !== undefined &&
      reviewAdviceOf(tasks.get(builder.id), cardId)?.run?.at === run.at;
    expectTaskProject(tasks, taskId, builder.projectId ?? null);
    const routed = await this.host.placement
      .routeTask(taskId, brief, shape, machine, route, (routed) => {
        refuseUnservedName(this.options, this.host, builder, input.named, routed);
        if (unserved(routed) || !stillAsked()) return;
        tasks.create({
          id: taskId,
          kind: "work",
          title,
          prompt: brief,
          intent: {
            // i18n-exempt: served to the advisor crewmate as its goal
            goal: `Advise on the review findings about "${builder.title}" and report one typed verdict.`,
            userWords: builder.intent?.userWords ?? "",
            constraints: [{ kind: "read-only" }],
          },
          repoId: builder.repoId,
          difficulty: routed?.bucket ?? tierFor(shape).bucket ?? null,
          shape,
          status: "active",
          parentId: reviewer.id,
        });
        tasks.placement.setDevice(taskId, machine);
        tasks.delivery.recordChangeEvidence(taskId, { headSha: facts.headSha });
      })
      .finally(() => forgetTaskProject(tasks, taskId));
    if (!stillAsked()) return;
    if (!tasks.get(taskId)) {
      const host = { tasks, cards: this.host.cards, now: () => this.host.now() };
      // i18n-exempt: an English why the record keeps; the card's line words it from notRun
      const why = "no model can take it now";
      endNotRun(host, REVIEW_ADVICE, at, run, { notRun: "no-model", why });
      return;
    }
    const model =
      routed?.choice && (this.options.router?.modelLabel(routed.choice) ?? routed.choice.id);
    // Read again: the captain may have opened the card early, which ended its send-away.
    const now = REVIEW_ADVICE.run(tasks, at) ?? run;
    REVIEW_ADVICE.write(tasks, at, {
      ...now,
      reviewId: taskId,
      ...(model ? { model } : {}),
    });
    if (pick) tasks.note(taskId, reviewPickSaid(pick, routed, this.options.router), { news: true });
    tasks.note(builder.id, said("recordNoteReviewAdviceStarted", { title }), { news: true });
    redrawSecondRead(tasks, this.host.cards, REVIEW_ADVICE, at);
    await this.host.startTask({
      taskId,
      title,
      brief,
      repoId: builder.repoId,
      routed,
      fresh: true,
      messageFiles: files,
    });
    const label = servedLabel(this.options.router, this.host.runtime(taskId));
    nameOpenedModel(tasks, this.host.cards, REVIEW_ADVICE, at, taskId, label);
  }
}

/** The live advice under a reviewer, which outlives its passing close as its card does. */
export function liveAdviceUnder(
  tasks: Pick<TaskService, "graph">,
  reviewerId: string,
): TaskRecord[] {
  return tasks.graph
    .children(reviewerId)
    .filter((child) => isReviewAdvice(child.shape) && !TaskService.isClosed(child));
}
