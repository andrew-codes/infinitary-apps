import { z } from "zod";
import type { MessageName } from "./i18n/messages.generated";
import { reasoningChoiceSchema, slotSchema } from "./modelSlots";
import { reasoningSchema } from "./reasoning";

/**
 * The spent allowance that held a task when a carry-on move was asked for it
 * (docs/task-record.md, "Carrying on at the same level"), kept with the move
 * so its lines name why it moved after the hold has ended: the provider as
 * the person names it, when it resets, epoch ms, when a reading says, and
 * for a hold on one model alone that model and, when its model group's own
 * limit is what is spent, the group (`AccountServeability.modelHeld`).
 */
export const spentHoldSchema = z.object({
  provider: z.string().min(1),
  resetsAt: z.number().optional(),
  model: z.string().min(1).optional(),
  limit: z.string().min(1).optional(),
});
export type SpentHold = z.infer<typeof spentHoldSchema>;

/**
 * A switch of a started task to another model, asked while its crewmate's
 * turn runs (docs/task-record.md, "Switching a started task to another
 * model"): saved on the record so it survives a quit, and run once at the
 * end of that turn, or when the task next opens after a restart, before an
 * interrupted turn goes on. A new ask replaces it; Keep ends it. Written
 * only by the host.
 *
 * `model` is a named model (`provider/id` or a bare id), `level` the
 * Difficulty level whose app pick it takes; with neither it is the app's
 * pick with the provider it runs on left out (the sign-in card's Move).
 * `to` and `running` are the models as they stood when it was asked, by
 * `provider/id`, for the words that show it; the switch itself routes again
 * when it runs. `to` is absent only for an ask that met a turn begun while
 * it was being planned. `from`, `offered` and `keepCrashHold` carry the ask's own
 * conditions, as `MoveAsk` names them.
 */
export const modelSwitchSchema = z.object({
  at: z.number(),
  by: z.enum(["captain", "firstmate"]),
  model: z.string().min(1).optional(),
  level: slotSchema.optional(),
  to: z.string().min(1).optional(),
  running: z.string().min(1).optional(),
  from: z.string().min(1).optional(),
  offered: z.string().min(1).optional(),
  keepCrashHold: z.literal(true).optional(),
  /** A carry-on move (`MoveAsk.carryOn`), which runs at its turn's end by the same rule. */
  carryOn: z.literal(true).optional(),
  /** A move off a refused model (`MoveAsk.offRefused`), which runs at its turn's end by the same rule. */
  offRefused: z.literal(true).optional(),
  /** With `carryOn`: the spent allowance it moves off, for its lines. */
  ranOut: spentHoldSchema.optional(),
});
export type ModelSwitch = z.infer<typeof modelSwitchSchema>;

/**
 * A waiting switch as the record shows it, by the models' Settings names:
 * `waiting` until the turn ends, `switching` while the switch itself runs.
 * `to` is absent while no model is named yet: a level or the sign-in card's
 * Move before its switch has picked one.
 */
export const modelSwitchViewSchema = z.object({
  to: z.string().optional(),
  /**
   * The Difficulty level it goes to, for the badge's arrow: the level asked
   * for, or the strongest a named model is placed at, as routing records a
   * named model's tier. Absent when neither is known.
   */
  level: slotSchema.optional(),
  running: z.string(),
  state: z.enum(["waiting", "switching"]),
});
export type ModelSwitchView = z.infer<typeof modelSwitchViewSchema>;

/**
 * A change of a started task's reasoning effort asked while its
 * conversation runs (docs/task-record.md, "Changing a started task's
 * effort"): the task's own effort (`override_reasoning`) already holds the
 * new ask, which every reopen reads, and this says that the open
 * conversation still runs at the effort it opened at. At the end of the
 * running turn the same conversation reopens on the same model at the new
 * effort, unless another reopen, such as a model switch or a quit, already
 * opened it there. Saved on the record so it survives a quit; a new ask
 * replaces it, keeping `before`; Keep ends it. Written only by the host.
 *
 * `running` is the effort the conversation ran at when it was asked, for the
 * words that show it. `before` is the task's own effort before the first ask
 * still waiting, which Keep puts back; absent when the task followed
 * Settings, Models.
 */
