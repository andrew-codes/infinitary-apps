import { createHash } from "node:crypto";
import type { Card } from "@shared/cards";
import { type FactDotState, factDotSvg } from "@shared/factDot";
import * as m from "@shared/i18n/messages.generated";
import { type SaidPart, said, saidMark, saidPart } from "@shared/i18n/said";
import {
  isPlanCritique,
  PLAN_CRITIQUE_ACTION,
  type PlanCritiqueFinding,
  type PlanCritiqueVerdict,
  planCritiqueVerdictOf,
} from "@shared/planCritique";
import type { PlanPart } from "@shared/planParts";
import { CRITIQUE_LINE } from "@shared/quietRevision";
import type { EmittedAction } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import type { PlanCritique, PlanCritiqueRun } from "../storage/taskRecordTypes";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import type { PickTarget } from "./reviewModelMenu";
import {
  closeSecondRead,
  endAway,
  pressSecondRead,
  redrawSecondRead,
  type SecondRead,
  secondReadOffer,
  servedLabel,
  tellAuthor,
  unfinishedFact,
} from "./secondReads";
import { deliverableOf } from "./workShape";

type Tasks = Pick<TaskService, "get" | "delivery" | "graph">;

/** A critique's typed verdict, as the close line of the critique names it. */
const CRITIQUE_VERDICT_WORDS: Record<PlanCritiqueVerdict["verdict"], SaidPart> = {
  clear: saidPart("recordClosedReviewPlanClear"),
  findings: saidPart("recordClosedReviewPlanFindings"),
  blocked: saidPart("recordClosedReviewPlanBlocked"),
};

/**
 * The version of a plan card: a digest of what its planner wrote on it -
 * title, words, parts, steps and choices - never the host's own lines, so
 * a host refresh of the Critique line is the same version and a planner's
 * revision is a new one.
 */
export function planCardVersion(card: {
  title: string;
  body: string;
  planParts?: readonly PlanPart[];
  requiredActions?: readonly unknown[];
  actions?: readonly { id: string; label?: string; default?: boolean }[];
}): string {
  const choices = (card.actions ?? []).map(({ id, label, default: chosen }) => [
    id,
    label,
    chosen === true,
  ]);
  return createHash("sha256")
    .update(
      JSON.stringify([
        card.title,
        card.body,
        card.planParts ?? [],
        card.requiredActions ?? [],
        choices,
      ]),
    )
    .digest("hex")
    .slice(0, 16);
}

/**
 * Whether a card is a ready plan its captain may have critiqued: an open
 * answer task's decision that is a plan (its task's shape, or parts it
 * declares), asks nothing more, is no design-only preview, and has exactly
 * one default and no host effect, so its one choice is the approval.
 */
export function isReadyPlanCard(
  task: TaskRecord | undefined,
  card: {
    planParts?: readonly unknown[];
    asking?: boolean;
    designOnly?: boolean;
    actions?: readonly { default?: boolean; effect?: unknown; care?: unknown; until?: unknown }[];
  },
): boolean {
  if (task?.kind !== "work" || TaskService.isClosed(task)) return false;
  if (deliverableOf(task) !== "answer" || task.shape?.kind === "review") return false;
  if (task.shape?.kind !== "plan" && !card.planParts?.length) return false;
  if (card.asking || card.designOnly) return false;
  const actions = card.actions ?? [];
  return (
    actions.filter((action) => action.default).length === 1 &&
    !actions.some((action) => action.effect || action.care || action.until)
  );
}

/**
 * The Critique action a ready plan card offers, by the plan's critique as
 * it stands: none while a critique runs or once one is done at this very
 * version; Critique again once a finished critique read an earlier one.
 */
export function critiqueActionFor(
  run: PlanCritiqueRun | undefined,
  version: string,
): { id: string; label: string; critique: true } | undefined {
  const offer = secondReadOffer(run, version);
  if (!offer) return undefined;
  return {
    id: PLAN_CRITIQUE_ACTION,
    label: offer === "again" ? m.cardPlanCritiqueAgain() : m.cardPlanCritique(),
    critique: true,
  };
}

/** The actions with the plan's Critique where it belongs: after every other, so it sits left of the default and takes ⌘2. */
export function withCritiqueAction<A extends { critique?: true }>(
  actions: readonly A[],
  critique: A | undefined,
): A[] {
  const others = actions.filter((action) => !action.critique);
  return critique ? [...others, critique] : others;
}

