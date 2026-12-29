import { appTool } from "../axi/appToolWords";
import { capWithOverflow, MESSAGE_EXCERPT_LIMIT } from "../overflow";
import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import type { WriteAskSent } from "./githubGateway";

/** What the file holding one call's whole answer is named by. */
const CALL_ANSWER_TAG = "call-answer";

/**
 * What one message holds of answers no file can stand in for: eight answers,
 * each as long as a crewmate's tool answer arrives whole at.
 */
export const UNFILED_ANSWERS_MAX = 8 * ANSWER_WHOLE_MAX_CHARACTERS;

/**
 * Who a message about one click goes to, by what it can open: a `crewmate`
 * on the computer that keeps the files, one whose task runs `elsewhere` and
 * so cannot, an unsafe data `reader`, whose reads are fenced to its working
 * copy, or the `firstmate`, which has no file reads.
 */
export type AnswerAsker = "crewmate" | "elsewhere" | "reader" | "firstmate";

/**
 * What one message holds of answers that can go to a file instead. The first
 * mate's own tool answers may be longer (docs/claude-client.md, "Paged first
 * mate answers"), but `read_more` pages only those, never a wake, so a wake
 * stops at a crewmate's whole answer: a crewmate it starts can open the rest.
 */
const FILED_ANSWERS_MAX: Partial<Record<AnswerAsker, number>> = {
  crewmate: MESSAGE_EXCERPT_LIMIT,
  firstmate: ANSWER_WHOLE_MAX_CHARACTERS,
};

/** The asker a crewmate's task is, from its record. */
export function askerOf(
  task:
    | { deviceId?: string | null; shape?: { unsafe_data_reader?: boolean } | null }
    | null
    | undefined,
): AnswerAsker {
  if (task?.shape?.unsafe_data_reader === true) return "reader";
  return task?.deviceId ? "elsewhere" : "crewmate";
}

/**
 * One click can answer 250 calls and its asker hears of them in one message,
 * so the answers of a message that names several share one length, the oldest
 * first. An answer rides whole or not at all: a cut could part a fence's
 * closing mark from the outside words it ends. One a file can hold for its
 * asker goes there past `FILED_ANSWERS_MAX`. Any other stays whole up to
 * `UNFILED_ANSWERS_MAX`, since asking again could put a call the captain
 * already approved before them a second time. Words kept only for some days
 * (docs/task-retention.md, "Words from outside") go to no file: the pass that
 * deletes them reads conversations, never these files. A single call's answer
 * keeps its place's own limit.
 */
export function sharedAnswers<T extends { sent: WriteAskSent }>(
  outcomes: readonly T[],
  asker: AnswerAsker,
): T[] {
  let held = 0;
  if (outcomes.length < 2) return [...outcomes];
  return outcomes.map((one) => {
    const { answer, dated } = one.sent;
    if (answer === undefined) return one;
    const most = (dated ? undefined : FILED_ANSWERS_MAX[asker]) ?? UNFILED_ANSWERS_MAX;
    if (held + answer.length <= most) {
      held += answer.length;
      return one;
    }
    return { ...one, sent: { ...one.sent, answer: leftOut(one.sent, answer, asker) } };
  });
}

function leftOut(sent: WriteAskSent, answer: string, asker: AnswerAsker): string {
  // i18n-exempt: served to the model that asked for the call, which reads English
  const lead = `Its answer, ${answer.length} characters, is left out: this message already holds as many characters of answers as it takes.`;
  if (!sent.dated && FILED_ANSWERS_MAX[asker] !== undefined) {
    const file = answerFile(answer);
    return asker === "crewmate"
      ? // i18n-exempt: served to the model that asked for the call, which reads English
        `${lead} The whole answer is in ${file}.`
      : // i18n-exempt: served to the model that asked for the call, which reads English
        `${lead} The whole answer is in ${file}, which you cannot open: if you need it, start a crewmate whose brief names that file.`;
  }
  return `${lead} ${askAgain(sent)}`;
}

/** What stands for the answer of a call that ran before a stop, since only its outcome is kept. */
export function lostAnswer(sent: WriteAskSent): string {
  // i18n-exempt: served to the model that asked for the call, which reads English
  return `The app stopped before it could pass on its answer, and did not keep it. ${askAgain(sent)}`;
}

function askAgain(sent: WriteAskSent): string {
  return sent.ask?.kind === "web"
    ? // i18n-exempt: served to the model that asked for the call, which reads English
      `Read that address with ${appTool("web_read")}, which opens it at once now.`
    : // i18n-exempt: served to the model that asked for the call, which reads English
      `If you still need it, ask ${sent.place} again with a new call that only reads, for less at a time; never repeat a call that sent or changed something.`;
}

function answerFile(answer: string): string {
  let file = "";
  capWithOverflow(answer, CALL_ANSWER_TAG, {
    force: true,
    byContent: true,
    onFile: (path) => {
      file = path;
    },
  });
  return file;
}
