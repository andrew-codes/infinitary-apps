import { agoStep } from "./ago";
import { HERE, PLACE_SAID } from "./deviceNames";
import { formatList } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { englishOf, type Said, type SaidPart, said, saidPart, wordedLine } from "./i18n/said.ts";
import { type TaskStatusInput, taskStatusOf } from "./taskPresentation";
import { type ComputerMoveView, isUnstartedWork, type TaskView } from "./tasks";

/**
 * The task record's action bar (FI3-565 direction A, piece 4; the design
 * skill's TaskRecord): every open record ends in one row of buttons - the end
 * slot at its left edge, the next slot at its right (FI3-948) - read only
 * from the task's typed fields, never from its prose. It says nothing of its
 * own at rest - the status reason and the body's attention box say what
 * happens next - except why a start could not begin, beside Try again. Dropped work may start again; Done records have none.
 *
 * - `end`: the one way to end the task from its record, labelled Drop task
 *   in every state (the captain's `end_verb`). Before the work starts it is
 *   the footer's own `drop-task` (the record stays, nothing to keep); once
 *   started it is the stall card's `stop-task`, which ends the task and
 *   keeps a copy of its unfinished work. Null where no host op ends the
 *   row: the Firstmate's own decision and operation rows, and open work an
 *   earlier version returned to the queue still marked started (a start
 *   that began no crewmate now leaves it never started, `returnStart`).
 * - `next`: `start` on open work that waits for the captain's word - on
 *   request, held or not - and on started work back in the backlog
 *   (INF-2062), with no parts (`blocked`, and disabled, while
 *   something it waits on is still open; blocked work offers it whatever its
 *   policy), `continue` on Interrupted work, except a turn held after the app stopped
 *   under it twice, `show-card` while a decision
 *   card waits (`end_while_waiting`: the end slot stays), else null -
 *   nothing needs the captain. Work that starts by itself, queued or held
 *   for a later start, gets no Start now (no new task operation). The next
 *   slot follows the shared status's precedence, so a waiting decision
 *   outranks an interruption or a blocker.
 */
export type RecordBarEnd = "drop-task" | "stop-task" | "dismiss-question";
export type RecordBarNext =
  | "start"
  | "try-again"
  | "starting"
  | "start-again"
  | "continue"
  | "show-card"
  | "answer-done";
export type RecordBar = {
  end: RecordBarEnd | null;
  next: RecordBarNext | null;
  /** The next slot's Start is shown disabled: something it waits on is still open. */
  blocked: boolean;
};

export type RecordBarInput = TaskStatusInput &
  Pick<
    TaskView,
    | "kind"
    | "startedAt"
    | "children"
    | "blockedBy"
    | "replacedBy"
    | "startAttempt"
    | "startNotice"
    | "awayCardId"
  >;

/** The next slot's words, in the process's language. */
export const RECORD_NEXT_LABELS: Readonly<Record<RecordBarNext, string>> = {
  get start() {
    return m.recordStart();
  },
  get "try-again"() {
    return m.recordTryAgain();
  },
  get starting() {
    return m.recordStarting();
  },
  get "start-again"() {
    return m.recordStartAgain();
  },
  get continue() {
    return m.recordContinue();
  },
  get "show-card"() {
    return m.recordShowCard();
  },
  get "answer-done"() {
    return m.cardAnswerDone();
  },
};

export function recordBarOf(task: RecordBarInput): RecordBar | null {
  if (task.status === "done") return null;
  if (task.status === "dropped") {
    return task.kind === "work" && !task.replacedBy && task.children.total === 0
      ? { end: null, next: "start-again", blocked: false }
      : null;
  }
  if (task.answerNoteId) return { end: "stop-task", next: "answer-done", blocked: false };
  const work = task.kind === "work";
  const end: RecordBarEnd | null = !work
    ? task.kind === "decision" && task.waitingCardId
      ? "dismiss-question"
      : null
    : isUnstartedWork(task)
      ? "drop-task"
      : task.status === "active"
        ? "stop-task"
        : null;
  // The bar acts on this task, never on its parts: a parent's word may follow
  // a part's card or interruption (INF-6805 piece 2), which that part's own
  // record answers, so the bar reads the parent's own status.
  const { mark } = taskStatusOf(task.partsStatus ? { ...task, partsStatus: undefined } : task);
  const parent = task.status === "open" && task.children.total > 0;
  // Start picks started work up from the backlog whatever it waits on: its crewmate goes on waiting.
  const backlog = task.status === "active" && task.backlogSince !== undefined;
  const blocked = !backlog && (task.blockedBy.length > 0 || task.flags.blocked);
  // A task handed to the first mate has had its start (`TaskView.firstmate`).
  const startable =
    backlog ||
    (task.status === "open" &&
      !parent &&
      task.firstmate !== "handed" &&
      (task.startPolicy === "on-request" || blocked));
  const next: RecordBarNext | null =
    mark === "waiting"
      ? task.waitingCardId || (task.requiredAction && task.requiredAction.state !== "blocked")
        ? "show-card"
        : null
      : // A card away for its critique or advice comes forward early from its record
        // (docs/delivery-rigor.md, "Critiquing a plan").
        task.awayCardId
        ? "show-card"
        : mark === "starting"
          ? "starting"
          : !work
            ? null
            : startable
              ? task.startNotice
                ? "try-again"
                : "start"
              : // A held turn crashed the app twice: Continue would replay it, and the
                // first mate chooses the way on (docs/inbox.md, "A turn the app stops under twice").
                mark === "interrupted" && !task.workPosture?.crashHeld
                ? "continue"
                : null;
  return {
    end: mark === "starting" ? null : end,
    next,
    blocked: next === "starting" || ((next === "start" || next === "try-again") && blocked),
  };
}

