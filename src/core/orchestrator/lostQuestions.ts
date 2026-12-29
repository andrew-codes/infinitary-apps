import { type Card, mergeEffectOf } from "@shared/cards";
import { said } from "@shared/i18n/said";
import type { KeptPutOff } from "@shared/putOff";
import { z } from "zod";
import { mergingClose } from "../storage/changeProjection";
import { TaskService } from "../tasks/taskService";
import { asksForAction } from "./integrationAsks";
import { servedCardLine, withReaderDataReminder } from "./readerData";
import { reviewedTaskOf } from "./reviewCard";

/**
 * A question a task's close takes down before anyone answered it
 * (docs/task-record.md, "A question a close takes down"). Its title and
 * choices are saved as agents read them, an unsafe data reader's between
 * their marks, so the record and every answer built from it serve the same
 * words.
 */
const lostQuestionSchema = z.object({
  cardId: z.string(),
  title: z.string(),
  choices: z.array(z.string()),
});
export type LostQuestion = z.infer<typeof lostQuestionSchema>;

type Tasks = Pick<TaskService, "get">;

/** Where a question can wait: on the stack, or put off with its card kept off it (`PutOffs`). */
export type AskingCards = {
  listOpen(): Iterable<Card>;
  listPutOff?(): Iterable<{ card: Card; putOff: Pick<KeptPutOff, "task"> }>;
};

export type OpenQuestion = { card: Card; putOff: boolean };

/**
 * The questions that ask about a task and would go with it, oldest first: a
 * crewmate's or the first mate's card with choices, its reviewer's question
 * about it, and an approval card that still holds something to send, on it
 * or waiting behind it (`asksForAction`). A put-off card still waits for its
 * answer, and its task's close lets it go (`PutOffs.letGo`), so it counts as
 * an open one does. A note asks nothing, and a record of a step only the
 * captain can do keeps its own way back (docs/required-actions.md).
 */
export function openQuestionsOf(cards: AskingCards, taskId: string, tasks: Tasks): OpenQuestion[] {
  const record = tasks.get(taskId);
  if (!record || record.delivery?.captainAction) return [];
  const asks = (card: Card, on = card.taskId) =>
    (on === taskId || reviewedTaskOf(card, tasks) === taskId) &&
    card.actions.length > 0 &&
    (card.author !== "host" || asksForAction(record, card.id));
  return [
    ...[...cards.listOpen()].filter((card) => asks(card)).map((card) => ({ card, putOff: false })),
    ...[...(cards.listPutOff?.() ?? [])]
      .filter(({ card, putOff }) => asks(card, putOff.task))
      .map(({ card }) => ({ card, putOff: true })),
  ].sort((a, b) => a.card.createdAt - b.card.createdAt);
}

function questionOf(card: Card, tasks: Tasks): LostQuestion {
  return {
    cardId: card.id,
    title: servedCardLine(tasks, card, card.title),
    choices: card.actions.map((action) => servedCardLine(tasks, card, action.label)),
  };
}

/** The questions a close still to come would take down, as its answer names them. */
export function questionsAtRisk(cards: AskingCards, taskId: string, tasks: Tasks): LostQuestion[] {
  return openQuestionsOf(cards, taskId, tasks).map(({ card }) => questionOf(card, tasks));
}

/**
 * Keeps one Activity line for each question the close just took down. It
 * runs inside the close's own write, with the cards read before it: the
 * close strips the asks an approval card listed, which say whether it held
 * an action. A merge answers its merge card, and a reviewer's own question
 * still on the stack outlives a done close (`CardService.retireTaskCards`),
 * so neither is lost; one put off is let go by any close.
 */
export function keepLostQuestions(
  tasks: TaskService,
  taskId: string,
  open: readonly OpenQuestion[],
): void {
  const closed = tasks.get(taskId);
  if (!closed || !TaskService.isClosed(closed)) return;
  for (const { card, putOff } of open) {
    if (mergingClose(closed.closedReason) && card.actions.some((action) => mergeEffectOf(action)))
      continue;
    if (
      closed.status === "done" &&
      !putOff &&
      card.taskId === taskId &&
      reviewedTaskOf(card, tasks)
    )
      continue;
    const lostQuestion = questionOf(card, tasks);
    tasks.note(taskId, said("recordNoteQuestionLost", { title: lostQuestion.title }), {
      news: true,
      data: { lostQuestion },
    });
  }
}

/**
 * The questions the task's last close took down. A task started again and
 * closed again names only what its newest close took.
 */
export function questionsLostBy(
  tasks: Pick<TaskService, "get" | "eventsOfKinds">,
  taskId: string,
): LostQuestion[] {
  const closedAt = tasks.get(taskId)?.closedAt;
  if (closedAt == null) return [];
  return tasks.eventsOfKinds(taskId, ["note"]).flatMap((event) => {
    if (event.at < closedAt) return [];
    const kept = lostQuestionSchema.safeParse(event.data?.lostQuestion);
    return kept.success ? [kept.data] : [];
  });
}

/**
 * What a close's answer adds about the questions it takes down; empty when it
 * takes none. A close of several tasks reads a reviewer's question from both
 * its review and the work it reviews, so each card is told once.
 */
export function lostQuestionsText(lost: readonly LostQuestion[]): string {
  const questions = [...new Map(lost.map((question) => [question.cardId, question])).values()];
  if (questions.length === 0) return "";
  const one = questions.length === 1;
  const named = questions
    .map(
      ({ cardId, title, choices }) =>
        `"${title}" (card ${cardId}; choices: ${choices.map((choice) => `"${choice}"`).join(", ")})`,
    )
    .join("; ");
  return withReaderDataReminder(
    // i18n-exempt: served to the first mate after its close's answer, never shown to a person
    `This takes down ${one ? "a question" : `${questions.length} questions`} the captain had not answered: ${named}. If ${one ? "it still matters, ask it" : "any still matters, ask it"} again on a card.`,
  );
}
