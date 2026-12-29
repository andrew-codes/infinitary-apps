import type { InboxRow } from "../storage/inboxStore";
import type { ReportFacts } from "./reportWakes";

/**
 * Routine reports ride with the first mate's next turn (docs/inbox.md,
 * "Routine reports ride along"): which queued wakes may wait, when the lane
 * is due, and which rows one turn takes. Pure, so every small arrangement
 * is checked (`routineWakes.everyOrder.test.ts`).
 */

type FactsOf<K extends ReportFacts["kind"]> = Extract<ReportFacts, { kind: K }>;

/**
 * What each fact of a report wake says about waiting: `now` starts a turn
 * whatever else the report holds, `waits` lets a report wait, `beside` says
 * nothing either way. A report waits only on a `waits` fact and no `now` one.
 *
 * It reads the wake's facts rather than the sort's rule because a rule names
 * only the first row that answered: a report filed under "other work waits
 * on this task" can also carry filed follow-ups or a step's result.
 */
const REPORT_FACT: Record<keyof FactsOf<"report">, "now" | "waits" | "beside"> = {
  waiting: "waits",
  review: "waits",
  stopped: "waits",

  filed: "now",
  filedOnly: "now",
  waits: "now",
  captainWait: "now",
  cardOwed: "now",
  finished: "now",
  answerUp: "now",
  needsFirstmate: "now",
  readerAsk: "now",
  heldMerge: "now",
  midTurn: "now",
  captainWords: "now",
  step: "now",
  result: "now",
  proofUnread: "now",
  carefulUnreviewed: "now",
  unstartedReview: "now",
  repairWithoutRoutineReview: "now",
  stall: "now",
  recoveryWays: "now",

  kind: "beside",
  task: "beside",
  crewmate: "beside",
  excerpt: "beside",
  rule: "beside",
  cards: "beside",
  reviewCards: "beside",
  refused: "beside",
  withdrawn: "beside",
  reportCall: "beside",
  unheard: "beside",
  endedHold: "beside",
  workWait: "beside",
  builtOn: "beside",
  programBranches: "beside",
  ci: "beside",
  earlierPass: "beside",
  heldPart: "beside",
};

function reportMayWait(facts: FactsOf<"report">): boolean {
  // A blocked review has no findings its builder can fix: the first mate settles it.
  if (facts.review && facts.review.verdict !== "findings") return false;
  let waits = false;
  for (const [name, value] of Object.entries(facts)) {
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
    // A saved row can hold a fact this build does not know, which goes at once.
    const says = Object.hasOwn(REPORT_FACT, name)
      ? REPORT_FACT[name as keyof typeof REPORT_FACT]
      : "now";
    if (says === "now") return false;
    if (says === "waits") waits = true;
  }
  return waits;
}

/** Whether a wake may wait for the next turn; every kind not named here goes at once. */
export function mayWait(facts: InboxRow["facts"]): boolean {
  if (facts?.kind === "report") return reportMayWait(facts);
  return facts?.kind === "review-unstated" && facts.afterVerdict === true && !facts.filed?.length;
}

/** How long routine reports wait while the first mate is busy, in milliseconds. */
export type ReportHold = {
  /** The first mate counts as busy this long after its last turn ended. */
  afterTurnMs: number;
  /** The longest any report waits after it arrived. */
  atMostMs: number;
  /**
   * This many waiting start a turn. In a live replay the first mate acted on
   * a report as often beside two others as alone, and less often beside five.
   */
  count: number;
};

export const REPORT_HOLD: ReportHold = {
  afterTurnMs: 2 * 60_000,
  atMostMs: 5 * 60_000,
  count: 3,
};

/** The hold a development run asks for: its wait after a turn, the longest wait in proportion. */
export function reportHoldOf(afterTurnMs: number): ReportHold {
  return {
    ...REPORT_HOLD,
    afterTurnMs,
    atMostMs: afterTurnMs * (REPORT_HOLD.atMostMs / REPORT_HOLD.afterTurnMs),
  };
}

/** The most rows one turn takes. */
export const TURN_ROWS = 20;

export type LaneClock = {
  now: number;
  /** The gathering window every wake waits for its siblings (`WAKE_COALESCE_MS`). */
  windowMs: number;
  /** Null holds no report. */
  hold: ReportHold | null;
  /** When this process last ended a turn; undefined before its first. */
  lastTurnEnd: number | undefined;
};

/** How one pending row stands: `now` skips even the gathering window. */
export type RowStanding = "now" | "at-once" | "waits";

type Standing = { row: Pick<InboxRow, "createdAt">; standing: RowStanding };

/**
 * When the lane is due: at or before `now` starts a turn, later is when to
 * look again, undefined is an empty lane. Each row is due on its own and the
 * earliest wins, so a waiting report never moves another row's time.
 */
export function laneDue(rows: readonly Standing[], clock: LaneClock): number | undefined {
  const { now, windowMs, hold, lastTurnEnd } = clock;
  const quietAt =
    hold && lastTurnEnd !== undefined ? lastTurnEnd + hold.afterTurnMs : Number.NEGATIVE_INFINITY;
  let due: number | undefined;
  let held = 0;
  for (const { row, standing } of rows) {
    const { createdAt } = row;
    const holds = hold !== null && standing === "waits" && createdAt < quietAt;
    if (holds) held += 1;
    // A clock set back would stretch every wait, so such a row is due now.
    const setBack = now < createdAt || (holds && lastTurnEnd !== undefined && now < lastTurnEnd);
    const at =
      standing === "now" || setBack || (holds && held >= hold.count)
        ? now
        : holds
          ? Math.min(quietAt, createdAt + hold.atMostMs)
          : createdAt + windowMs;
    due = due === undefined ? at : Math.min(due, at);
  }
  return due;
}

/**
 * The rows one turn takes, in the lane's order: all of them up to the limit,
 * else the oldest that go at once beside at least `held` waiting ones, so
 * neither sort can keep the other out of a turn.
 */
export function turnRows<T extends InboxRow>(
  rows: readonly T[],
  waits: (row: T) => boolean,
  held: number = REPORT_HOLD.count,
): T[] {
  if (rows.length <= TURN_ROWS) return [...rows];
  const waiting = rows.filter(waits);
  const atOnce = rows.filter((row) => !waits(row));
  const share = Math.min(waiting.length, Math.max(held, TURN_ROWS - atOnce.length));
  const taken = new Set([...waiting.slice(0, share), ...atOnce.slice(0, TURN_ROWS - share)]);
  return rows.filter((row) => taken.has(row));
}
