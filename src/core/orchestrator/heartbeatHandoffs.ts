import type { InboxStore } from "../storage/inboxStore";
import { keyOrId } from "../tasks/taskWriter";
import { RowAnswers } from "./standingAnswers";
import {
  type Standing,
  type StandingRow,
  type StandingWorkHost,
  standingInventory,
  standingSince,
} from "./standingWork";
import { standingWorkText } from "./standingWorkText";

export type HandoffHost = StandingWorkHost & {
  inbox: Pick<InboxStore, "looks">;
};

/** At most this many rows on one beat; the rest stay due and are counted. */
export const STANDING_ROW_CAP = 12;

/**
 * The rows due now. A look is saved as it is shown, and only an answer after it settles it: every
 * beat reads the clocks, the ends and the answers again, so a turn that never finished loses
 * nothing.
 */
export function heartbeatInventory(host: HandoffHost, now: number) {
  const { tasks } = host;
  const { looks } = host.inbox;
  return tasks.readProjection(() => {
    const work = standingInventory(host, now);
    const answers = new RowAnswers(host, now);
    const due = work.rows.filter((row) => answers.rowDue(row));
    const { page, more } = duePage(due.map((row) => ({ row, last: looks.inspectionAt(row.id) })));
    const shown = page.map(({ row, last }) => {
      // The clocks that owe a look come first, the longest unseen of them ahead, so a long shared
      // row works through its tasks.
      const owed = new Map(
        answers.due(row).map(({ task }) => [task.id, looks.inspectionAt(task.id, row.id) ?? 0]),
      );
      const seen = (one: Standing) => owed.get(one.task.id) ?? Infinity;
      const behind = [...row.behind].sort((a, b) => seen(a) - seen(b) || a.step.at - b.step.at);
      return { row, last, owed, behind: behind.slice(0, STANDING_ROW_CAP) };
    });
    return {
      due: page.length > 0,
      text: () =>
        tasks.readProjection(() => standingWorkText(host, work, shown, more, now, answers)),
      seen: () => {
        for (const { row, owed, behind } of shown) {
          looks.noteInspection(row.id, now);
          if (row.ask) looks.noteInspection(row.id, now, row.id);
          // An answered clock keeps the look its answer came after.
          for (const id of [row.id, ...behind.map(({ task }) => task.id)])
            if (owed.has(id)) looks.noteInspection(id, now, row.id);
        }
      },
    };
  });
}

/** What the first mate says when it lets a row wait; `row` is as the row names itself. */
export type LetWait = { row: string; weighed: string; why: string; lookAgain?: string };

// i18n-exempt: served to the first mate in English
const WAIT_SAID = {
  unsaid: "not saved. Say both what you weighed and why waiting wins.",
  past: "not saved. look_again takes a future ISO time, or leave it out.",
  noRow: "not saved. It is no standing row now, so it needs no answer.",
  behind: (rows: readonly string[]) =>
    `not saved. It waits behind ${rows.join(", ")}: let that row wait instead.`,
  unseen: "not saved. No heartbeat has shown you this row yet.",
  more: "saved. It returns on the next heartbeat with what it has not shown you yet.",
  onFact: "saved. It returns only on a new fact.",
  by: (at: number) => `saved. It returns by ${new Date(at).toISOString()} unless it moves first.`,
};

/** Saves the first mate's declared waits, and answers each in the words it reads. */
export function letRowsWait(host: HandoffHost, waits: readonly LetWait[], now: number): string {
  const { rows } = standingInventory(host, now);
  const answers = new RowAnswers(host, now);
  const save = ({ row: name, weighed, why, lookAgain }: LetWait): string => {
    if (!weighed || !why) return WAIT_SAID.unsaid;
    const again = lookAgain === undefined ? undefined : Date.parse(lookAgain);
    if (again !== undefined && !(again > now)) return WAIT_SAID.past;
    const id = host.tasks.resolve(name)?.id ?? name;
    const row = rows.find((one) => one.id === id);
    if (!row) {
      const shownOn = rows.filter((one) => one.clocks.some(({ task }) => task.id === id));
      return shownOn.length > 0
        ? WAIT_SAID.behind(shownOn.map((one) => (one.task ? keyOrId(one.task) : one.id)))
        : WAIT_SAID.noRow;
    }
    const wait = { at: now, weighed, why, ...(again === undefined ? {} : { again }) };
    if (!host.inbox.looks.noteWait(row.id, wait)) return WAIT_SAID.unseen;
    // The word covers what the row had shown; a clock that came due since is still owed its look.
    if (answers.rowDue(row)) return WAIT_SAID.more;
    const back = Math.min(again ?? Infinity, answers.returnsAt(row) ?? Infinity);
    return back === Infinity ? WAIT_SAID.onFact : WAIT_SAID.by(back);
  };
  return waits.map((wait) => `${wait.row}: ${save(wait)}`).join("\n");
}

/** The rows longest without a look first, then those that hold up the most. */
export function duePage(
  due: { row: StandingRow; last: number | undefined }[],
  cap = STANDING_ROW_CAP,
) {
  const ordered = [...due].sort(
    (a, b) =>
      (a.last ?? standingSince(a.row)) - (b.last ?? standingSince(b.row)) ||
      Number(b.row.asks.size > 0) - Number(a.row.asks.size > 0) ||
      b.row.behind.length - a.row.behind.length ||
      standingSince(a.row) - standingSince(b.row) ||
      a.row.id.localeCompare(b.row.id),
  );
  return { page: ordered.slice(0, cap), more: Math.max(0, ordered.length - cap) };
}
