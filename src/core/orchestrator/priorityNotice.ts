import { priorityWords } from "../placed/computerChoice";
import type { InboxRow, InboxStore } from "../storage/inboxStore";
import type { KindWords } from "./wakes";

/**
 * The priority notice (docs/report-sort.md, "The priority notice"): a started
 * task's crewmate hears once that its task's priority changed, from the level
 * it knew to the latest one. The turn that reads only the notice leaves the
 * task as it was, as a quiet look does (`CrewTurns.beginTurn`).
 */
export type PriorityNoticeFacts = {
  kind: "task-priority-changed";
  /** The level its crewmate knew: the one before the first change it has not read. */
  from: number;
  to: number;
  /**
   * Its crewmate's conversation took the words in, whatever became of that
   * turn: the notice may go again, but its words are never rewritten.
   */
  read?: true;
  /** The turn that reads this may go on with work an earlier one was cut in (`carriesWorkOn`). */
  carriesOn?: true;
};

// i18n-exempt: served to the crewmate's model, never shown to a person
export const PRIORITY_NOTICE_LEAD = "Your task's priority changed from";

export const PRIORITY_NOTICE_WORDS: KindWords<PriorityNoticeFacts> = {
  "task-priority-changed": (facts) =>
    // i18n-exempt: served to the crewmate's model, never shown to a person
    `${PRIORITY_NOTICE_LEAD} ${priorityWords(facts.from)} to ${priorityWords(facts.to)}. If something you asked for at the old priority still waits its turn, such as a check that has not started, ask for it again at the new one, and leave what has started. This notice ends nothing you wait for and changes neither your scope nor your instructions. When nothing needs asking again, it needs no tool call and no report; when asking again changes what you wait for, report that.`,
};

type NoticeRow = InboxRow & { facts: PriorityNoticeFacts };

export function isPriorityNotice(row: Pick<InboxRow, "facts">): row is NoticeRow {
  return row.facts?.kind === "task-priority-changed";
}

type NoticeLane = Pick<
  InboxStore,
  "allFor" | "enqueue" | "get" | "noteRead" | "putBack" | "revise" | "transaction" | "withdraw"
>;

const isUnread = (row: NoticeRow) => row.facts.read === undefined;

/**
 * A started task's priority moved from `before` to `now`: its unread notice
 * goes on from the level its crewmate knew, or leaves the lane when the
 * change came back to that level. With none unread, its crewmate knows
 * `before`, or a running turn hands it over now. Answers whether an unread
 * notice waits.
 */
export function notePriorityChange(
  inbox: NoticeLane,
  taskId: string,
  before: number,
  now: number,
): boolean {
  if (before === now) return false;
  return inbox.transaction(() => {
    const unread = inbox.allFor(taskId).filter(isPriorityNotice).filter(isUnread);
    if (unread.length > 0) return fold(inbox, unread, now);
    inbox.enqueue(taskId, { facts: { kind: "task-priority-changed", from: before, to: now } });
    return true;
  });
}

/** The conversation took `ids` in: each notice among them is read, saved before its turn ends any way. */
export function markNoticesRead(inbox: NoticeLane, ids: readonly number[]): void {
  for (const id of ids) {
    const row = inbox.get(id);
    if (row && isPriorityNotice(row) && isUnread(row))
      inbox.noteRead(id, { facts: { ...row.facts, read: true } });
  }
}

/**
 * Before a delivery reads the lane: a notice its failed turn gave back
 * unread and one queued while that turn ran become one, and one that a held
 * lane kept through a change back goes. One the lane set aside stays there
 * until the priority changes again.
 */
export function foldPriorityNotices(inbox: NoticeLane, taskId: string, now: number): void {
  const unread = inbox
    .allFor(taskId)
    .filter(isPriorityNotice)
    .filter((row) => row.escalatedAt === null && isUnread(row));
  if (unread.length > 0) inbox.transaction(() => fold(inbox, unread, now));
}

/**
 * `rows` without a notice that a later one on the task's lane follows. Its
 * crewmate read the earlier one, whose own retry waits: a change back takes
 * the later one off again, and the earlier one then still has a turn to get.
 * Its row also keeps what the lane counts on it, such as a crash hold.
 */
export function withoutOlderNotices(
  inbox: Pick<InboxStore, "allFor" | "inFlight">,
  taskId: string,
  rows: InboxRow[],
): InboxRow[] {
  if (!rows.some(isPriorityNotice)) return rows;
  const newest = Math.max(
    ...[...inbox.allFor(taskId), ...inbox.inFlight(taskId)]
      .filter(isPriorityNotice)
      .map((row) => row.id),
  );
  return rows.filter((row) => !isPriorityNotice(row) || row.id === newest);
}

/** The turn that carried `ids` is over: a notice among them ends the earlier ones, whose level it replaced. */
export function dropOlderNotices(
  inbox: Pick<InboxStore, "allFor" | "get" | "withdraw">,
  taskId: string,
  ids: readonly number[],
): void {
  const told = ids.filter((id) => {
    const row = inbox.get(id);
    return row !== undefined && isPriorityNotice(row);
  });
  if (told.length === 0) return;
  const newest = Math.max(...told);
  inbox.withdraw(
    inbox
      .allFor(taskId)
      .filter((row) => isPriorityNotice(row) && row.id < newest)
      .map((row) => row.id),
  );
}

/** `unread`, oldest first, becomes one notice from the oldest's known level to `now`, or none. */
function fold(inbox: NoticeLane, unread: readonly NoticeRow[], now: number): boolean {
  const [first, ...later] = unread;
  if (!first) return false;
  const { from, to, carriesOn } = first.facts;
  const body = {
    facts: {
      kind: "task-priority-changed" as const,
      from,
      to: now,
      ...(carriesOn ? { carriesOn } : {}),
    },
  };
  if (from === now) {
    // A held lane's rows carry its hold (`InboxStore.holdStuck`): one that
    // went would end the hold unanswered, so it stays until the lane goes on.
    const holds = first.stuckAt !== null;
    inbox.withdraw((holds ? later : unread).map((row) => row.id));
    if (holds && to !== now) inbox.revise(first.id, body);
    return false;
  }
  inbox.withdraw(later.map((row) => row.id));
  if (first.escalatedAt !== null) inbox.putBack(first.id, body);
  else if (to !== now) inbox.revise(first.id, body);
  return true;
}
