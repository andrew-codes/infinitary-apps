import type { Card, CardAction } from "@shared/cards";
import { offeringKey, parseOfferingKey, providerLabel, type Slot } from "@shared/modelSlots";
import type { SwitchLevel, SwitchMiss } from "@shared/modelSwitch";
import { PLAN_CRITIQUE_SOURCE } from "@shared/planCritique";
import { REVIEW_ADVICE_SOURCE } from "@shared/reviewAdvice";
import { hasModelMenu, type ReviewModelPick, type ReviewModels } from "@shared/reviewModels";
import type { WorkShape } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { briefCarriesPictures } from "./crewBrief";
import type { CrewCore } from "./crewCore";
import { reviewAvoids } from "./reviewAvoids";
import { reviewedTaskOf } from "./reviewCard";
import type { ReviewStart } from "./reviewerChoice";
import { type ReviewPick, reviewPick } from "./reviewPick";
import { switchedShape } from "./switchLines";
import { switchLevels } from "./switchOptions";
import { withBasisVerdict } from "./workShape";

/** How long one card's standing-direction answer serves its menu again, so reopening it asks no model. */
const DIRECTION_KEPT_MS = 120_000;

/** What a review button's run is about: the planner Critique reads, the builder Review carefully reads, or the builder whose findings Advise weighs. */
type Subject = {
  task: TaskRecord;
  started: ReviewStart;
  shape: WorkShape;
  tag: "planned" | "built";
  /** The reviewer whose card Advise is on, which the advice runs under. */
  reviewerId?: string;
};

/**
 * Where a pick leads at the press: a named model by its key, a level whose
 * Auto the start resolves, or a model that cannot take the run now, with
 * why, in the menu's closed reason and routing's English for the record.
 */
export type PickTarget =
  | { named: string; name: string }
  | { level: Slot }
  | { miss: SwitchMiss; why: string; name: string };

/**
 * The model menu on a card's review buttons (docs/delivery-rigor.md,
 * "Choosing the model that reviews"): what it lists, read where the run
 * would go with the start's own provider avoidance, and what a press's
 * pick leads to. It only reads; the press starts the run as before.
 */
export class ReviewModelMenu {
  private readonly directions = new Map<string, { at: number; pick: ReviewPick | undefined }>();

  constructor(private readonly core: CrewCore) {}

  /** The menu `inf:cards:review-models` answers for a shown card's button. */
  async read(cardId: string, actionId: string): Promise<ReviewModels> {
    const card = this.core.cards.shown(cardId);
    const action = card?.actions.find((each) => each.id === actionId);
    const subject = card && action ? this.subject(card, action) : undefined;
    if (!subject) return { ok: false, reason: "no-menu" };
    const levels = await this.levels(subject);
    if (!levels) return { ok: false, reason: "no-routing" };
    return { ok: true, levels };
  }

  /**
   * What the press's pick starts on: a named model the menu lists and that
   * can take the run, a level, or why the named one cannot. A model the
   * menu does not list reads as served nowhere here.
   */
  async target(card: Card, action: CardAction, pick: ReviewModelPick): Promise<PickTarget> {
    if ("level" in pick) return { level: pick.level };
    const subject = this.subject(card, action);
    const read = subject ? await this.menu(subject) : undefined;
    const model = read?.models.find((each) => offeringKey(each.ref) === pick.model);
    const name = this.name(model?.ref ?? parseOfferingKey(pick.model));
    if (!model)
      // i18n-exempt: routing's English for the record, as `preferenceMiss` words it
      return { miss: "unserved", why: "no sign-in serves it here", name };
    if (model.missKind) return { miss: model.missKind, why: model.miss ?? model.missKind, name };
    return { named: pick.model, name };
  }

