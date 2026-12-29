import { placementCandidateLines, placementHoursWait } from "@shared/placement";
import type { WorkHours } from "@shared/workHours";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ledger, macMini, pickWorld } from "../../../tests/helpers/automaticPlacementWorld";
import type { ComputerChoiceComputer } from "./computerChoice";

/**
 * INF-16603's plan, part 1 (the captain's words: "this machine's automatic
 * routing only takes work during those hours ... I don't think that setting
 * should even affect the decision models in any way"): each computer's own
 * work hours keep the app's own choice of computer off it outside them,
 * before and whatever the decision model answers; Start now starts at once.
 *
 * The clock is Wednesday 2026-10-14 01:00 in Los Angeles (08:00Z).
 */
const NOW = "2026-10-14T08:00:00Z";
const ZONE = "America/Los_Angeles";
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** Hours a computer can hold, and when each opens next from NOW, typed from the window. */
const HOURS = {
  none: { hours: undefined, opens: Date.parse(NOW) },
  // 00:30 to 02:00 holds 01:00.
  open: {
    hours: { zone: ZONE, windows: [{ days: EVERY_DAY, from: 30, to: 120 }] },
    opens: Date.parse(NOW),
  },
  // 02:00 to 08:00 opens at 02:00 PDT, 09:00Z.
  twoAm: {
    hours: { zone: ZONE, windows: [{ days: EVERY_DAY, from: 120, to: 480 }] },
    opens: Date.parse("2026-10-14T09:00:00Z"),
  },
  // 03:00 to 08:00 opens at 03:00 PDT, 10:00Z.
  threeAm: {
    hours: { zone: ZONE, windows: [{ days: EVERY_DAY, from: 180, to: 480 }] },
    opens: Date.parse("2026-10-14T10:00:00Z"),
  },
} satisfies Record<string, { hours: WorkHours | undefined; opens: number }>;
type HoursState = keyof typeof HOURS;
const STATES = Object.keys(HOURS) as HoursState[];
const isOpen = (state: HoursState) => HOURS[state].opens === Date.parse(NOW);

/** A world of this computer and the Mac mini, both with room, whose decision model picks `picks`. */
function hoursWorld(home: HoursState, mini: HoursState, picks: "none" | "home" | "mini") {
  const asked: ComputerChoiceComputer[][] = [];
  const w = pickWorld(
    {
      allowed: () => true,
      pick: async (_record, _repo, _shape, computers) => {
        asked.push(computers);
        const id = picks === "home" ? null : picks === "mini" ? macMini.id : undefined;
        if (id === undefined || !computers.some((row) => row.computerId === id)) return undefined;
        return { computerId: id, mode: "start" as const, source: "jev/jev-1.13.0" };
      },
    },
    { hoursOf: (computerId) => HOURS[computerId === null ? home : mini].hours },
  );
  return { w, asked };
}

describe("AutomaticPlacement and each computer's work hours", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses a computer outside its hours before the decision model is asked, and says why", async () => {
    const { w, asked } = hoursWorld("none", "twoAm", "mini");
    try {
      const task = w.task("footer", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      // One computer left inside its hours: there is nothing to ask about.
      expect(asked).toEqual([]);
      const snapshot = w.tasks.get(task.id)?.placement?.snapshot;
      if (!snapshot) throw new Error("The start saved no explanation.");
      expect(snapshot.candidates.find((row) => row.computerId === macMini.id)).toMatchObject({
        outsideHours: true,
      });
      expect(
        placementCandidateLines(snapshot).find((line) => line.startsWith("Mac mini: ")),
      ).toMatch(/^Mac mini: outside the hours it takes work the app sends it/);
    } finally {
      w.dispose();
    }
  });

  it("waits for the first computer whose hours open, naming it and when", async () => {
    const { w } = hoursWorld("threeAm", "twoAm", "none");
    try {
      const task = w.task("footer", "Fix the ledger footer");
      expect(await w.start(task)).toEqual({
        wait: placementHoursWait("Mac mini", Date.parse("2026-10-14T09:00:00Z")),
      });
      expect(w.tasks.get(task.id)?.placement).toBeNull();
    } finally {
      w.dispose();
    }
  });

  it("starts a task the captain started with Start now at once, outside every computer's hours", async () => {
    const { w } = hoursWorld("twoAm", "threeAm", "none");
    try {
      const task = w.task("footer", "Fix the ledger footer");
      const started = await w.placement.choose(
        task,
        ledger,
        task.title,
        { kind: "fix" },
        {
          captainStart: true,
        },
      );
      expect(started && "computerId" in started).toBe(true);
      // The captain's answer on this change's review: it keeps running until it closes.
      expect(w.tasks.get(task.id)?.shape?.hours_watch).toEqual({ startNow: true });
    } finally {
      w.dispose();
    }
  });

  // Formal verification, a bounded check: "No task the app places on its own
  // starts on a computer outside its hours unless the captain pressed Start
  // now, and when hours alone refuse every computer it waits naming the
  // first opening." Every pair of hours states for the two computers, each
  // decision model pick and both kinds of start: 4 x 4 x 3 x 2 = 96 cases.
  const cases = STATES.flatMap((home) =>
    STATES.flatMap((mini) =>
      (["none", "home", "mini"] as const).flatMap((picks) =>
        [false, true].map((captainStart) => ({ home, mini, picks, captainStart })),
      ),
    ),
  );
  it.each(cases)(
    "follows the hours with home $home, Mac mini $mini, pick $picks, Start now $captainStart",
    async ({ home, mini, picks, captainStart }) => {
      const { w, asked } = hoursWorld(home, mini, picks);
      try {
        const task = w.task("footer", "Fix the ledger footer");
        const result = await w.placement.choose(
          task,
          ledger,
          task.title,
          { kind: "fix" },
          {
            captainStart,
          },
        );
        const open = [...(isOpen(home) ? [null] : []), ...(isOpen(mini) ? [macMini.id] : [])];
        // The decision model is never offered a computer outside its hours.
        for (const offered of asked)
          for (const row of offered) expect(open).toContain(row.computerId);
        if (open.length > 0) {
          if (!result || !("computerId" in result)) throw new Error("It did not start.");
          expect(open).toContain(result.computerId);
          const picked = picks === "home" ? null : picks === "mini" ? macMini.id : undefined;
          if (open.length === 2 && picked !== undefined) expect(result.computerId).toBe(picked);
          return;
        }
        if (captainStart) {
          expect(result && "computerId" in result).toBe(true);
          return;
        }
        const first =
          HOURS[mini].opens < HOURS[home].opens
            ? { name: "Mac mini", at: HOURS[mini].opens }
            : { name: null, at: HOURS[home].opens };
        expect(result).toEqual({ wait: placementHoursWait(first.name, first.at) });
      } finally {
        w.dispose();
      }
    },
  );
});
