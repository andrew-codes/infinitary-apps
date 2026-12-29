import type { AttachmentRef } from "@shared/attachments";
import type { LastTurnReply } from "@shared/lastTurn";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import type { MessageFile } from "../overflow";
import { type AskRecord, askReceipt, FEEDBACK_FROM_APP_VIA } from "../storage/askStore";
import type { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import {
  FEEDBACK_RUNBOOK_ID,
  type FirstmateStuck,
  feedbackTask,
  firstmateStuck,
} from "./feedbackFromApp";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import { startedReply } from "./replyLine";

/** What starting the feedback task borrows from the first mate's agent. */
type FeedbackHost = {
  options(): FirstmateAgentOptions;
  delivery(): AnswerDeliveryCheck;
  replied(askId: string, reply: LastTurnReply): void;
};

/**
 * Whether the first mate cannot answer, from the typed facts the app holds
 * (`firstmateStuck`), while the Feedback runbook that drafts a report is on.
 */
export function feedbackStuck(options: FirstmateAgentOptions): FirstmateStuck | undefined {
  if (!options.runbooks?.isOn(FEEDBACK_RUNBOOK_ID)) return undefined;
  try {
    return firstmateStuck({
      failureCardUp: options.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID) !== undefined,
      newest: options.tasks.capture.latestFirstmateAsk(),
    });
  } catch (caught) {
    console.warn("[firstmate] could not read whether the first mate can answer:", caught);
    return undefined;
  }
}

/**
 * A /feedback message while the first mate cannot answer: the app starts
 * the feedback task itself (`feedbackFromApp.ts`), attaches the message to
 * it, and never serves it to the first mate. False when the task could not
 * start, so the message goes to the first mate as any other.
 */
export async function startFeedbackTask(
  host: FeedbackHost,
  ask: AskRecord,
  stuck: FirstmateStuck,
  typed: {
    aboutCardId: string | undefined;
    taskId: string | undefined;
    captainPlace: CaptainInputPlace | undefined;
    attachments: AttachmentRef[] | undefined;
    messageFiles: MessageFile[];
  },
): Promise<boolean> {
  const { supervisor, tasks } = host.options();
  const { cards } = supervisor;
  const card = typed.aboutCardId
    ? (cards.get(typed.aboutCardId) ?? cards.stored(typed.aboutCardId))
    : undefined;
  const task = typed.taskId ? tasks.get(typed.taskId) : undefined;
  const { title, intent, shape } = feedbackTask(askReceipt(ask), stuck, {
    ...(card ? { card: { id: card.id, title: card.title } } : {}),
    ...(task ? { task: { key: task.key || task.id, title: task.title } } : {}),
    ...(typed.captainPlace ? { place: typed.captainPlace } : {}),
  });
  let taskId: string;
  try {
    ({ taskId } = await supervisor.intake.commission({
      title,
      intent,
      shape,
      messageFiles: typed.messageFiles,
      ...(typed.attachments?.length ? { attachments: typed.attachments } : {}),
    }));
  } catch (caught) {
    console.warn("[firstmate] the app could not start a feedback task:", caught);
    return false;
  }
  try {
    tasks.capture.attachAsk(ask.id, taskId, FEEDBACK_FROM_APP_VIA, true);
    host.delivery().coveredByApp(ask.id, {
      outcome: "action",
      kind: "work",
      tool: FEEDBACK_FROM_APP_VIA,
      ref: taskId,
    });
    tasks.capture.closeAsk(ask.id, "closed");
    const record = tasks.get(taskId);
    host.replied(ask.id, {
      text: startedReply(record?.title ?? title),
      eligibility: "completed",
    });
  } catch (caught) {
    // The task started: its record and card carry the work whatever this bookkeeping missed.
    console.warn("[firstmate] the app's feedback task could not record its message:", caught);
  }
  return true;
}
