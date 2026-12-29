import { z } from "zod";
import type { CardAction } from "./cards";
import { switchLevelSchema } from "./modelSwitch";
import { asksSecondRead } from "./reviewAdvice";

export { type ReviewModelPick, reviewModelPickSchema } from "./reviewModelPick";

/**
 * The model menu on a card's review buttons (docs/delivery-rigor.md,
 * "Choosing the model that reviews"): Critique on a ready plan card,
 * Advise on a Review finding card and Review carefully on a merge card. A pick sets the model on the button and
 * starts nothing; the button's press carries it. Nothing picked is Auto,
 * the app's own choice as before.
 */

/** The contract change that adds the menu (`src/shared/contract-changes/review-model-menu.md`). */
export const REVIEW_MODEL_MENU = "review-model-menu";

/**
 * Whether a card action draws a model menu: the three host-only review
 * buttons, Critique (`critique`), Advise (`advise`) and Review carefully
 * (`care: "reviewed"`). No agent declares any, so no agent can add a menu.
 */
export function hasModelMenu(action: Pick<CardAction, "critique" | "advise" | "care">): boolean {
  return asksSecondRead(action) || action.care === "reviewed";
}

/** What a review button's menu lists (`inf:cards:review-models`): the record menu's levels (`switchLevelSchema`), strongest first; a card that offers none answers why, which the window words. */
export const reviewModelsSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), levels: z.array(switchLevelSchema) }),
  z.object({ ok: z.literal(false), reason: z.enum(["no-menu", "no-routing"]) }),
]);
export type ReviewModels = z.infer<typeof reviewModelsSchema>;
