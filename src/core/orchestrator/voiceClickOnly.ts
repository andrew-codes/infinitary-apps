import type { CardAction, CardActionSource } from "@shared/cards";
import { secretUseAnswerOf } from "@shared/secrets";
import { CHANGE_SETTING_OP } from "@shared/settingPress";
import { TERMINAL_STEP_OP } from "@shared/terminalStep";
import { BUILD_ROW_ALWAYS_FIELD, BUILD_ROW_ALWAYS_VALUE } from "@shared/writeAsk";

/**
 * Where a choice came from: the captain's own controls in a window, a phone
 * or their command (`chrome`), a card's body script (`frame`), or a call's
 * voice pressing the card in front for the captain (`voice`,
 * docs/live-voice.md, "Answering the card in front"). Only the call's own
 * press passes `voice`, after its read-back and the captain's spoken yes for
 * a button held for the click; no request from a window or phone can name
 * it (`cardActionSourceSchema`).
 */
export type ChoiceSource = CardActionSource | "voice";

/**
 * A button a call's voice never presses, even after its read-back and the
 * captain's spoken yes (docs/live-voice.md, "Buttons held for the click";
 * the captain's click_only answer on INF-15533's plan). Each kind either
 * keeps acting after the call or needs the captain's own hand:
 *
 * - Always allow and Yes, make it standing, which outlast the call: an
 *   integration's Always allow, a Secrets use card's Always allow, a give of a
 *   secret to a connection, a write's standing yes, and a press with a reader row's From now on box ticked in
 *   `answers`, which keeps its choice as the automation's standing answer.
 * - A merge past the branch rules (`skippingReviews` names the merge reviews
 *   that skip them).
 * - A setting's own card (`CHANGE_SETTING_OP`), such as what a computer may
 *   do, which outlasts the call.
 * - Run in Terminal, a step the captain runs in their own terminal.
 * - Keep and Bring into Secrets, whose values only the window's fields send.
 * - Every open effect but a browser hand-off's: Settings and the rest open in
 *   the window that pressed, and a voice's press has no window to open them
 *   in, an act only on the first mate's own computer (`fromHome`) included.
 *
 * Sharing a card as a link is no card button, so no press reaches it.
 */
export function clickOnlyForVoice(
  action: Pick<CardAction, "effect">,
  skippingReviews: readonly string[],
  answers?: readonly { name: string; values: readonly string[] }[],
): boolean {
  if (
    answers?.some(
      (answer) =>
        answer.name.startsWith(BUILD_ROW_ALWAYS_FIELD) &&
        answer.values[0] === BUILD_ROW_ALWAYS_VALUE,
    )
  )
    return true;
  const effect = action.effect;
  if (!effect) return false;
  if (effect.kind === "request_write")
    return effect.integration === "always" || effect.standing !== undefined;
  if (effect.kind === "merge")
    return effect.review !== undefined && skippingReviews.includes(effect.review);
  if (effect.kind === "host")
    return (
      effect.op === TERMINAL_STEP_OP ||
      effect.op === CHANGE_SETTING_OP ||
      effect.op === "secrets-keep" ||
      effect.op === "secrets-bring" ||
      (effect.op === "secrets-decision" &&
        ["allow-always", "allow-give"].includes(secretUseAnswerOf(effect.arg ?? "") ?? ""))
    );
  if (effect.kind === "open") return effect.target !== "browser";
  return false;
}