// i18n-exempt: the Critique line's markup attributes, never words
const LINE_ATTRIBUTES = 'class="inf-plan-critique" data-inf-plan-critique';

/** The line's state dot: running, done with nothing serious, done with something serious, read an earlier version, or not run. */
function critiqueDot(run: PlanCritiqueRun, version: string): FactDotState {
  if (run.state === "running") return "running";
  if (run.state === "not-run") return "warn";
  if (run.version !== version) return "idle";
  return (run.counts?.serious ?? 0) > 0 ? "warn" : "ok";
}

const CRITIQUE_UNFINISHED: Parameters<typeof unfinishedFact>[1] = {
  running: (facts) => said("cardPlanCritiqueRunning", facts),
  starting: said("cardPlanCritiqueStarting"),
  noModel: said("cardPlanCritiqueNoModel"),
  picked: (facts) => said("cardPlanCritiquePickedMiss", facts),
  stopped: said("cardPlanCritiqueStopped"),
  blocked: (facts) => said("cardPlanCritiqueBlocked", facts),
  failed: said("cardPlanCritiqueFailed"),
};

/**
 * The card's one Critique line, in the app's words, with its state dot;
 * empty while no critique was asked for.
 */
export function critiqueLine(run: PlanCritiqueRun | undefined, version: string): string {
  if (!run) return "";
  const model = run.model ?? "";
  const fact =
    unfinishedFact(run, CRITIQUE_UNFINISHED) ??
    (run.version === version
      ? said("cardPlanCritiqueDone", {
          model,
          serious: String(run.counts?.serious ?? 0),
          worthRaising: String(run.counts?.worthRaising ?? 0),
        })
      : said("cardPlanCritiqueEarlier", { model }));
  const state = critiqueDot(run, version);
  return `<p ${LINE_ATTRIBUTES} data-state="${state}">${factDotSvg(state)}${saidMark(fact)}</p>`;
}

/**
 * A plan card's body with its Critique line as given, at the body's end,
 * where it sits just above the card's reply field and buttons; a line drawn
 * elsewhere before moves there.
 */
export function withCritiqueLine(body: string, line: string): string {
  const rest = body.replace(CRITIQUE_LINE, "");
  return line ? `${rest.replace(/\s+$/, "")}${line}` : rest;
}

/** The planner's critique record. */
export function planCritiqueOf(record: TaskRecord | undefined): PlanCritique | undefined {
  return record?.delivery?.planCritique;
}

type PlanCardInput = Parameters<typeof planCardVersion>[0] & Parameters<typeof isReadyPlanCard>[1];

function readyVersion(tasks: Tasks, taskId: string, declared: PlanCardInput): string | undefined {
  return isReadyPlanCard(tasks.get(taskId), declared) ? planCardVersion(declared) : undefined;
}

/**
 * A crewmate's card as it goes up, with the plan's Critique button and line
 * when it is a ready plan; its version is what the planner declared, read
 * before the host added anything.
 */
export function withPlanCritique<C extends { body: string; actions: EmittedAction[] }>(
  tasks: Tasks,
  taskId: string,
  declared: PlanCardInput,
  card: C,
): C {
  const version = readyVersion(tasks, taskId, declared);
  // A planner's own choice named like the Critique keeps its place, and the card offers none.
  if (version === undefined || card.actions.some((action) => action.id === PLAN_CRITIQUE_ACTION))
    return card;
  const run = planCritiqueOf(tasks.get(taskId))?.run;
  return {
    ...card,
    actions: withCritiqueAction(card.actions, critiqueActionFor(run, version)),
    body: withCritiqueLine(card.body, critiqueLine(run, version)),
  };
}

/**
 * Keep the plan card up now and its version, which the Critique press and
 * line read; a revision that is no ready plan any more takes it back, so
 * nothing critiques a card that asks a question.
 */
export function keepPlanShown(
  tasks: Tasks,
  taskId: string,
  cardId: string,
  declared: PlanCardInput,
): void {
  const version = readyVersion(tasks, taskId, declared);
  const current = planCritiqueOf(tasks.get(taskId));
  if (version === undefined && current?.shown?.cardId !== cardId) return;
  tasks.delivery.recordChangeEvidence(taskId, {
    planCritique: { ...current, shown: version === undefined ? undefined : { cardId, version } },
  });
}

