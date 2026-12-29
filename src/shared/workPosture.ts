import { z } from "zod";
import { CUT_OFF_CLASSES } from "./authFailure";
import * as m from "./i18n/messages.generated.ts";

/**
 * The typed cut-off behind a paused-for-access posture, when one stands on
 * the task's account (the cut-off contract, docs/quota.md "Typed
 * cut-offs"): its class, the provider as the captain names it, and the
 * reset a spent allowance carries. A card thread's waiting line names the
 * way back from it (docs/card-threads.md, "The waiting line").
 */
export const accountHoldSchema = z.object({
  class: z.enum(CUT_OFF_CLASSES),
  provider: z.string(),
  resetsAt: z.number().optional(),
  /** The model held for usage credits while the plan has room (`docs/quota.md`, "A hold on one model"). */
  model: z.string().min(1).optional(),
  /**
   * Where the account is, for a task on a computer that runs work, which
   * runs on that computer's own sign-in ("on Mac mini", "as Builder");
   * absent for this Mac's own.
   */
  where: z.string().optional(),
});
export type AccountHold = z.infer<typeof accountHoldSchema>;

/** Presentation only: never a session state or a recovery witness. */
export const workPostureSchema = z.object({
  state: z.enum(["active", "idle", "paused", "unknown"]),
  reason: z.enum([
    "turn",
    "job",
    "checks",
    "guidance",
    "settlement",
    "timed-wait",
    "captain",
    "inactive",
    "access",
    "dependency",
    "unobserved",
  ]),
  /** Present on `access` while a typed cut-off stands on the task's account. */
  hold: accountHoldSchema.optional(),
  /**
   * A crewmate failing at its provider (docs/inbox.md): `retrying` on the
   * guidance posture while the app retries on its own, `stuck` once the same
   * refusal stopped the retry. Older views ignore it and keep the reason's words.
   */
  atProvider: z.enum(["retrying", "stuck"]).optional(),
  /**
   * Beside the inactive posture: its lane is held because the app, or the
   * computer that runs work it ran on, stopped unexpectedly twice in a row
   * during its turn (docs/inbox.md, "A turn the app stops under twice").
   * Older views ignore it and read no continuing work.
   */
  crashHeld: z.literal(true).optional(),
  /**
   * A plan's critique runs while its card waits off the stack for it
   * (docs/delivery-rigor.md, "Critiquing a plan"), with the model it runs
   * on once known. Beside the job posture, so older views read background work.
   */
  critique: z.object({ model: z.string().min(1).optional() }).optional(),
  /**
   * Another model advises on its reviewer's findings while their card waits
   * off the stack (docs/delivery-rigor.md, "Advising on review findings"),
   * on the same terms as `critique`.
   */
  advice: z.object({ model: z.string().min(1).optional() }).optional(),
  /** Pending batch status on the offered version; older views keep their checks look. */
  batch: z.enum(["waiting", "in-batch", "paused"]).optional(),
  /**
   * The watched contribution is open with its upstream maintainers: `active`
   * while a check still runs on its version, `idle` once only they can move it.
   */
  maintainers: z.boolean().optional(),
  /**
   * What a card of it the captain put off waits for, when nothing nearer
   * moves it (`PutOffUntil`'s kind): `date`, `event` or the captain's `word`.
   * A put-off until another task's close reads as that task's wait instead.
   */
  putOff: z.enum(["date", "event", "word"]).optional(),
  /**
   * Who outside the captain and crew holds its next move, in their own words:
   * an event put-off's integration, or the owner its crewmate declared outside.
   */
  outside: z.string().optional(),
  /**
   * A kept merge waits for a review the host requires (docs/forge.md, "A
   * review the host requires"): `required` an approval, `changes` a changes
   * request; `who` names the reviewers, absent when the host names no one.
   * `outside` names them too, or the host, for views that read only it.
   */
  review: z
    .object({ state: z.enum(["required", "changes"]), who: z.string().min(1).optional() })
    .optional(),
});
export type WorkPosture = z.infer<typeof workPostureSchema>;

/** What a crewmate failing at its provider reads, on desktop and phone alike. */
export function atProviderWords(state: NonNullable<WorkPosture["atProvider"]>): string {
  return state === "stuck" ? m.taskPostureProviderStuck() : m.taskPostureProviderRetrying();
}

export function workPostureLabel(posture: WorkPosture): string {
  if (posture.critique)
    return posture.critique.model
      ? m.taskPostureCritique({ model: posture.critique.model })
      : m.taskPostureCritiqueStarting();
  if (posture.advice)
    return posture.advice.model
      ? m.taskPostureAdvice({ model: posture.advice.model })
      : m.taskPostureAdviceStarting();
  if (posture.maintainers) return m.taskPostureMaintainers();
  if (posture.putOff === "event" && posture.outside)
    return m.taskPosturePutOffEvent({ source: posture.outside });
  if (posture.putOff === "date") return m.taskPosturePutOffDate();
  if (posture.putOff === "word") return m.taskPosturePutOffWord();
  if (posture.review) {
    const { state, who } = posture.review;
    if (state === "changes")
      return who ? m.taskPostureChangesRequested({ who }) : m.taskPostureChangesRequestedUnnamed();
    return who ? m.taskPostureReview({ who }) : m.taskPostureReviewUnnamed();
  }
  if (posture.outside) return m.taskPostureWaitingFor({ who: posture.outside });
  if (posture.reason === "checks" && posture.batch) return m.taskPostureBatchCheck();
  if (posture.atProvider) return atProviderWords(posture.atProvider);
  if (posture.crashHeld) return m.taskPostureCrashHeld();
  const reasons: Record<WorkPosture["reason"], () => string> = {
    // The status word itself, so the reading drops it as the same words.
    turn: m.taskStatusWordWorking,
    job: m.taskPostureJob,
    checks: m.taskPostureChecks,
    guidance: m.taskPostureGuidance,
    settlement: m.taskPostureSettlement,
    "timed-wait": m.taskPostureTimedWait,
    // A supervision hold need not have a ready card; taskStatusOf owns that choice.
    captain: m.taskPostureCaptain,
    inactive: m.taskPostureInactive,
    access: m.taskPostureAccess,
    dependency: m.taskStatusBlocked,
    unobserved: m.taskPostureUnobserved,
  };
  return reasons[posture.reason]();
}
