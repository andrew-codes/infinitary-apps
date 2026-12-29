import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";
import { englishOf, type Said, type SaidPart, said, saidPart, wordSaid } from "./i18n/said.ts";
import { type PlanEvent, planEventSchema } from "./planEvent.ts";
import type { PlanChain } from "./planParts";
import { type RequiredActionTerminal, requiredActionTerminalSchema } from "./terminalStep.ts";

const whyOnlyYou = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n\u2028\u2029]+$/);

/**
 * A plan card's step filed only when the captain's answer to `question` holds one of `values`,
 * as a part's `when` (docs/required-actions.md, "A plan's steps"); start_plan reads it and the
 * step it files no longer carries it.
 */
export interface RequiredActionWhen {
  question: string;
  values: string[];
}
export const requiredActionWhenSchema: z.ZodType<RequiredActionWhen> = z.object({
  question: z.string().min(1).max(64),
  values: z.array(z.string().min(1).max(200)).min(1).max(20),
});

export type RequiredActionCompletion =
  | { kind: "manual"; label: string }
  | { kind: "device-version"; deviceId: string; minVersion: string }
  /** Only a successful run the captain started can complete this step automatically. */
  | { kind: "terminal" };
const requiredActionCompletionSchema: z.ZodType<RequiredActionCompletion> = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("manual"), label: z.string().min(1).max(64) }),
    z.object({
      kind: z.literal("device-version"),
      deviceId: z.string().min(1).max(64),
      minVersion: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    }),
    z.object({ kind: z.literal("terminal") }),
  ],
);

// Named types keep the IPC contract's inferred type under the compiler's serialization limit
// (TS7056 on `invokeContract`): every card schema there repeats a required action's shape.
export type RequiredActionShape = {
  id: z.ZodString;
  sharedId: z.ZodOptional<z.ZodString>;
  target: z.ZodString;
  title: z.ZodString;
  consequence: z.ZodString;
  whyOnlyYou: z.ZodOptional<z.ZodString>;
  instructions: z.ZodArray<z.ZodString>;
  criterion: z.ZodString;
  prerequisites: z.ZodArray<z.ZodString>;
  completion: z.ZodType<RequiredActionCompletion>;
  when: z.ZodOptional<z.ZodType<RequiredActionWhen>>;
  site: z.ZodOptional<z.ZodString>;
  waits_for: z.ZodOptional<z.ZodType<PlanEvent>>;
  terminal: z.ZodOptional<z.ZodType<RequiredActionTerminal>>;
  moment: z.ZodOptional<z.ZodLiteral<"tag">>;
  moment_tag: z.ZodOptional<z.ZodString>;
  at_merge: z.ZodOptional<z.ZodLiteral<true>>;
};

/** Display-only obligations, never executable instructions or permission to run them. */
export const requiredActionSchema: z.ZodObject<RequiredActionShape, z.core.$strip> = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  sharedId: z.string().min(1).max(64).optional(),
  target: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  consequence: z.string().min(1).max(500),
  whyOnlyYou: whyOnlyYou.optional(),
  instructions: z.array(z.string().min(1).max(2000)).min(1).max(20),
  criterion: z.string().min(1).max(1000),
  prerequisites: z.array(z.string().min(1).max(64)).max(50),
  completion: requiredActionCompletionSchema,
  when: requiredActionWhenSchema.optional(),
  /**
   * The host of the website the step is done on, such as play.google.com: its card then offers
   * to hand the step to a task's browser (docs/required-actions.md, "A step on a website").
   */
  site: z
    .string()
    .max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/)
    .optional(),
  /**
   * A plan card's step whose card waits for this outside event too, as a part's start can
   * (docs/required-actions.md, "A step's waits"); start_plan watches for it.
   */
  waits_for: (planEventSchema as z.ZodType<PlanEvent>).optional(),
  /**
   * The exact command the captain reviews before running locally or over SSH
   * (docs/required-actions.md, "A step that runs in your terminal").
   */
  terminal: requiredActionTerminalSchema.optional(),
  /**
   * A step whose card waits for a tag holding the work it waits on - the parts or tasks it
   * names, or on a merge card that merge - filed as a side-effect task's moment tag and
   * moment_tag (docs/required-actions.md, "A step's waits").
   */
  moment: z.literal("tag").optional(),
  moment_tag: z.string().trim().min(1).max(200).optional(),
  /**
   * A step whose card goes up once the work it waits on merges, said outright: a step that
   * waits on work names this, moment tag or waits_for. It is its own field, since a new member
   * of `moment` would break an older side's card (`src/shared/contract-changes/step-moment.md`).
   */
  at_merge: z.literal(true).optional(),
});
export const requiredActionsSchema = z.array(requiredActionSchema).max(20);
// Kept cards and offers predate the reason; only authors of new steps must supply it.
const newRequiredActionSchema = requiredActionSchema.extend({ whyOnlyYou });
// A change story's steps wait for its merge, which reads no answer, so its schema offers no
// `when`; each names when it can be done after that merge (docs/required-actions.md).
export const newRequiredActionsSchema = z
  .array(newRequiredActionSchema.omit({ when: true }))
  .max(20);
