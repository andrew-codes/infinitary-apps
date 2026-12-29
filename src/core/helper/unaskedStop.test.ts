import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RunStops, stopRequested } from "./unaskedStop";
import { RUN_STOP_FOR_FILE, requestRunStop } from "./windowsTask";

/**
 * The approved plan for a stop signal nobody asked for (docs/run.md, "A stop
 * nobody asked for"), whose two rules are checked over every case up to the
 * bound each names: a run its own agent started comes back after a stop
 * signal exactly when nobody asked for that stop, and "The third unasked stop
 * within an hour ends 0, stays stopped". Expected answers come from the
 * order of events and the times themselves.
 */

const MINUTE = 60_000;

describe("whether a stop was asked for", () => {
  const RUN = { pid: 4242, startedAt: "2026-12-26T18:00:00.000Z" };
  const EARLIER = { pid: 4242, startedAt: "2026-12-26T17:00:00.000Z" };

  // A signal, the app's request naming the run, and the run's own watch taking the request away.
  type Step = "signal" | "ask" | "watch";
  function orders(length: number): Step[][] {
    if (length === 0) return [[]];
    return orders(length - 1).flatMap((order) =>
      (["signal", "ask", "watch"] as const).map((step) => [...order, step]),
    );
  }

  it("comes back exactly when no request named this run before it ended, in every order of up to five steps", () => {
    const dataDir = scratchDir("infinitary-unasked-stop-");
    const file = join(dataDir, RUN_STOP_FOR_FILE);
    const all = [0, 1, 2, 3, 4, 5].flatMap(orders);
    expect(all).toHaveLength(364);
    for (const order of all)
      for (const leftover of [false, true]) {
        rmSync(file, { force: true });
        if (leftover) requestRunStop(dataDir, new Date(), EARLIER);
        const run = new RunStops({
          requested: () => stopRequested(dataDir, RUN),
          before: () => [],
          now: () => 0,
          booted: () => 0,
        });
        for (const step of order) {
          if (step === "signal") run.heard("SIGTERM");
          else if (step === "ask") requestRunStop(dataDir, new Date(), RUN);
          else if (stopRequested(dataDir, RUN)) {
            rmSync(file);
            run.told();
          }
        }
        const end = run.end();
        const comesBack = end !== null && !end.asked;
        expect({ order, leftover, comesBack }).toEqual({
          order,
          leftover,
          comesBack: order.includes("signal") && !order.includes("ask"),
        });
      }
  });
});

describe("how many unasked stops come back", () => {
  /** The gaps before each stop: none, a third and half of the hour, the hour, and just past it. */
  const GAPS = [0, 20 * MINUTE, 30 * MINUTE, 60 * MINUTE, 60 * MINUTE + 1];
  const STOPS = 5;

  function gapRows(length: number): number[][] {
    if (length === 0) return [[]];
    return gapRows(length - 1).flatMap((row) => GAPS.map((gap) => [...row, gap]));
  }

  it("holds exactly the third within an hour since the computer started, over every run of five stops", () => {
    let runs = 0;
    // The computer starts again just before one of the stops, or before none.
    for (const gaps of gapRows(STOPS))
      for (let restartBefore = 0; restartBefore <= STOPS; restartBefore++) {
        runs++;
        let now = 100 * 60 * MINUTE;
        let kept: number[] = [];
        let booted = 0;
        const since: { at: number; boot: number }[] = [];
        gaps.forEach((gap, index) => {
          now += gap;
          if (restartBefore === index + 1) booted = now;
          const at = now;
          const run = new RunStops({
            requested: () => false,
            before: () => kept,
            now: () => at,
            booted: () => booted,
          });
          run.heard("SIGTERM");
          const end = run.end();
          if (!end || end.asked) throw new Error("An unasked stop read as asked");
          kept = end.times;
          since.push({ at, boot: booted });
          const third = since.at(-3);
          // A stop at the very moment the computer started counts as after it.
          const held = third !== undefined && at - third.at <= 60 * MINUTE && third.at >= booted;
          expect({ gaps, restartBefore, index, held: end.stop.held }).toEqual({
            gaps,
            restartBefore,
            index,
            held,
          });
          if (held) since.length = 0;
        });
      }
    expect(runs).toBe(5 ** 5 * 6);
  });
});
