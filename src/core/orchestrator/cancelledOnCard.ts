import { CARD_REPLY_MAX_CHARS } from "@shared/cards";
import { resolveFirstmateCardId } from "../pi/cardTool";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import type { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { TaskMoves } from "./taskMoves";

export type CancelledLineCards = Pick<CardService, "stored" | "replyAs" | "thread">;

/** The first mate's why on a card: written now, already the card's newest line, or neither. */
export type CancelledLine = "written" | "stands" | undefined;

/**
 * The first mate cancelled an effect the captain chose on a card: the app
 * writes the first mate's why in that card's thread as its own reply, open
 * or closed (a closed card's line is a dated clarification). The line is the
 * first mate's words, never the app's, so it reads in the language the first
 * mate writes in. A why that is already the card's newest line, the first
 * mate's same words, stands and is not written again: one turn cancelling
 * five moves asked on one card with one why wrote five identical lines in
 * under a second (INF-16619).
 */
export function writeCancelledLine(
  cards: CancelledLineCards,
  cardId: string,
  why: string,
): CancelledLine {
  const id = cardId.trim();
  if (!cards.stored(id)) return undefined;
  const text = why.trim();
  const newest = cards.thread(id).messages.at(-1);
  if (newest?.who === "firstmate" && newest.text === text) return "stands";
  return cards.replyAs({ actor: "firstmate" }, { cardId: id, text }).effect !== "refused"
    ? "written"
    : undefined;
}

/**
 * Why the first mate's why cannot be written as a thread line, checked
 * before the effect it explains is cancelled.
 */
export function cancelWhyRefusal(
  why: string | undefined,
  cards: string[],
  param = "why",
): string | undefined {
  const on = cards.join(", ");
  const text = why?.trim() ?? "";
  if (!text)
    // i18n-exempt: a tool answer served to the first mate
    return `the captain chose it on card ${on}; pass ${param}, which the app writes in that card's thread as your line.`;
  if (text.length > CARD_REPLY_MAX_CHARS)
    // i18n-exempt: a tool answer served to the first mate
    return `${param} is at most ${CARD_REPLY_MAX_CHARS} characters; say it shorter.`;
  return undefined;
}

/**
 * The cards whose captain clicks a merge approval holds: the standing one
 * and the approvals of the task's other pull requests queued behind it,
 * which end with it. An approval from the captain's words has no card.
 */
export function clickedMergeCards(approval: MergeAuthorization | undefined): string[] {
  if (approval?.status !== "standing") return [];
  return [approval, ...(approval.queued ?? [])]
    .filter((each) => each.issuer === "captain" && !each.fromWords && each.card?.id)
    .map((each) => each.card.id);
}

/** Writes the first mate's why on each card; answers the cards whose newest line it is. */
export function writeCancelledLines(
  cards: CancelledLineCards,
  cardIds: string[],
  why: string | undefined,
): string[] {
  if (!why?.trim()) return [];
  return [...new Set(cardIds)].filter((id) => writeCancelledLine(cards, id, why) !== undefined);
}

/**
 * The first mate's move_task: a move asked from the captain's choice on a
 * card keeps that card, so the first mate's cancel of it says why and the
 * app writes that in the card's thread (`writeCancelledLine`).
 */
export async function moveTaskAsked(
  supervisor: {
    cards: CancelledLineCards;
    moves: Pick<TaskMoves, "requestComputerMove" | "cancelComputerMove">;
  },
  tasks: Pick<TaskService, "get" | "resolve">,
  ask: { taskId: string; computer: string | null; keep?: string[]; leaveBehind?: boolean },
  asked?: { fromCard?: string; why?: string },
): Promise<{ ok: boolean; text: string }> {
  const record = tasks.get(ask.taskId) ?? tasks.resolve(ask.taskId);
  const move = record?.shape?.computer_move;
  const why = asked?.why?.trim();
  if (ask.computer === null) {
    const refused = move?.card ? cancelWhyRefusal(why, [move.card]) : undefined;
    // i18n-exempt: a tool answer served to the first mate
    if (refused) return { ok: false, text: `Not cancelled: ${refused}` };
    const done = await supervisor.moves.cancelComputerMove(ask.taskId, "firstmate");
    if (!done.ok || !move?.card || !why) return done;
    const line = writeCancelledLine(supervisor.cards, move.card, why);
    if (line === "written")
      // i18n-exempt: a tool answer served to the first mate
      return {
        ...done,
        text: `${done.text} The app wrote your why as your line under card ${move.card}.`,
      };
    if (line === "stands")
      // i18n-exempt: a tool answer served to the first mate
      return {
        ...done,
        text: `${done.text} Your why is already your newest line under card ${move.card}, so the app did not write it again.`,
      };
    return done;
  }
  const named = asked?.fromCard?.trim();
  // The id the first mate gave emit_card, or the card's full id.
  const fromCard = named
    ? [named, resolveFirstmateCardId(named)].find((id) => supervisor.cards.stored(id))
    : undefined;
  // i18n-exempt: a tool answer served to the first mate
  if (named && !fromCard) return { ok: false, text: `Not moved: there is no card ${named}.` };
  // The move keeps the card from its ask: its cancel is said there, and so is
  // a move that does not finish.
  return supervisor.moves.requestComputerMove(
    ask.taskId,
    ask.computer,
    "firstmate",
    ask.keep,
    ask.leaveBehind === true,
    fromCard,
  );
}
