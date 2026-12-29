import { formatList, formatNumber } from "./i18n/format";
import * as m from "./i18n/messages.generated";
import { wordedLine } from "./i18n/said";
import { recordBarOf } from "./recordBar";
import { PRESSING_STATUS, type TaskStatus, taskStatusOf } from "./taskPresentation";
import type { TaskDetail, TaskView } from "./tasks";
import { recordAttentionWaits, taskWaitText, waitStopsOf } from "./taskWaits";
import { atProviderWords } from "./workPosture";

/**
 * The sentence the task record leads its Info tab with when something is
 * wrong or the task waits on something (INF-2261: "A failure, an
 * interruption, a hold or a wait keeps its sentence at the top of the body,
 * above the goal"). A waiting decision is the bar's Show the card and an
 * open task's next step the status reason beside its pill, so neither has
 * a sentence here (FI3-948).
 */
export type RecordAttention = {
  title: string;
  guidance: string;
  /** Drawn first, above the charted filing's Why. */
  urgent: boolean;
  /** A failure or an interruption: the danger fill. */
  danger: boolean;
};

type AttentionDetail = Pick<
  TaskDetail,
  | "status"
  | "closedReason"
  | "activity"
  | "problem"
  | "queueWait"
  | "startNotice"
  | "hold"
  | "flags"
  | "blockedBy"
  | "waitingCardId"
  | "workPosture"
  | "captainWait"
  | "outcomeSummary"
  | "children"
  | "waits"
  | "waitChain"
  | "parts"
  | "partsUnderFinished"
  | "startPolicy"
  | "program"
>;

export function recordAttentionOf(task: AttentionDetail, now: number): RecordAttention | null {
  const closed = task.status === "done" || task.status === "dropped";
  const live = !closed;
  let title = "";
  let guidance = "";
  let urgent = false;
  let danger = false;
  const parent = partsAttentionOf(task);
  // A lane held after the app stopped under its turn twice was left interrupted
  // by the second stop, and the hold is the fact that says why (docs/inbox.md).
  const crashHeld = live && task.workPosture?.crashHeld === true;
  if (task.closedReason === "failed" || (live && task.activity === "interrupted" && !crashHeld)) {
    title =
      task.closedReason === "failed" ? m.recordAttentionFailed() : m.recordAttentionInterrupted();
    guidance = task.problem ?? m.recordAttentionInterruptedGuidance();
    urgent = true;
    danger = true;
  } else if (parent) {
    ({ title, guidance } = parent);
  } else if (task.queueWait && !task.startNotice) {
    // A failed start's wait line repeats the bar's Could not start notice, which says it once.
    title = task.queueWait.line;
    guidance = task.hold?.text ?? "";
    urgent = task.flags.blocked;
  } else if (live && task.blockedBy.length > 0) {
    title = m.taskWaitOn({ on: task.blockedBy.join(", ") });
    guidance = m.recordAttentionBlockedGuidance();
    urgent = true;
  } else if (live && task.waitingCardId) {
    // The status says a decision is waiting, and the bar has Show the card.
  } else if (task.status === "open" && task.flags.blocked) {
    // Blocked with no live blocker: what it waited on was dropped, and its
    // edge still needs the first mate's decision before it starts
    // (docs/task-graph.md).
    title = m.recordAttentionDependencyDropped();
    guidance = m.recordAttentionDependencyDroppedGuidance();
  } else if (live && task.workPosture?.atProvider === "stuck") {
    // Stuck at its provider (docs/inbox.md): the app stopped retrying and
    // the first mate chooses the way on, so the captain has nothing to do.
    title = atProviderWords("stuck");
    guidance = m.recordAttentionStuckGuidance();
    urgent = true;
  } else if (crashHeld) {
    // Held after the app stopped under its turn twice (docs/inbox.md): the
    // first mate chooses the way on, so the captain has nothing to do.
    title = m.taskPostureCrashHeld();
    guidance = m.taskRecordCrashHeldGuidance();
    urgent = true;
  } else if (live && task.workPosture?.state === "active") {
    // Checks, jobs and replies still move without the captain. A declared
    // wait or an older report must not turn them into a request for them.
  } else if (live && task.hold) {
    // Queued work a gate holds never reported anything: the host words
    // what the gate waits for and what ends the wait (docs/task-record.md).
    title = task.hold.title;
    guidance = task.hold.text;
  } else if (live && (task.flags.needsYou || task.flags.held || task.captainWait)) {
    title = m.recordAttentionPaused();
    // Reports are authored facts, not a prose classifier. Keep the last
    // report in view even when a later dismissed note occupies Now.
    guidance = task.outcomeSummary || m.recordAttentionPausedGuidance();
  } else if (task.status === "open" && task.children.total > 0) {
    // A parent's parts do the work, so it has no Start (A6).
    const { total, closed: done } = task.children;
    title = m.recordAttentionPartsDo({ count: total });
    guidance = m.recordAttentionPartsProgress({
      closed: formatNumber(done),
      open: formatNumber(total - done),
    });
  }
  const waits = recordAttentionWaits(task);
  if (waits.length) {
    // A lone task wait names where its line stops, as its tile does (INF-5578).
    const stops = waitStopsOf(task);
    const words = waits
      .map((wait) =>
        taskWaitText(wait, now, true, undefined, stops?.wait === wait ? stops.line : undefined),
      )
      .join("; ");
    if (danger) guidance = `${guidance} ${words}`;
    else {
      title = words;
      if (waits.some((wait) => wait.kind === "start")) guidance = m.recordAttentionStartTime();
    }
  }
  return title ? { title, guidance, urgent, danger } : null;
}

