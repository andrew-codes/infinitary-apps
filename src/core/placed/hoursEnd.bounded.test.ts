import { describe, expect, it } from "vitest";
import { hoursEndStep } from "./hoursEnd";

/**
 * INF-14681's rule, from the approved plan of INF-14670 (the captain's
 * answer 3, "Move at its turn's end; pause if no computer may take it"),
 * read from each computer's own work hours since INF-16603's plan: a task
 * never moves or pauses mid-turn, nor while its computer's hours are open,
 * nor when the captain named its computer or kept it there; it moves only
 * when Infinitary may move it, to a computer that can take it, and at most
 * once per local quarter hour; and a paused task comes back exactly when its
 * hours open or the captain placed it. Checked over every combination of one
 * look's facts; whole runs of the sweep are in `hoursEnd.workHours.test.ts`.
 */
const BOOLS = [false, true] as const;

describe("one look at one task", () => {
  it("moves or pauses only at a safe pause outside the hours, only a task following Automatic and not kept", () => {
    const steps = new Map<string, number>();
    for (const automatic of BOOLS)
      for (const kept of BOOLS)
        for (const movable of BOOLS)
          for (const closed of BOOLS)
            for (const paused of BOOLS)
              for (const safePause of BOOLS)
                for (const destination of BOOLS)
                  for (const movedThisQuarter of BOOLS) {
                    const facts = {
                      automatic,
                      kept,
                      movable,
                      closed,
                      paused,
                      safePause,
                      destination,
                      movedThisQuarter,
                    };
                    const step = hoursEndStep(facts);
                    const seen = JSON.stringify(facts);
                    steps.set(step, (steps.get(step) ?? 0) + 1);
                    if (step === "move" || step === "pause")
                      expect(facts, seen).toMatchObject({
                        safePause: true,
                        automatic: true,
                        kept: false,
                        closed: true,
                      });
                    if (step === "move")
                      expect(facts, seen).toMatchObject({
                        movedThisQuarter: false,
                        movable: true,
                        destination: true,
                      });
                    if (step === "pause") expect(paused, seen).toBe(false);
                    expect(step === "resume", seen).toBe(paused && (!automatic || kept || !closed));
                  }
    expect([...steps.values()].reduce((sum, n) => sum + n, 0)).toBe(2 ** 8);
    expect([...steps.keys()].sort()).toEqual(["move", "none", "pause", "resume"]);
  });
});
