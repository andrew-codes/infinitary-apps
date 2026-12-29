import { PLACE_QUESTION } from "@shared/cardParts";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { fencedSpans } from "@shared/outsideData";
import { isOutsideDataDeletedNote } from "@shared/savedOutsideData";
import type { IntegrationAsk } from "@shared/writeAsk";
import { decidedCardWidth } from "../pi/cardWidth";
import type { TaskService } from "../tasks/taskService";
import { escapeCardText } from "./cardText";

/**
 * A place's own question on its card (`IntegrationAsk.confirm`). Its words
 * come from outside, so they are kept in one row, the ask, between marks
 * that say when they were read, and go from there once due
 * (docs/task-retention.md, "Words from outside"). The card's saved body
 * holds a line of the app's own where they stand, and only a card on its way
 * to the captain's screens has them put in. So whatever else reads a card -
 * an agent's list of open cards, a notification, a card's earlier versions -
 * never copies them. Nor does a note the captain points at them with, which is
 * kept and sent as their own words (`withoutQuestionWords`).
 */

/** Where the question stands in its card's saved body. */
export function questionSlot(askId: string): string {
  return `<p ${PLACE_QUESTION}="${escapeCardText(askId)}">${escapeCardText(m.integrationsConfirmShown())}</p>`;
}

const SLOT = new RegExp(`<p ${PLACE_QUESTION}="([^"<>]+)">[^<]*</p>`);

type Drawn = Pick<Card, "author" | "id" | "taskId" | "body" | "changes" | "pictures" | "width">;

/** The kept asks a card's question is found in: its task's, or those of the row a card with no task has. */
export type QuestionTasks = Pick<TaskService, "get"> & {
  capture: Pick<TaskService["capture"], "taskForCard">;
};

/** A card as the captain's screens draw it, a place's question put where it stands. */
export function withPlaceQuestion<T extends Drawn>(card: T, tasks: QuestionTasks): T {
  const slot = card.author === "host" ? SLOT.exec(card.body) : null;
  if (!slot) return card;
  const [line, askId] = slot;
  const task = card.taskId ? tasks.get(card.taskId) : tasks.capture.taskForCard(card.id);
  const ask = task?.delivery?.writeAsks?.find((kept) => kept.id === askId);
  const question = ask?.kind === "integration" ? ask.confirm : undefined;
  const said =
    question && !isOutsideDataDeletedNote(question.message)
      ? questionWords(question)
      : `<p>${escapeCardText(m.integrationsConfirmGone())}</p>`;
  const words = `<div ${PLACE_QUESTION}="${askId}">${said}</div>`;
  const after = slot.index + line.length;
  const body = card.body.slice(0, slot.index) + words + card.body.slice(after);
  const moved = words.length - line.length;
  return {
    ...card,
    body,
    // The saved line is shorter than a long question, which asks for a wider card.
    width: decidedCardWidth({
      body,
      ...(card.pictures ? { pictures: card.pictures } : {}),
      ...(card.width === "wide" || card.width === "full" ? { width: card.width } : {}),
    }),
    ...(card.changes
      ? {
          changes: {
            ...card.changes,
            marks: card.changes.marks.map((mark) => (mark >= after ? mark + moved : mark)),
          },
        }
      : {}),
  };
}

function questionWords(question: NonNullable<IntegrationAsk["confirm"]>): string {
  return [
    `<p style="white-space:pre-wrap">${placeMarkdown(unmarked(question.message))}</p>`,
    question.question
      ? `<p><strong>${escapeCardText(unmarked(question.question))}</strong></p>`
      : "",
  ].join("");
}

/** The words as the place sent them, out of the marks they are kept between. */
function unmarked(kept: string): string {
  return fencedSpans(kept)[0]?.words ?? kept;
}

/**
 * Google writes its question in Markdown: its bold and code spans show as
 * such, and every other mark as the text it is. The words are escaped before
 * any tag is added, so nothing the place writes becomes markup.
 */
function placeMarkdown(message: string): string {
  return escapeCardText(message)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>");
}