/**
 * What a card's author declares: every step lists its prerequisites, [] when none, as a
 * plan's part lists its needs, so a step that waits on nothing says so (docs/required-actions.md).
 */
export const declaredRequiredActionsSchema = z.array(newRequiredActionSchema).max(20);
const declarationPrerequisites = requiredActionSchema.shape.prerequisites.default([]);
export const copiedRequiredActionsSchema = z
  .array(requiredActionSchema.extend({ prerequisites: declarationPrerequisites }))
  .max(20);
export type RequiredAction = z.infer<typeof requiredActionSchema>;

/** The words a correction may replace; target, ids, completion and prerequisites stay. */
export const REQUIRED_ACTION_TEXT_FIELDS = [
  "title",
  "consequence",
  "instructions",
  "criterion",
] as const;
export type RequiredActionTextField = (typeof REQUIRED_ACTION_TEXT_FIELDS)[number];
export const requiredActionTextSchema = requiredActionSchema
  .pick({ title: true, consequence: true, instructions: true, criterion: true })
  .partial();
export type RequiredActionText = z.infer<typeof requiredActionTextSchema>;

/**
 * One correction of a required action's words (docs/required-actions.md,
 * "Correcting the words"): who made it, when, why, the generation it
 * produced and the words it replaced. The original filing - its source
 * task, offer and version - stays on the requirement beside it.
 */
export const requiredActionCorrectionSchema = z.object({
  operationId: z.string().min(1).max(128),
  actor: z.enum(["crewmate", "firstmate"]),
  /** The contributing crewmate's task; absent for the first mate. */
  taskId: z.string().optional(),
  /** The host's words for who made it, as every view shows them. */
  label: z.string().min(1).max(160),
  at: z.number(),
  reason: z.string().min(1).max(500),
  generation: z.number().int().positive(),
  previous: requiredActionTextSchema,
});
export type RequiredActionCorrection = z.infer<typeof requiredActionCorrectionSchema>;

/**
 * A correction as a writer asks for it: the action (its task or card), the
 * requirement by its source task and action id, the generation read, the
 * new words, why, an operation identity, and the declaration that it is
 * still the same intended action.
 */
export const requiredActionRevisionInputSchema = z.object({
  action: z.string().min(1).max(128),
  source: z.string().min(1).max(64),
  actionId: z.string().min(1).max(64),
  expectedGeneration: z.number().int().positive(),
  patch: requiredActionTextSchema,
  reason: z.string().min(1).max(500),
  operationId: z.string().min(1).max(128),
  sameAction: z.boolean(),
});
export type RequiredActionRevisionInput = z.infer<typeof requiredActionRevisionInputSchema>;

/** An absent route is a local run, including receipts saved before SSH reviews. */
const stepReceipt = z.object({
  runId: z.string(),
  computer: z.string(),
  ssh: z.literal(true).optional(),
});
export type StepReceipt = z.infer<typeof stepReceipt>;