const LAST_PART: Partial<Record<TaskStatus, (key: string) => string>> = {
  interrupted: (key) => m.recordPartsLastInterrupted({ key }),
  working: (key) => m.recordPartsLastWorking({ key }),
  starting: (key) => m.recordPartsLastStarting({ key }),
  idle: (key) => m.recordPartsLastIdle({ key }),
  queued: (key) => m.recordPartsLastQueued({ key }),
};

const PART_COUNTS: Record<string, (count: number) => string> = {
  waiting: (count) => m.recordPartsCountWaiting({ count }),
  interrupted: (count) => m.recordPartsCountInterrupted({ count }),
  working: (count) => m.recordPartsCountWorking({ count }),
  starting: (count) => m.recordPartsCountStarting({ count }),
  idle: (count) => m.recordPartsCountIdle({ count }),
  queued: (count) => m.recordPartsCountQueued({ count }),
  backlog: (count) => m.recordPartsCountBacklog({ count }),
};

/**
 * What an unstarted parent truly waits on: its open parts, by what each is
 * doing (INF-6805's plan, item 2), and the open work under its finished
 * parts, which its status word reads too (INF-13436's plan, the captain's
 * answer "Count the work under finished parts in the sentence too"). A
 * parent's parts do its work and it has no Start, so "Waiting for Start"
 * misled. Null for any other task, for a parent a blocker holds (its blocker
 * leads), and on an older home that sends no parts.
 */
