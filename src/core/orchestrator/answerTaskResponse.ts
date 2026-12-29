import { type CardResolved, withdrawsAsk } from "@shared/cardLeave";
import type { Card } from "@shared/cards";
import { asksSecondRead } from "@shared/reviewAdvice";
import type { TaskRecord } from "../storage/taskRecords";
import { cardEmitter } from "./cardEmit";

/** A terminal response to the task's own result, never an intermediate consent. */
export function taskResultResponse(
  card: Card,
  record: TaskRecord | undefined,
  resolved: CardResolved,
  by: "captain" | "firstmate" | "crewmate" | "host",
): boolean {
  if (!card.taskId || record?.status !== "active" || record.kind !== "work") return false;
  if (cardEmitter(card.id, card.taskId) !== "crewmate") return false;
  if (resolved.how === "signed-off" && record.shape?.deliverable !== "answer") return false;
  return endingAnswers(card, resolved, by);
}

/**
 * Whether how a crewmate's card ended answered its task's result, by the card
 * and its ending alone, so a closed task's saved cards read the same rule
 * (`CardService.answersForTask`).
 */
export function endingAnswers(
  card: Card,
  { how, action }: { how: string; action?: string },
  by: "captain" | "firstmate" | "crewmate" | "host" | undefined,
): boolean {
  // An author's withdrawal or a duplicate flag takes the ask back unanswered.
  if (withdrawsAsk(how)) return false;
  // A line its crewmate signed off is the captain's words, judged by it (INF-2845).
  const signedOff = how === "signed-off" && by === "crewmate";
  // A decision the captain's reply settled, as its crewmate marked it (#454):
  // their words answer it as their choice on it would.
  const settled = how === "settled" && by === "crewmate";
  // The app's choice under a Decision cards setting answers as the captain's
  // click would: the setting is the captain's grant (docs/fleet.md).
  if (by !== "captain" && by !== "host" && !signedOff && !settled) return false;
  if (card.continues || card.awaiting === "answer") return false;
  if (card.actions.some((entry) => entry.effect?.kind === "request_write")) return false;
  if (card.attachment?.kind === "browser" && card.attachment.handoff) return false;
  if (signedOff) return card.answering === true;
  if (settled) return true;
  if (how === "answer-done") return card.answering === true && card.actions.length === 0;
  if (how !== "chose") return false;
  // A put-off (INF-3846 piece 3) answers later, when the same card is back,
  // and Critique (#426) and Advise answer nothing: the card stays up for its choice.
  if (card.actions.some((entry) => entry.id === action && (entry.until || asksSecondRead(entry))))
    return false;
  // A declared choice retains its own meaning; bare close and put-away never receipt an answer.
  return card.actions.some((entry) => entry.id === action);
}

/** The same terminal choice that closes an answer task, for ask acceptance. */
export function answerTaskChoice(
  card: Card,
  record: TaskRecord | undefined,
  action: string | undefined,
): boolean {
  return (
    action !== undefined &&
    card.actions.some((entry) => entry.id === action) &&
    record?.shape?.deliverable === "answer" &&
    taskResultResponse(card, record, { how: "chose", action }, "captain")
  );
}