/** Write the planner's critique run. */
export function recordCritiqueRun(tasks: Tasks, plannerId: string, run: PlanCritiqueRun): void {
  const current = planCritiqueOf(tasks.get(plannerId));
  tasks.delivery.recordChangeEvidence(plannerId, { planCritique: { ...current, run } });
}

/** A planner's critique as `secondReads.ts` keeps it: one run for its plan, drawn on the plan card up now. */
export const PLAN_CRITIQUE: SecondRead<PlanCritiqueRun> = {
  run: (tasks, { ownerId }) => planCritiqueOf(tasks.get(ownerId))?.run,
  write: (tasks, { ownerId }, run) => recordCritiqueRun(tasks, ownerId, run),
  kept: (record) => {
    const cardId = planCritiqueOf(record)?.run?.cardId;
    return cardId ? [{ ownerId: record.id, cardId }] : [];
  },
  cardOf: (tasks, { ownerId }) => planCritiqueOf(tasks.get(ownerId))?.shown?.cardId,
  drawn: (tasks, ownerId, card, run) => {
    const version = planCritiqueOf(tasks.get(ownerId))?.shown?.version;
    if (version === undefined || card.taskId !== ownerId) return undefined;
    return {
      ...card,
      actions: withCritiqueAction(card.actions, critiqueActionFor(run, version)),
      body: withCritiqueLine(card.body, critiqueLine(run, version)),
    };
  },
  words: {
    started: (words) =>
      words ? said("cardPlanCritiqueStartedWords", { words }) : said("cardPlanCritiqueStarted"),
    didNotStart: saidPart("recordNoteReviewPlanCritiqueDidNotStart"),
    notRun: (why) => said("recordNoteReviewPlanCritiqueNotRun", { why }),
    closeFailed: (error) => said("recordNoteReviewPlanCritiqueCloseFailed", { error }),
  },
};

/** End the Critique press's send-away of this card (`endAway`). */
export function endCritiqueAway(tasks: Tasks, card: Pick<Card, "id" | "taskId">): void {
  if (!card.taskId || planCritiqueOf(tasks.get(card.taskId))?.run?.cardId !== card.id) return;
  endAway(tasks, PLAN_CRITIQUE, { ownerId: card.taskId, cardId: card.id });
}

/** Draw the plan card's Critique line and button again from the record (`redrawSecondRead`). */
export function refreshPlanCard(
  tasks: Tasks,
  cards: Pick<CardService, "get" | "put">,
  plannerId: string,
): void {
  const cardId = planCritiqueOf(tasks.get(plannerId))?.shown?.cardId;
  if (cardId) redrawSecondRead(tasks, cards, PLAN_CRITIQUE, { ownerId: plannerId, cardId });
}

/**
 * The captain's Critique press on a ready plan card and the critique it
 * starts (#426, docs/delivery-rigor.md "Critiquing a plan"): the press
 * closes, approves and files nothing; the critique is a review child of the
 * planner whose one typed verdict goes to the planner once, and the card's
 * Critique line follows it.
 */
export class PlanCritiques {
  constructor(private readonly core: CrewCore) {}

  private get tasks(): TaskService {
    return this.core.options.tasks;
  }

  /** The planner whose ready plan card this is, while the card shown is the one its record names. */
  private plannerOf(card: Card): TaskRecord | undefined {
    const planner = card.taskId ? this.tasks.get(card.taskId) : undefined;
    const shown = planCritiqueOf(planner)?.shown;
    return shown?.cardId === card.id ? planner : undefined;
  }

  /** The press (`pressSecondRead`) on the ready plan card its planner's record names. */
  press(
    card: Card,
    words: string | undefined,
    /** Where the model picked on the button's menu leads; absent for Auto, the app's choice as before. */
    picked?: Promise<PickTarget>,
  ): Record<string, never> {
    const planner = this.plannerOf(card);
    const critique = planCritiqueOf(planner);
    if (!planner || !critique?.shown || critique.run?.state === "running") return {};
    const trimmed = words?.trim() || undefined;
    const now = this.core.now();
    const run: PlanCritiqueRun = {
      ...critique.shown,
      state: "running",
      ...(trimmed ? { words: trimmed } : {}),
      awayAt: now,
      at: now,
    };
    const at = { ownerId: planner.id, cardId: card.id };
    pressSecondRead(this.core, PLAN_CRITIQUE, at, run, picked, (model) =>
      this.core.intake.commissionCritique(planner.id, {
        started: "critique",
        ...(trimmed ? { words: trimmed } : {}),
        ...model,
      }),
    );
    return {};
  }