/**
 * The record's Move to a computer (docs/helper.md, "Moving a started task"),
 * in the process's language: the button that opens its picker, the picker's
 * own words and buttons, and the buttons a waiting move offers.
 */
export const MOVE_LABELS = {
  get open() {
    return m.recordMoveOpen();
  },
  get to() {
    return m.recordMoveTo();
  },
  get move() {
    return m.recordMoveConfirm();
  },
  get cancel() {
    return m.recordDropCancel();
  },
  get cancelMove() {
    return m.recordMoveCancel();
  },
  /** Moves a task off a computer out of reach, leaving what only that computer holds behind. */
  get moveWithout() {
    return m.recordMoveWithout();
  },
};

/** Why a computer out of reach cannot take or give up a task now. */
export function moveOutOfReachSaid(computer: string): SaidPart {
  return saidPart("recordMoveOutOfReach", { computer });
}

/** `moveOutOfReachSaid` in English, for the words the first mate reads. */
export function moveOutOfReach(computer: string): string {
  return englishOf(moveOutOfReachSaid(computer));
}

/** How long ago `at` was, in words that need no time zone: "3 hours ago". */
function agoSaid(at: number, now: number): SaidPart {
  const step = agoStep(at, now);
  return "count" in step ? saidPart(step.name, { count: step.count }) : saidPart(step.name);
}

/** `agoSaid` in English, for the words the first mate reads. */
export function agoWords(at: number, now: number): string {
  return englishOf(agoSaid(at, now));
}

/**
 * What stays behind on a computer out of reach when a task moves off it now
 * (docs/helper.md, "Moving a task off a computer that is out of reach"):
 * everything after the commit the first mate's computer holds, said before
 * the move.
 */
export function leftBehindSaid(
  computer: string,
  head: string,
  brought: { at: number; now: number } | undefined,
): Said {
  const commit = head.slice(0, 7);
  return brought
    ? said("recordMoveLeavesBehindSince", {
        commit,
        computer,
        home: PLACE_SAID.this,
        ago: agoSaid(brought.at, brought.now),
      })
    : said("recordMoveLeavesBehind", { commit, computer });
}

/**
 * A destination's name on its button in the picker. `home` is the first
 * mate's computer's name in a window that controls it from another one, and
 * null in that computer's own window, which says this computer.
 */
export function moveDestinationName(name: string, home: string | null): string {
  return name === HERE.this ? (home ?? m.recordMoveThisComputer()) : name;
}

/**
 * Where a move stands, beside its buttons, as the first mate's computer says
 * it of itself; a window that controls it names it instead (`hereAs`).
 */
export function computerMoveLine(move: ComputerMoveView): string {
  if (move.cancelling)
    return move.from === HERE.this
      ? m.recordMoveCancellingHere()
      : m.recordMoveCancelling({ computer: move.from });
  const computer = (name: string) =>
    name === HERE.this ? m.placeThisComputer() : m.recordMoveNamedComputer({ computer: name });
  const to = computer(move.to);
  const line =
    move.state === "retiring"
      ? m.recordMoveRetiring({ to, from: computer(move.from) })
      : move.state === "moving"
        ? m.recordMoveCrossing({ to })
        : move.waitingFor.length
          ? m.recordMoveWaits({ to, waits: formatList(waitingWords(move)) })
          : m.recordMoveStarts({ to });
  const messages =
    move.messages === "wait"
      ? m.recordMoveMessagesWait()
      : move.messages === "reach" && move.state === "waiting" && move.waitingFor.length
        ? m.recordMoveKeepsWorking()
        : undefined;
  const problem = move.problem && wordedLine({ text: move.problem, said: move.problemSaid });
  return [line, messages, problem && m.recordMoveLastTry({ problem })].filter(Boolean).join(" ");
}

/** What the move waits for, each by its fact; a home from before the facts sends English alone. */
function waitingWords(move: ComputerMoveView): string[] {
  return move.waitingFor.map((text, at) => wordedLine({ text, said: move.waitingForSaid?.[at] }));
}
