import { type Card, keepsTaskOpen, mergeEffectOf } from "@shared/cards";
import { softHoldWords } from "@shared/holds";
import type { WriteAsk } from "@shared/writeAsk";
import { inSeatCommands } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { taskHolds } from "../tasks/taskHolds";
import type { TaskService } from "../tasks/taskService";
import { acts, asksOnlyPages, listedOn, waitingOnCards } from "./integrationAsks";
import { asksAbout, reviewedTaskOf } from "./reviewCard";

/** The card that keeps a task open, as its crewmate and the first mate are told of it. */
export type CardStillAsking = { id: string; title: string };

/**
 * What an answer on a card did to its answer task: closed it, left it as it
 * was, or left it open for another card that still asks (outside #1940).
 */
export type AnswerClose = boolean | { stillAsks: CardStillAsking };

/** The card an answered task stays open for, when one does. */
export function stillAskingOf(close: AnswerClose): CardStillAsking | undefined {
  return typeof close === "object" ? close.stillAsks : undefined;
}

type Tasks = Pick<TaskService, "get" | "listedTasks">;

/**
 * Whether the app's approval card asks the captain to let something change or
 * be sent. An ask past the card's cap waits on a later card that is not up
 * yet, so every ask waiting on the task counts, not only those the card lists.
 */
function approvalActs(asks: readonly WriteAsk[] | undefined, cardId: string): boolean {
  return listedOn(asks, cardId).length > 0 && waitingOnCards(asks).some(acts);
}

/**
 * The one reader of which open card keeps its task open past a merge
 * (INF-2525) or an answer on another of its cards (outside #1940): a
 * crewmate's or the first mate's question (`keepsTaskOpen`), or the app's
 * approval card while a row waiting on the task would change or send something.
 */
export function cardKeepingOpen(
  cards: Iterable<Card>,
  taskId: string,
  tasks: Tasks,
  except?: string,
): Card | undefined {
  for (const card of cards) {
    if (card.id === except || !asksAbout(card, taskId, tasks)) continue;
    if (keepsTaskOpen(card)) return card;
    if (card.author !== "host" || card.taskId !== taskId) continue;
    if (approvalActs(tasks.get(taskId)?.delivery?.writeAsks, card.id)) return card;
  }
  return undefined;
}

/**
 * The card an answer task stays open for once `answered` is answered. A
 * reviewer's question is its builder's, so it never holds the review itself.
 */
export function cardHoldingAnswer(
  cards: Iterable<Card>,
  taskId: string,
  tasks: Tasks,
  answered: string,
): CardStillAsking | undefined {
  const own = [...cards].filter((card) => {
    const reviewed = reviewedTaskOf(card, tasks);
    return reviewed === undefined || reviewed === taskId;
  });
  const card = cardKeepingOpen(own, taskId, tasks, answered);
  return card && { id: card.id, title: card.title };
}

/**
 * The card on a task that still asks the captain, which holds the first
 * mate's own close (`DoneClose`, `dropHeldByCard`). An unsafe data reader's
 * card asking only to open pages holds none, since the close retires them.
 */
export function cardAskingCaptain(
  cards: readonly Card[],
  record: Pick<TaskRecord, "id" | "delivery">,
): Card | undefined {
  return cards.find(
    (card) =>
      card.taskId === record.id &&
      card.actions.length > 0 &&
      !asksOnlyPages(record.delivery?.writeAsks, card.id),
  );
}

/**
 * Why the first mate's own drop meets the `decisions` hold its close as done
 * meets (outside #1940), or undefined when it does not: `confirm`, after the
 * captain chose the drop, passes it, and so does their recorded override. A
 * merge card is left to the hold on unmerged work, and a step only the
 * captain can do is dropped or replaced by its own rules.
 */
export function dropHeldByCard(
  cards: readonly Card[],
  record: TaskRecord,
  confirm: boolean | undefined,
): string | undefined {
  if (confirm || record.delivery?.captainAction || taskHolds(record, "close").decisionsPassed)
    return undefined;
  const asking = cardAskingCaptain(
    cards.filter((card) => !card.actions.some((action) => mergeEffectOf(action))),
    record,
  );
  if (!asking) return undefined;
  // i18n-exempt: served to the first mate, never shown to a person
  return `Cannot drop task ${record.key || record.id} "${record.title}": its card "${asking.title}" (${asking.id}) still asks the captain, and a drop takes it away unanswered. Pass confirm true after the captain chose to drop it. ${inSeatCommands(softHoldWords("decisions", "firstmate"))}`;
}
