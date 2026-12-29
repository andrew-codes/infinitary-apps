import { z } from "zod";
import { decisionCardsSchema } from "./decisionCards";
import * as m from "./i18n/messages.generated.ts";
import { autonomyForRecord, deliveryForRecord, type RepoView, repoDeliverySchema } from "./repos";
import { rigorFor, rigorSchema } from "./rigor";

/** Live edits are separate from dispatch stamps and published delivery facts.
 * Absence inherits the original ask; null explicitly resets it to the project.
 * Every accepted edit advances revision, even a repeated ask-first request.
 */
/**
 * The captain's heard standing direction, and its numbered item when it lists
 * several, that the first mate cited to set a task to merge by itself as it
 * starts (INF-15301): its merge card is still held when that direction's risk
 * rule or the merge question says to ask (`startHold`). Kept at the revision
 * cited, so a revised or retired direction holds the merge for the captain.
 */
export const startDirectionSchema = z.object({
  id: z.string(),
  revision: z.number().int().nonnegative(),
  item: z.string().optional(),
});
export type StartDirection = z.infer<typeof startDirectionSchema>;

export const taskPolicyEditsSchema = z.object({
  delivery: repoDeliverySchema.nullable().optional(),
  autonomy: z.boolean().nullable().optional(),
  /** With `autonomy` true: the direction that set it at start; absent for the captain's own words. */
  autonomyDirection: startDirectionSchema.nullable().optional(),
  rigor: rigorSchema.nullable().optional(),
  /**
   * The task's own Decision cards (docs/fleet.md, "Decision cards"), on the
   * captain's words; null follows the repository again. It is no merge
   * policy: it moves no revision and holds on an answer task too.
   */
  decisionCards: decisionCardsSchema.nullable().optional(),
});
export type TaskPolicyEdits = z.infer<typeof taskPolicyEditsSchema>;
export const taskPolicyStateSchema = taskPolicyEditsSchema.extend({
  revision: z.number().int().nonnegative(),
});
export type TaskPolicyState = z.infer<typeof taskPolicyStateSchema>;
export type PolicyRepo = Pick<RepoView, "delivery"> &
  Partial<
    Pick<RepoView, "autonomy" | "rigor" | "kind" | "decisionCards" | "mergeNotes" | "workingBranch">
  >;
export type PolicyRecord = {
  kind?: string;
  status?: string;
  delivery?: { closedPolicies?: EffectiveTaskPolicies } | null;
  shape?: {
    kind?: string;
    kind_source?: string;
    deliverable?: string;
    delivery_ask?: RepoView["delivery"];
    autonomy_ask?: boolean;
    autonomy_direction?: StartDirection;
    rigor_ask?: NonNullable<RepoView["rigor"]>;
    policies?: TaskPolicyState;
    into?: string;
    /** Present on a task that works in place in its project's folder: it ships nothing. */
    in_place?: object;
  } | null;
};
const sourceSchema = z.enum(["task", "project"]);
export const effectiveTaskPoliciesSchema = z.object({
  delivery: z.object({ value: repoDeliverySchema, source: sourceSchema }),
  autonomy: z.object({
    value: z.boolean(),
    source: sourceSchema,
    direction: startDirectionSchema.optional(),
  }),
  rigor: z.object({ value: rigorSchema, source: sourceSchema, requested: rigorSchema }),
  revision: z.number().int().nonnegative(),
});
export type EffectiveTaskPolicies = z.infer<typeof effectiveTaskPoliciesSchema>;

/**
 * Whether the decision model's merge question decides a task's merges: the
 * merge use is on and the task's autonomy comes from its project's setting.
 * One reading for the merge card, the question's facts and a changed repair's end.
 */
export function mergeQuestionDecides(
  policies: Pick<EffectiveTaskPolicies, "autonomy"> | null | undefined,
  mergeUseOn: boolean,
): boolean {
  return mergeUseOn && policies?.autonomy.source === "project";
}

/**
 * Whether a task merges by itself from a standing direction the first mate
 * cited at its start, rather than the captain's own words or the project's
 * setting: the merge question then reads its merge card only to hold it
 * (`startHold`), never to grant it.
 */
export function startSetDirection(
  policies: Pick<EffectiveTaskPolicies, "autonomy"> | null | undefined,
  mergeUseOn: boolean,
): StartDirection | undefined {
  return mergeUseOn && policies?.autonomy.value && policies.autonomy.source === "task"
    ? policies.autonomy.direction
    : undefined;
}

/**
 * The direction behind a task's own autonomy ask, read from the record alone:
 * the latest edit's when an edit set autonomy, else the one the task was
 * started with. Nothing when the ask is off or was the captain's own words.
 */
export function autonomyDirectionOf(record: PolicyRecord): StartDirection | undefined {
  const shape = record.shape;
  const edits = shape?.policies;
  if (edits?.autonomy !== undefined)
    return edits.autonomy === true ? (edits.autonomyDirection ?? undefined) : undefined;
  return shape?.autonomy_ask === true ? shape.autonomy_direction : undefined;
}

