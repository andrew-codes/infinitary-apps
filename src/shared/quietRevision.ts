import { cardFormKey } from "./cardQuestions";
import { type CardAction, isPlayableBody } from "./cards";
import { asksSecondRead } from "./reviewAdvice";

/**
 * A card's buttons as one string to compare two versions by: each one's id, words, default and effect. The
 * host's own Critique and Advise come and go with their lines, never the author's change, so they are left out.
 */
export function actionsKey(actions: readonly CardAction[]): string {
  return JSON.stringify(
    actions
      .filter((action) => !asksSecondRead(action))
      .map((action) => [action.id, action.label, action.default ?? false, action.effect]),
  );
}

/**
 * A plan card's Critique line as the host draws it (`critiqueLine` in
 * `src/core/orchestrator/planCritiques.ts`): its state dot and its words,
 * or the words alone, as a line saved before the dot reads.
 */
export const CRITIQUE_LINE =
  /<p class="inf-plan-critique" data-inf-plan-critique[^>]*>(?:<svg class="inf-fact-dot"[^>]*>(?:(?!<\/svg>)[\s\S])*<\/svg><span [^>]*>[^<]*<\/span>|[^<]*)<\/p>/;

/**
 * A Review finding card's Advice line and the advice shown unchanged above
 * it, as the host draws them (`adviceLine` and `adviceBlock` in
 * `src/core/orchestrator/reviewAdviceDraw.ts`). The block holds no section
 * of its own, so its first close tag ends it.
 */
export const ADVICE_LINE =
  /<p class="inf-review-advice" data-inf-review-advice[^>]*>(?:(?!<\/p>)[\s\S])*<\/p>/;
export const ADVICE_BLOCK =
  /<section class="inf-review-advice-block" data-inf-review-advice-block[^>]*>(?:(?!<\/section>)[\s\S])*<\/section>/;

/** A body without the host's Critique or Advice, which the app redraws as they run and the author never writes. */
function authoredBody(body: string): string {
  return body.replace(CRITIQUE_LINE, "").replace(ADVICE_BLOCK, "").replace(ADVICE_LINE, "");
}

/** The parts of a version what it asks is read from. */
export type AskedVersion = { title: string; body: string; actions: readonly CardAction[] };

/**
 * What a revision changed of what a decision asks (INF-11335): its title;
 * its question, the fields its body asks in (`cardFormKey`); its choices, the
 * buttons; and its subject - the body itself, when the body asks nothing of
 * its own (a plan the buttons agree to) or is a playable preview. Undefined
 * when either version is no plain decision: a note asks nothing, and a button
 * that merges or discards work acts on the version it shows, so every version
 * of such a card is news.
 */
export function askedChange(
  before: AskedVersion,
  after: AskedVersion,
): { title: boolean; question: boolean; choices: boolean; subject: boolean } | undefined {
  if (!plainDecision(before) || !plainDecision(after)) return undefined;
  const preview = isPlayableBody(before.body) || isPlayableBody(after.body);
  const asked = [cardFormKey(before.body), cardFormKey(after.body)] as const;
  return {
    title: before.title !== after.title,
    question: !preview && asked[0] !== asked[1],
    choices: actionsKey(before.actions) !== actionsKey(after.actions),
    subject:
      (preview || (!asked[0] && !asked[1])) &&
      authoredBody(before.body) !== authoredBody(after.body),
  };
}

/** Whether a revision left a decision's title, question, choices and subject as they were. */
export function asksTheSame(before: AskedVersion, after: AskedVersion): boolean {
  const change = askedChange(before, after);
  return (
    change !== undefined && !change.title && !change.question && !change.choices && !change.subject
  );
}

function plainDecision(version: AskedVersion): boolean {
  return (
    version.actions.length > 0 &&
    version.actions.every(
      (action) => action.effect?.kind !== "merge" && action.effect?.kind !== "settle",
    )
  );
}
