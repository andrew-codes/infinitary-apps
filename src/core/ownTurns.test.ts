import { afterEach, describe, expect, it } from "vitest";
import { runOnOwnTurn, takeOwnTurn } from "./ownTurns";

/**
 * Turns of their own (src/core/ownTurns.ts), on the real event loop: the
 * freeze recorder's heartbeat is a 10 ms interval (`docs/freeze-recorder.md`),
 * so each 30 ms piece here is a stretch a beat must close.
 */
const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

describe("turns of their own", () => {
  let beat: ReturnType<typeof setInterval> | undefined;
  afterEach(() => clearInterval(beat));

  it("holds apart pieces whose waits a busy computer made late together, and the late work before them", async () => {
    const ran: string[] = [];
    beat = setInterval(() => ran.push("beat"), 10);
    const piece = (name: string) => () => {
      ran.push(name);
      busy(30);
    };
    await new Promise<void>((ended) => {
      setTimeout(() => runOnOwnTurn(piece("answers")), 2);
      setTimeout(() => {
        runOnOwnTurn(piece("pass"));
        runOnOwnTurn(() => ended());
      }, 3);
      setTimeout(piece("board"), 4);
      busy(30);
    });
    expect(ran.slice(ran.indexOf("board"))).toEqual([
      "board",
      "beat",
      "answers",
      "beat",
      "pass",
      "beat",
    ]);
  });

  it("leaves a turn that a due timer's work already holds, and takes the next", async () => {
    const ran: string[] = [];
    await new Promise<void>((ended) => {
      runOnOwnTurn(() => {
        ran.push("answers");
        ended();
      });
      // Set after the line's first immediate, so the timer comes due in the turn of its second.
      setImmediate(() => {
        beat = setInterval(() => ran.push("beat"), 10);
        setTimeout(() => {
          ran.push("board");
          busy(30);
        }, 1);
        busy(3);
      });
    });
    expect(ran).toEqual(["board", "beat", "answers"]);
  });

  it("takes its turn in the end on a loop that stays busy", async () => {
    let turns = 0;
    let busyLoop = true;
    const work = () => {
      turns += 1;
      busy(6);
      if (busyLoop) setImmediate(work);
    };
    setImmediate(work);
    await takeOwnTurn();
    busyLoop = false;
    expect(turns).toBeGreaterThan(10);
    expect(turns).toBeLessThan(60);
  });

  it("leaves out a piece called off before its turn, and still runs the ones behind it", async () => {
    const ran: string[] = [];
    runOnOwnTurn(() => ran.push("first"));
    const callOff = runOnOwnTurn(() => ran.push("called off"));
    runOnOwnTurn(() => ran.push("behind"));
    callOff();
    await takeOwnTurn();
    expect(ran).toEqual(["first", "behind"]);
  });
});
