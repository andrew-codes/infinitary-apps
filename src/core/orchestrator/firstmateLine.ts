import type { Card } from "@shared/cards";
import { seatTool } from "../axi/appToolWords";
import { unknownRelatedRefusal } from "../pi/cardLint";
import type { ReplyAlone } from "../pi/cardTool";
import type { TaskRecord } from "../storage/taskRecordTypes";
import type { TaskService } from "../tasks/taskService";

/**
 * What a first mate's line without a body names beside its words (INF-17128). A write with a body
 * on someone else's card hands over its related tasks (INF-17157) and, when it names no
 * expected_revision and so lands as a line, its task_id (INF-18081): `CardThreads.contribute` reads
 * the rest.
 */
export type LineNames = Pick<
  ReplyAlone,
  "taskId" | "relatedTaskIds" | "answering" | "answersMessage"
>;

/** The record a card is filed on: its own task, else the question or decision filed for it. */
function recordOf(tasks: TaskService, card: Card): TaskRecord | undefined {
  return card.taskId ? tasks.get(card.taskId) : tasks.capture.taskForCard(card.id);
}

/**
 * Why a first mate's line may not name what it names, or undefined when each part is already so, can
 * be carried out, or is an answer mark on someone else's card, which the receipt says did nothing.
 * Every reason is given at once, so one more call fixes them all.
 *
 * Naming one of these is not refused outright: a model often repeats the card's own task or mark,
 * and refusing that would hold up the captain's answer with nothing wrong.
 */
export function lineNamesRefusal(
  tasks: TaskService,
  card: Card,
  own: boolean,
  line: LineNames,
): string | undefined {
  const record = recordOf(tasks, card);
  const reasons: string[] = [];
  if (line.taskId !== undefined && (!record || tasks.resolve(line.taskId)?.id !== record.id)) {
    // i18n-exempt: a refusal served only to the first mate's model
    reasons.push(
      `task_id "${line.taskId}" is not the task this card is on, and a line never moves its card: drop it, and name a task the line mentions in related.`,
    );
  }
  const related = line.relatedTaskIds ?? [];
  const unknown = related.find((ref) => !tasks.resolve(ref));
  if (unknown !== undefined) reasons.push(unknownRelatedRefusal(unknown));
  else if (related.length > 0 && !record) {
    // i18n-exempt: a refusal served only to the first mate's model
    reasons.push(
      "this card has no task record to link related to: drop related, and name those tasks in the reply's words.",
    );
  }
  // Only on its own card: on someone else's the line is written, and its receipt says the mark did
  // nothing and names the typed messages still open (`answeringOnCommentWords`, INF-16917).
  if (line.answering && line.answersMessage === undefined && own && card.answering !== true) {
    // i18n-exempt: a refusal served only to the first mate's model
    reasons.push(
      "answering marks a card as the captain's answer, and a line leaves this card without your mark: name answers_message when the line answers their message in this thread, or send a card of your own with title, body and answering true when it answers one they typed elsewhere.",
    );
  }
  if (reasons.length === 0) return undefined;
  // i18n-exempt: a refusal served only to the first mate's model
  return `Card refused: ${reasons.join(" Also, ")} Nothing was written.`;
}

/**
 * The related links a card or a line on it declares (INF-2714, the captain's "each record
 * shows a related link to my answer"): from the card's record to each task
 * it names, which the line under a card's title and a question's work never
 * read. A repeat is a no-op; a ref that no longer resolves, or the record
 * itself, is skipped.
 */
export function linkRelated(
  tasks: TaskService,
  recordId: string,
  refs: readonly string[],
): { linked: string[]; failed: string[] } {
  const linked = new Set<string>();
  const failed = new Set<string>();
  for (const ref of refs) {
    const related = tasks.resolve(ref);
    if (!related || related.id === recordId) continue;
    try {
      tasks.graph.link(recordId, related.id, "related", "firstmate");
      linked.add(related.key || related.id);
    } catch (caught) {
      console.warn(`[firstmate] could not link ${ref} as related:`, caught);
      failed.add(related.key || related.id);
    }
  }
  return { linked: [...linked], failed: [...failed] };
}

/**
 * Links the tasks a written line, or a write on someone else's card, names to that card's record
 * and says so. The tasks the card itself names (`cardRelated`, its head's projects) stay its
 * author's newest version's, since neither write speaks for its author.
 */
export function linkLineRelated(tasks: TaskService, card: Card, line: LineNames): string {
  const record = recordOf(tasks, card);
  if (!record) return "";
  const { linked, failed } = linkRelated(tasks, record.id, line.relatedTaskIds ?? []);
  // i18n-exempt: a receipt served only to the first mate's model
  return [
    linked.length ? `Linked to this card's record as related: ${linked.join(", ")}.` : "",
    failed.length
      ? `Could not link ${failed.join(", ")}; link them with ${seatTool("link_tasks")}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
