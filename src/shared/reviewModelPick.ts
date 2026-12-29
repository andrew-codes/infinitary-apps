import { z } from "zod";
import type { Slot } from "./modelSlots";

/**
 * A review button's model pick as its press carries it (docs/delivery-rigor.md,
 * "Choosing the model that reviews"): a named model by its `provider/id` key,
 * or a Difficulty level whose Auto the app resolves when the run starts.
 * The levels are typed here, not imported, so plain Node loads this file
 * from `choiceCarried.ts` without the model catalog behind `slotSchema`.
 */
const LEVELS = ["premium", "high", "medium", "low"] as const satisfies readonly Slot[];

export const reviewModelPickSchema = z.union([
  z.strictObject({ model: z.string().min(1).max(256) }),
  z.strictObject({ level: z.enum(LEVELS) }),
]);
export type ReviewModelPick = z.infer<typeof reviewModelPickSchema>;

/**
 * A card's pick as its unsent draft keeps it for every window
 * (docs/card-authoring.md, "Unsent picks follow you"): the button it is
 * for, the pick its press sends, and what the button shows of it.
 */
export const storedReviewModelPickSchema = z.strictObject({
  actionId: z.string().min(1).max(256),
  pick: reviewModelPickSchema,
  /** The model's Settings name for a named pick; a level pick names its level by itself. */
  name: z.string().max(256).optional(),
  /** The level a named pick was chosen under, so the menu checks it there. */
  level: z.enum(LEVELS).optional(),
});
export type StoredReviewModelPick = z.infer<typeof storedReviewModelPickSchema>;