/** The one reading for tools, views, briefs and guards. Dispatch stamps are history. */
export function effectiveTaskPolicies(
  record: PolicyRecord,
  repo?: PolicyRepo,
): EffectiveTaskPolicies | null {
  const shape = record.shape;
  if (
    (record.status === "done" || record.status === "dropped") &&
    record.delivery?.closedPolicies !== undefined
  )
    return record.delivery.closedPolicies;
  if (
    (record.kind !== undefined && record.kind !== "work") ||
    shape?.kind === "review" ||
    shape?.deliverable === "answer" ||
    shape?.deliverable === "operation" ||
    shape?.in_place !== undefined ||
    repo?.kind === "personal"
  )
    return null;
  const edits = shape?.policies;
  const ask = <T>(edit: T | null | undefined, original: T | undefined): T | undefined =>
    edit === undefined ? original : (edit ?? undefined);
  const deliveryAsk = ask(edits?.delivery, shape?.delivery_ask);
  const autonomyAsk = ask(edits?.autonomy, shape?.autonomy_ask);
  const rigorAsk = ask(
    edits?.rigor,
    shape?.rigor_ask ?? (shape?.kind_source === "legacy-judgment" ? "quick" : undefined),
  );
  const delivery = deliveryForRecord(record, repo?.delivery, repo);
  const rigor =
    rigorFor({ gated: true, ask: rigorAsk, repoRigor: repo?.rigor ?? undefined }).rigor ??
    "standard";
  return {
    // A task's own branch makes a batched project's change its own pull request.
    delivery: {
      value: delivery,
      source:
        deliveryAsk === undefined && (repo === undefined || delivery === repo.delivery)
          ? "project"
          : "task",
    },
    autonomy: (() => {
      const value = autonomyForRecord(record, repo?.autonomy);
      const direction = autonomyAsk === true ? autonomyDirectionOf(record) : undefined;
      return {
        value,
        source: autonomyAsk === undefined ? ("project" as const) : ("task" as const),
        ...(direction ? { direction } : {}),
      };
    })(),
    rigor: {
      value: rigor,
      source: rigorAsk === undefined ? "project" : "task",
      requested: rigorAsk ?? repo?.rigor ?? "standard",
    },
    revision: edits?.revision ?? 0,
  };
}

/**
 * Where a task runs, as its record's Details reads it (docs/helper.md, "A
 * task's own Runs on"): the place's label ("Mac mini", "Running as
 * Builder", "This Mac") and where the setting came from - the task's own,
 * its parent's, or its project's.
 */
export const taskRunsOnSchema = z.object({
  label: z.string(),
  source: z.enum(["task", "parent", "project"]),
  reason: z.string().optional(),
  candidates: z.array(z.string()).max(65).optional(),
});
export type TaskRunsOn = z.infer<typeof taskRunsOnSchema>;

export const POLICY_SOURCE_WORDS = { task: "This task", project: "Project setting" } as const;
export const RUNS_ON_SOURCE_WORDS = { ...POLICY_SOURCE_WORDS, parent: "Parent task" } as const;
export const POLICY_DELIVERY_WORDS = {
  "direct-pr": "Pull request",
  "queue-pr": "Batched pull request",
  "local-only": "Local merge",
} as const;
export const POLICY_MERGING_WORDS = { on: "Merges on its own", off: "Asks first" } as const;
export const POLICY_HELPER = "Ask your first mate to change these for this task.";

/**
 * The policies' words as a person reads them on a task's record, in the process's language. The tables above keep
 * the English a model reads in a tool's answer (docs/i18n.md, "What stays English").
 */
export const POLICY_LABELS = {
  delivery: {
    get "direct-pr"() {
      return m.cardRecordDeliveryDirectPr();
    },
    get "queue-pr"() {
      return m.cardRecordDeliveryQueuePr();
    },
    get "local-only"() {
      return m.cardRecordDeliveryLocalOnly();
    },
  },
  merging: {
    get on() {
      return m.mergesOnItsOwn();
    },
    get off() {
      return m.policyAsksFirst();
    },
  },
  source: {
    get task() {
      return m.policySourceTask();
    },
    get project() {
      return m.policySourceProject();
    },
    get parent() {
      return m.policySourceParent();
    },
  },
  get helper() {
    return m.policyHelper();
  },
  get careBound() {
    return m.policyCareBound();
  },
};

const CARE_RANK = { quick: 0, standard: 1, reviewed: 2 } as const;

/**
 * What the host did because of a policy edit, said in `update_task`'s answer
 * and only for the edit that happened. The tool description no longer
 * restates it on every turn (INF-416 piece H).
 */
export function policyEditConsequences(input: {
  edits: TaskPolicyEdits;
  now: Pick<EffectiveTaskPolicies, "autonomy" | "rigor">;
  before?: Pick<EffectiveTaskPolicies, "rigor"> | null;
  mergeSent: boolean;
}): string {
  const parts: string[] = [];
  if (input.edits.autonomy !== undefined && input.now.autonomy.value === false) {
    parts.push("Asks first cancels unsent merges.");
  }
  if (input.edits.delivery !== undefined) {
    parts.push("A destination change cancels the old approval.");
  }
  if (input.edits.autonomy !== undefined && input.now.autonomy.value === true) {
    parts.push(
      "Self-merging rechecks requirements. Unrelated decisions and a withdrawn approval stay held.",
    );
  }
  if (input.edits.rigor !== undefined && input.before) {
    const next = CARE_RANK[input.now.rigor.value];
    const previous = CARE_RANK[input.before.rigor.value];
    if (next > previous) {
      parts.push(
        "Higher rigor requires missing validation or review before the next push or merge.",
      );
    } else if (next < previous) {
      parts.push(
        "A lower rigor removes only policy-owned requirements and keeps counts and history.",
      );
    }
  }
  parts.push(
    "Published work, evidence and the pull request stay. Rules keep this task's overrides.",
  );
  parts.push(
    input.mergeSent
      ? "A merge already sent cannot be stopped; this policy applies to future actions, including a retry if it fails."
      : "Queued work stays queued; existing work and unrelated holds stay in place.",
  );
  return parts.join(" ");
}