  private subject(card: Card, action: CardAction): Subject | undefined {
    if (!hasModelMenu(action) || !card.taskId) return undefined;
    const task = this.core.options.tasks.get(card.taskId);
    // A closed reviewer's card stays up, and its Advise still reads the builder.
    if (action.advise) return this.advised(card, task);
    if (!task || TaskService.isClosed(task)) return undefined;
    const critique = action.critique === true;
    return {
      task,
      started: critique ? "critique" : "click",
      shape: withBasisVerdict(this.core.options.tasks, {
        kind: "review",
        kind_source: critique ? PLAN_CRITIQUE_SOURCE : "host:review",
        basis: task.id,
      }),
      tag: critique ? "planned" : "built",
    };
  }

  private advised(card: Card, reviewer: TaskRecord | undefined): Subject | undefined {
    const { tasks } = this.core.options;
    const builderId = reviewedTaskOf(card, tasks);
    const builder = builderId ? tasks.get(builderId) : undefined;
    if (!reviewer || !builder || TaskService.isClosed(builder)) return undefined;
    return {
      task: builder,
      started: "advice",
      shape: withBasisVerdict(tasks, {
        kind: "review",
        kind_source: REVIEW_ADVICE_SOURCE,
        basis: builder.id,
      }),
      tag: "built",
      reviewerId: reviewer.id,
    };
  }

  /** The route a start of this review takes: another provider than the task's, and whether its brief carries pictures. */
  private route(subject: Subject) {
    const images = briefCarriesPictures(this.core.options.tasks, subject.task.id, subject.shape);
    return {
      ...reviewAvoids(this.core.options.router, {
        shape: subject.shape,
        parentId: subject.reviewerId,
      }),
      images,
    };
  }

  private menu(subject: Subject, prefer?: string) {
    return this.core.placement.reviewerMenu(
      subject.task.prompt,
      subject.shape,
      (level) => ({
        ...switchedShape(subject.shape, { level }),
        ...(prefer ? { review_model: prefer } : {}),
      }),
      subject.task.deviceId ?? null,
      { ...this.route(subject), taskId: subject.task.id },
    );
  }

  /**
   * The model a standing direction calls for here, asked as a start asks
   * it (`reviewPick`, which asks no model when no direction applies), and
   * kept a short while so reopening the menu asks again only later.
   */
  private async direction(subject: Subject): Promise<ReviewPick | undefined> {
    const key = `${subject.task.id}:${subject.started}:${subject.reviewerId ?? ""}`;
    const kept = this.directions.get(key);
    const now = this.core.now();
    if (kept && now - kept.at < DIRECTION_KEPT_MS) return kept.pick;
    const pick = await reviewPick(this.core.options, this.core.placement, {
      builder: subject.task,
      reviewId: subject.task.id,
      brief: subject.task.prompt,
      shape: subject.shape,
      route: this.route(subject),
      started: subject.started,
    });
    this.directions.set(key, { at: now, pick });
    return pick;
  }

  private async levels(subject: Subject): Promise<SwitchLevel[] | undefined> {
    const direction = await this.direction(subject);
    const read = await this.menu(subject, direction?.key);
    if (!read) return undefined;
    const own = this.core.options.router?.servedChoice(subject.task.id)?.model;
    const ownKey = own ? offeringKey(own) : undefined;
    const reviewed = subject.reviewerId
      ? this.core.options.router?.servedChoice(subject.reviewerId)?.model
      : undefined;
    const reviewedKey = reviewed ? offeringKey(reviewed) : undefined;
    return switchLevels({
      placed: read.models.map(({ ref, slots, missKind }) => ({ ref, slots, miss: missKind })),
      pickAt: read.autoAt,
      modelName: (ref) => this.name(ref),
      providerName: providerLabel,
      // A model that did both reads as the reviewer's, whose findings Advise weighs.
      tag: (ref) => {
        const key = offeringKey(ref);
        if (key === reviewedKey) return "reviewed";
        return key === ownKey ? subject.tag : undefined;
      },
      direction: (auto) => direction?.key === offeringKey(auto),
    });
  }

  private name(ref: { provider: string; id: string }): string {
    return this.core.options.router?.modelLabel(ref) ?? ref.id;
  }
}