export const captainActionSchema = z.object({
  requirements: z.array(
    z.object({
      source: z.string(),
      offer: z.string(),
      head: z.string().optional(),
      action: requiredActionSchema,
      /** Corrections of this requirement's words, oldest first. */
      corrections: z.array(requiredActionCorrectionSchema).optional(),
    }),
  ),
  generation: z.number().int().positive(),
  state: z.enum(["blocked", "ready", "deferred", "confirmed", "checked", "cancelled"]),
  cardId: z.string(),
  presentedGeneration: z.number().int().nonnegative(),
  activatedAt: z.number(),
  completedAt: z.number().optional(),
  cancelledReason: z.string().optional(),
  /**
   * The key of the task that carries on a cancelled step's work: a drop that named it with
   * `replaced_by` (docs/required-actions.md). The step stays cancelled, never confirmed.
   */
  carriedBy: z.string().optional(),
  /**
   * The tag found holding the work a step waited for, kept when its card went up, with the
   * expression and merges it answered for (`TaskGraph.tagInputs`; docs/required-actions.md,
   * "A step's waits").
   */
  tag: z.object({ name: z.string(), inputs: z.string() }).optional(),
  /** A terminal step the captain ran: which run exited 0, and on which computer. */
  ran: stepReceipt.optional(),
  /**
   * A local or SSH run whose result the home still waits for. One left at a
   * start can no longer arrive, so that start offers the step again.
   */
  opened: stepReceipt.optional(),
});
export type CaptainAction = z.infer<typeof captainActionSchema>;
export type RequiredActionOffer = {
  cardId: string;
  offerId: string;
  head?: string;
  actions: RequiredAction[];
  /** A plan card's parts and the steps' needs on them (docs/task-graph.md, "An approved plan's chain"). */
  chain?: PlanChain;
};

export function captainActionResult(action: CaptainAction): string {
  if (action.state === "confirmed" || action.state === "checked")
    return englishOf(captainActionDoneSaid(action.state, action.ran));
  return action.state === "cancelled"
    ? action.carriedBy
      ? m.feedCarriedOnBy({ key: action.carriedBy })
      : // i18n-exempt: the task record's result line, as the other states' are
        "Cancelled"
    : "Waiting on you";
}

/**
 * The close line of a step the captain or the first mate finished, as a
 * fact (docs/i18n.md, "Saved facts"): its English is `captainActionResult`'s,
 * and the record words it in the reader's language.
 */
export function captainActionDoneSaid(
  done: "confirmed" | "checked",
  ran: Pick<StepReceipt, "ssh"> | undefined,
): Said {
  if (done === "checked") return said("recordClosedTaskCheckedByFirstmate");
  if (!ran) return said("recordClosedTaskConfirmedByYou");
  return ran.ssh ? said("cardRequiredActionSshResult") : said("recordClosedTaskRanInTerminal");
}

/**
 * What brings an open step's card back (docs/required-actions.md, "A step's
 * way back"): an outside event, work it waits on by key, a tag matching an
 * optional expression, or none, when nothing is set to.
 */
export const stepWayBackSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event"), event: z.string() }),
  z.object({ kind: z.literal("work"), work: z.array(z.string()) }),
  z.object({ kind: z.literal("tag"), tag: z.string().optional() }),
  z.object({ kind: z.literal("none") }),
]);
export type StepWayBack = z.infer<typeof stepWayBackSchema>;

/** What brings a step's card up, in the reader's language; undefined when nothing is set to. */
export function stepWayBackWords(wayBack: StepWayBack): string | undefined {
  const back = stepWayBackSaid(wayBack);
  return back && wordSaid(back);
}

/** `stepWayBackWords` as a fact, worded where it is shown; undefined when nothing is set to. */
export function stepWayBackSaid(wayBack: StepWayBack): SaidPart | undefined {
  switch (wayBack.kind) {
    case "event":
      return saidPart("taskStatusStepBackOnEvent", { event: wayBack.event });
    case "work":
      return saidPart("taskStatusStepBackOnWork", { tasks: wayBack.work.join(", ") });
    case "tag":
      return wayBack.tag
        ? saidPart("taskStatusStepBackOnTag", { tag: wayBack.tag })
        : saidPart("taskStatusStepBackOnAnyTag");
    case "none":
      return undefined;
  }
}

export const requiredActionStatusSchema = z.object({
  cardId: z.string(),
  state: z.enum(["blocked", "ready", "deferred", "confirmed", "checked", "cancelled"]),
  result: z.string(),
  /** Absent from an older home and on a closed step. */
  wayBack: stepWayBackSchema.optional(),
});
export type RequiredActionStatus = z.infer<typeof requiredActionStatusSchema>;

/**
 * Whether an open step asks the captain now: its card is up (ready), or they
 * put it off (deferred). A step still held on its waits (blocked) asks
 * nothing until its card comes up by itself, so Tasks lists it under Queued,
 * never Waiting on you (docs/required-actions.md, "A step's waits"). Every
 * reader of "waiting on you" asks this, the phones' generated group table
 * included, which reads blocked as its one held state.
 */
export function stepAsksCaptain(step: Pick<RequiredActionStatus, "state">): boolean {
  return step.state !== "blocked";
}