export const effortSwitchSchema = z.object({
  at: z.number(),
  by: z.enum(["captain", "firstmate"]),
  running: reasoningSchema.shape.level.optional(),
  before: reasoningChoiceSchema.optional(),
  /** `before` was Persistent (Max with its mark), with its time budget's start when one began. */
  beforePersistent: z.object({ since: z.number().int().nonnegative().optional() }).optional(),
  /** Asked while a reopen opened the conversation, after that open read the record. */
  opening: z.literal(true).optional(),
});
export type EffortSwitch = z.infer<typeof effortSwitchSchema>;

/**
 * A waiting effort change as the record shows it: the effort the reopen
 * opens at (`to`) and the one the conversation runs at until then, as the
 * backend served each, `waiting` until the turn ends and `switching` while
 * the reopen runs. `running` is absent when the record cannot say.
 */
export const effortSwitchViewSchema = z.object({
  to: reasoningSchema.shape.level,
  running: reasoningSchema.shape.level.optional(),
  state: z.enum(["waiting", "switching"]),
});
export type EffortSwitchView = z.infer<typeof effortSwitchViewSchema>;

/**
 * Why a model in the record's model menu cannot take the task now, by the
 * routing ladder's own per-model checks (`preferenceMissKind`): its
 * provider is not offered, no sign-in serves it where the task runs, the
 * person's settings (Use on, the crew's approval mode, the reader fence)
 * keep it off this task, it is in no level, its allowance is spent, it cannot read the pictures the brief
 * carries, or the brief does not fit its context window.
 */
export const switchMissSchema = z.enum([
  "provider",
  "unserved",
  "kept",
  "unplaced",
  "spent",
  "pictures",
  "context",
]);
export type SwitchMiss = z.infer<typeof switchMissSchema>;

/** Why a model cannot take the run, in the catalog's words: the record's model menu, a review button's menu and the Critique and Advice lines. */
export const SWITCH_MISS_MESSAGES = {
  provider: "recordModelMenuMissProvider",
  unserved: "recordModelMenuMissUnserved",
  kept: "recordModelMenuMissKept",
  unplaced: "recordModelMenuMissUnplaced",
  spent: "recordModelMenuMissSpent",
  pictures: "recordModelMenuMissPictures",
  context: "recordModelMenuMissContext",
} as const satisfies Record<SwitchMiss, MessageName>;

/**
 * One model in a level of a model menu, by its `provider/id` and Settings
 * names. On a review button's menu (`src/shared/reviewModels.ts`), `tag`
 * marks the planner's model on Critique, the builder's on Review carefully,
 * and both the builder's and the reviewer's on Advise; the record's menu
 * sets none.
 */
export const switchModelSchema = z.object({
  key: z.string().min(1),
  name: z.string(),
  provider: z.string(),
  miss: switchMissSchema.optional(),
  tag: z.enum(["planned", "built", "reviewed"]).optional(),
});
export type SwitchModel = z.infer<typeof switchModelSchema>;

/**
 * One Difficulty level of the record's model menu: the model the app would
 * pick there now (`auto`, absent when none can take the task), then each
 * model placed there in Settings.
 */
export const switchLevelSchema = z.object({
  level: slotSchema,
  auto: z
    .object({
      key: z.string().min(1),
      name: z.string(),
      /** A review button's menu only: a standing direction decided this pick. */
      direction: z.literal(true).optional(),
    })
    .optional(),
  models: z.array(switchModelSchema),
});
export type SwitchLevel = z.infer<typeof switchLevelSchema>;

/**
 * What the record's model menu lists for a started task
 * (`inf:task:switch-options`): the model it runs on (`running`, by
 * `provider/id`), the choice it keeps or a waiting switch asked for
 * (`chosen`: a named model by its listed key, a level, or both; neither is
 * the app's pick at the level it runs at), and the four levels, strongest
 * first. A task that cannot switch answers why.
 */
export const switchOptionsSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    running: z.string().optional(),
    chosen: z.object({ model: z.string().optional(), level: slotSchema.optional() }),
    levels: z.array(switchLevelSchema),
  }),
  z.object({ ok: z.literal(false), text: z.string().min(1) }),
]);
export type SwitchOptions = z.infer<typeof switchOptionsSchema>;
