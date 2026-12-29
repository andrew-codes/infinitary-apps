import type { CardAction } from "@shared/cards";
import { asksSecondRead } from "@shared/reviewAdvice";

/**
 * Which of a card's actions its own body may raise over the frame bridge.
 *
 * An action carrying an `effect` - `settle` (merge or discard), `open`, or
 * one of the host's own ops - is run by the HOST, and the host runs it only
 * from its own chrome: the footer button the captain clicks. A card body is
 * agent-authored and can be prompt-injected, and since WI-16 it can run its
 * own script at mount, so an effect action reachable from `inf.action` (or a
 * `data-inf-action` click the bridge turns into one) would let a card merge
 * its own PR before the captain had read it (the one live vector the old
 * sanitizer never touched; captain decision, 2026-09-15). Undeclared ids are
 * already refused per mount by `FrameController`; the host also checks the source.
 *
 * Plain replies to the card author remain available to the body.
 * A review-only send carries no merge effect but still changes the pull request.
 * Like a merge, it belongs to the footer alone.
 * A put-off choice (`until`, INF-3846 piece 3) is withheld too: on its click
 * the host keeps the card off the stack, which only the captain may ask.
 * So are Critique on a plan card and Advise on a Review finding card: each
 * starts another model's read, which only the captain's own press may.
 */
export function bridgeActionIds(actions: readonly CardAction[]): string[] {
  const effectIds = new Set(
    actions
      .filter(
        (action) => action.effect || action.until || asksSecondRead(action) || action.sendDraft,
      )
      .map((action) => action.id),
  );
  const declared = new Set<string>();
  const ids: string[] = [];
  for (const action of actions) {
    if (effectIds.has(action.id) || declared.has(action.id)) continue;
    declared.add(action.id);
    ids.push(action.id);
  }
  return ids;
}
