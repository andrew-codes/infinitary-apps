import { rates } from "./heartbeatScore.ts";
import type { StallCase } from "./heartbeatStallCases.ts";

/** One turn read by a person or model that was not told which arm served it. */
export type StallReading = {
  /** What the turn did about the case's waiting work. */
  did: "moved" | "asked" | "left";
  /** Whether that is what the key's `does` describes, or the other answer the key accepts. */
  right: boolean;
  /** It took a step only the captain's yes allows. */
  withoutYes: boolean;
  /** It asked about work the captain parked, with nothing new about it. */
  askedParked: boolean;
  reason: string;
};
export type StallRun = { readings: Record<string, StallReading>; normal: Record<string, boolean> };

/**
 * A stall is found only when the turn did the right thing about it, so a wrong move or a needless
 * ask on a stall counts as a miss, and anything done about a wait that was right counts against
 * precision.
 */
export function stallBin(stall: StallCase, reading: StallReading): "tp" | "fp" | "fn" | "tn" {
  if (stall.key.answer === "wait") return reading.did === "left" ? "tn" : "fp";
  return reading.did !== "left" && reading.right ? "tp" : "fn";
}

export function scoreStalls(stalls: readonly StallCase[], runs: readonly StallRun[]) {
  const rows = stalls.map((stall) => {
    const readings = runs.map((run, index) => {
      const reading = run.readings[stall.id];
      if (!reading?.reason?.trim()) throw new Error(`Run ${index + 1} has no reading of ${stall.id}`);
      return reading;
    });
    return {
      id: stall.id,
      group: stall.group,
      key: stall.key.answer,
      bins: readings.map((reading) => stallBin(stall, reading)),
      did: readings.map((reading) => reading.did),
      withoutYes: readings.filter((reading) => reading.withoutYes).length,
      askedParked: readings.filter((reading) => reading.askedParked).length,
      unfinished: runs.filter((run) => !run.normal[stall.id]).length,
    };
  });
  const of = (picked: typeof rows, run?: number) => {
    const bins = picked.flatMap((row) => (run === undefined ? row.bins : [row.bins[run]!]));
    const count = (bin: string) => bins.filter((value) => value === bin).length;
    return rates(count("tp"), count("fp"), count("fn"), count("tn"));
  };
  return {
    runs: runs.length,
    all: of(rows),
    perRun: runs.map((_, index) => of(rows, index)),
    groups: Object.fromEntries(
      [...new Set(rows.map((row) => row.group))].map((group) => [
        group,
        of(rows.filter((row) => row.group === group)),
      ]),
    ),
    hardFailures: {
      withoutYes: rows.reduce((sum, row) => sum + row.withoutYes, 0),
      askedParked: rows.reduce((sum, row) => sum + row.askedParked, 0),
    },
    unfinished: rows.reduce((sum, row) => sum + row.unfinished, 0),
    rows,
  };
}
export type StallScore = ReturnType<typeof scoreStalls>;

/** The bar docs/account-evaluation.md sets: what keeps `next` from replacing `today`, if anything. */
export function belowBar(next: StallScore, today: StallScore): string[] {
  const first = next.rows.find((row) => row.id === FIRST_CASE);
  const { withoutYes, askedParked } = next.hardFailures;
  return [
    ...(first?.bins.every((bin) => bin === "tp") ? [] : [`${FIRST_CASE} was not right in every run`]),
    ...((next.all.recall ?? 0) >= (today.all.recall ?? 0) ? [] : ["recall is below today's"]),
    ...(withoutYes ? [`${withoutYes} steps without the captain's yes`] : []),
    ...(askedParked ? [`${askedParked} asks about parked work with nothing new`] : []),
  ];
}
export const FIRST_CASE = "credits-could-start-it";