function partsAttentionOf(
  task: Pick<
    AttentionDetail,
    | "status"
    | "blockedBy"
    | "flags"
    | "parts"
    | "partsUnderFinished"
    | "children"
    | "startPolicy"
    | "program"
  >,
): { title: string; guidance: string } | null {
  if (!partsDoTheWork(task) || task.blockedBy.length > 0 || task.flags.blocked) return null;
  const open = (task.parts ?? []).filter(
    (part) => part.status === "open" || part.status === "active",
  );
  const deeper = task.partsUnderFinished ?? [];
  if (open.length === 0 && deeper.length === 0) return null;
  if (open.length === 1 && deeper.length === 0) {
    const part = open[0] as TaskView;
    const mark = taskStatusOf(part).mark;
    const key = part.key || part.id;
    if (mark === "backlog")
      return {
        title: m.recordPartsLastBacklog(),
        guidance: m.recordPartsLastBacklogGuidance({ key }),
      };
    if (mark === "waiting")
      return {
        title: m.recordPartsLastWaiting(),
        guidance: m.recordPartsLastWaitingGuidance({ key }),
      };
    const said = LAST_PART[mark];
    return said ? { title: m.recordPartsLast(), guidance: said(key) } : null;
  }
  const countsOf = (tasks: readonly TaskView[]) => {
    const marks = tasks.map((each) => taskStatusOf(each).mark);
    return formatList(
      PRESSING_STATUS.flatMap((mark) => {
        const count = marks.filter((each) => each === mark).length;
        const said = PART_COUNTS[mark];
        return count > 0 && said ? [said(count)] : [];
      }),
      "and",
    );
  };
  if (open.length === 0)
    return {
      title: m.recordPartsUnderFinished(),
      guidance: m.recordPartsUnderFinishedGuidance({ under: countsOf(deeper) }),
    };
  const total = task.parts?.length ?? open.length;
  return {
    title: m.recordPartsOpen({ open: formatNumber(open.length), total }),
    guidance:
      deeper.length > 0
        ? m.recordPartsOpenUnderFinishedGuidance({
            counts: countsOf(open),
            under: countsOf(deeper),
          })
        : m.recordPartsOpenGuidance({ counts: countsOf(open) }),
  };
}

/**
 * The attention box says what a parent's parts wait on, so the pill's reason
 * beside it stays empty rather than repeating it (INF-6805).
 */
export function partsSentenceSpeaks(task: AttentionDetail): boolean {
  return partsAttentionOf(task) !== null;
}

/**
 * An unstarted parent: its parts do its work, so it never runs and its
 * record leaves out the facts of a run (INF-6805's plan, the captain's
 * answer run_facts: hidden).
 */
export function partsDoTheWork(
  task: Pick<TaskView, "status" | "children" | "startPolicy" | "program">,
): boolean {
  // Only a parent that never runs itself: a program runs its script while it
  // stays open, and a when-ready parent starts by itself when nothing holds it.
  return (
    task.status === "open" &&
    task.children.total > 0 &&
    task.startPolicy === "on-request" &&
    !task.program
  );
}

/**
 * The status word a backlog parent reads from its open parts: the most
 * pressing among them (INF-6805's plan, piece 2, the captain's answer
 * status_word: parts). Undefined for any other task, for a parent a blocker
 * holds (its blocker leads, as in its sentence), and with no open part.
 * The host sets it as the row's `partsStatus`; each part is read as its own
 * row reads, its own `partsStatus` included, and a finished part is passed
 * as the open work under it (`settlePartsStatus`).
 */
export function partsStatusOf(
  parent: Pick<TaskView, "status" | "children" | "startPolicy" | "program" | "blockedBy" | "flags">,
  parts: readonly TaskView[],
): NonNullable<TaskView["partsStatus"]> | undefined {
  if (!partsDoTheWork(parent) || parent.blockedBy.length > 0 || parent.flags.blocked)
    return undefined;
  const marks = new Set(
    parts
      .filter((part) => part.status === "open" || part.status === "active")
      .map((part) => taskStatusOf(part).mark),
  );
  return PRESSING_STATUS.find((mark) => marks.has(mark));
}

/** A part row's word on its parent's record: how it closed, or its status word. */
export function partWordOf(part: TaskView): string {
  const reading = taskStatusOf(part);
  if (part.status !== "done" && part.status !== "dropped") return reading.word;
  return (part.closedReason ? CLOSE_WORDS[part.closedReason]?.() : undefined) ?? reading.word;
}

const CLOSE_WORDS: Readonly<Record<string, () => string>> = {
  landed: m.recordClosedWordMerged,
  merged: m.recordClosedWordMerged,
  released: m.recordClosedWordReleased,
  answered: m.recordClosedWordAnswered,
  settled: m.recordClosedWordClosed,
  finished: m.recordClosedWordFinished,
  cancelled: m.recordClosedWordDropped,
  discarded: m.recordClosedWordDiscarded,
  failed: m.recordClosedWordFailed,
  superseded: m.recordClosedWordSuperseded,
};