  /**
   * A critique reported: its typed verdict is its only answer. The counts go
   * on the planner's record and line, the findings go to the planner once,
   * and the critique closes. A report with no verdict, like a blocked one,
   * closes it as not run, so the card offers Critique again.
   */
  async settle(task: TaskRuntime, result: unknown): Promise<void> {
    const critique = this.tasks.get(task.id);
    const verdict = planCritiqueVerdictOf(result);
    const plannerId = critique?.parentId;
    if (!critique || !isPlanCritique(critique.shape) || !plannerId) return;
    const planner = this.tasks.get(plannerId);
    const run = planCritiqueOf(planner)?.run;
    const ours = run?.reviewId === critique.id ? run : undefined;
    if (planner && !TaskService.isClosed(planner) && ours) {
      if (!verdict) {
        recordCritiqueRun(this.tasks, plannerId, {
          ...ours,
          state: "not-run",
          notRun: "failed",
          // i18n-exempt: an English record note
          why: "it reported no typed verdict",
          at: this.core.now(),
        });
      } else if (verdict.verdict === "blocked") {
        recordCritiqueRun(this.tasks, plannerId, {
          ...ours,
          state: "not-run",
          notRun: "blocked",
          // i18n-exempt: an English record note
          why: verdict.blocked_reason.trim() || "it gave no reason",
          at: this.core.now(),
        });
      } else {
        const counts = {
          serious: verdict.findings.filter((finding) => finding.seriousness === "serious").length,
          worthRaising: verdict.findings.filter((finding) => finding.seriousness !== "serious")
            .length,
        };
        const told = ours.toldAt === undefined;
        // A critique started with no model routed names the one its session ran on.
        const model = ours.model ? undefined : servedLabel(this.core.options.router, task);
        recordCritiqueRun(this.tasks, plannerId, {
          ...ours,
          ...(model ? { model } : {}),
          state: "done",
          counts,
          at: this.core.now(),
          toldAt: ours.toldAt ?? this.core.now(),
        });
        this.tasks.note(
          plannerId,
          said("recordNoteReviewPlanCritiqueFinished", {
            serious: String(counts.serious),
            worthRaising: String(counts.worthRaising),
          }),
          { news: true, data: { reviewTaskId: critique.id } },
        );
        if (told) this.tellPlanner(planner, ours, verdict.verdict, verdict.findings);
      }
      refreshPlanCard(this.tasks, this.core.cards, plannerId);
    }
    await closeSecondRead(
      this.core,
      PLAN_CRITIQUE,
      critique.id,
      said("recordClosedReviewPlanCritiqued", {
        verdict: verdict
          ? CRITIQUE_VERDICT_WORDS[verdict.verdict]
          : saidPart("recordClosedReviewPlanNoVerdict"),
      }),
    );
  }

  private tellPlanner(
    planner: TaskRecord,
    run: PlanCritiqueRun,
    verdict: "clear" | "findings",
    findings: readonly PlanCritiqueFinding[],
  ): void {
    const shown = planCritiqueOf(planner)?.shown;
    // The planner is usually idle while its plan card waits, so the steer wakes
    // it with a turn of its own; a running turn hears it now.
    const wake = {
      facts: {
        kind: "plan-critique-findings" as const,
        task: { id: planner.id, key: planner.key, title: planner.title },
        cardId: run.cardId,
        earlier: shown?.version !== run.version,
        verdict,
        findings: [...findings],
        ...(run.model ? { model: run.model } : {}),
        ...(run.words ? { words: run.words } : {}),
      },
      once: `plan-critique:${run.reviewId ?? run.at}`,
    };
    const at = { ownerId: planner.id, cardId: run.cardId };
    tellAuthor(this.core, PLAN_CRITIQUE, at, planner.id, wake);
  }
}