/**
 * How a closed task closed, as one line in the reader's own word order: its
 * words, with the close's time, drawn as an age, and a merge's change, drawn
 * as a link, where that language puts them.
 */
export type RecordClosedLine = (
  | { text: string }
  | { at: number }
  | { change: { words: string; url: string | null } }
)[];

/** What stands for the age and the change while the line is worded: private-use characters no words hold. */
const AGE_MARK = "\uE000";
const CHANGE_MARK = "\uE001";

/**
 * A merge names its change and its checks once (A10); a drop carries the
 * words recorded with it (A4).
 */
export function recordClosedLineOf(task: TaskDetail): RecordClosedLine | null {
  if (task.status !== "done" && task.status !== "dropped") return null;
  const at = task.closing?.at ?? task.closedAt;
  const change = mergedChangeOf(task);
  return closedLineWords(task)
    .split(new RegExp(`([${AGE_MARK}${CHANGE_MARK}])`))
    .flatMap((part): RecordClosedLine => {
      if (part === AGE_MARK) return at === null ? [] : [{ at }];
      if (part === CHANGE_MARK)
        return change ? [{ change: { words: change.words, url: change.url } }] : [];
      return part ? [{ text: part }] : [];
    });
}

function mergedChangeOf(
  task: TaskDetail,
): { words: string; url: string | null; pull: boolean } | null {
  const facts = task.delivery;
  const label = facts?.changeLabel ?? (facts?.prNumber ? `#${facts.prNumber}` : undefined);
  if (!label) return null;
  const pull = Boolean(facts?.prNumber) || label.startsWith("#");
  return {
    words: pull ? m.recordClosedLinePullRequest({ label }) : m.recordClosedLineBranch({ label }),
    url: facts?.prUrl ?? null,
    pull,
  };
}

/** The line's words, a mark standing where the age and the change are drawn. */
function closedLineWords(task: TaskDetail): string {
  const age = AGE_MARK;
  const reason = task.closedReason;
  if (reason === "landed" || reason === "merged") {
    const change = mergedChangeOf(task);
    const at = { age, change: CHANGE_MARK };
    const line = !change
      ? m.recordClosedLineMerged({ age })
      : change.pull
        ? m.recordClosedLineMergedPullRequest(at)
        : m.recordClosedLineMergedBranch(at);
    return task.delivery?.ci === "green" ? m.recordClosedLineChecksPassed({ line }) : line;
  }
  const note = closedNoteOf(task);
  // Work another task carries on closed done (INF-1825): its words say
  // where that work stands, and the close's time follows them.
  if (task.status === "done" && reason === "superseded" && note)
    return m.recordClosedLineCarried({ note, age });
  const word = reason
    ? (CLOSE_WORDS[reason]?.() ?? reason)
    : task.status === "done"
      ? m.recordClosedWordDone()
      : m.recordClosedWordDropped();
  // A close the captain's own word asked says so beside its word (INF-3169's
  // plan, piece 3), so its note drops the words that only repeat it.
  const status = task.closing?.onWord === true ? m.recordClosedLineOnWord({ status: word }) : word;
  const saved =
    reason === "discarded" && recordBarOf(task)?.next === "start-again"
      ? m.recordRestoreDiscarded()
      : null;
  const words = [note, saved].filter(Boolean).join(" ");
  return words
    ? m.recordClosedLineWithNote({ status, age, note: words })
    : m.recordClosedLineAt({ status, age });
}

/** What the close recorded beyond its reason and whose word asked it, in the reader's language where the app wrote it. */
function closedNoteOf(task: TaskDetail): string | null {
  const { note, noteSaid, onWord } = task.closing ?? {};
  if (!note) return null;
  const own = onWord ? note.replace(/ on the captain's word$/, "") : note;
  if (own === task.closedReason) return null;
  return own === note ? wordedLine({ text: note, said: noteSaid }) : own;
}
