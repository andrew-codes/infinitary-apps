import { join } from "node:path";
import type { LoadFillsGraphics } from "@shared/load";
import type { ComputerResourcesView, ResourceObservation } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { GraphicsRunNotice } from "./graphicsRunNotice";
import { fillsGraphics, type GraphicsStretch, nextGraphicsStretch } from "./graphicsStretch";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-17878's approved plan, with the captain's answer "Memory, graphics and processors". Rule:
// a crewmate is told of its run exactly when, over a whole minute of readings, the graphics chip
// was at least 90% busy, someone used the computer, and the run's programs made up at least half
// of that use; once for the run, across restarts; never where one of the facts is unknown; and
// telling never signals, pauses or re-queues the run (docs/heavy-runs.md, "A run that fills the
// graphics chip").
// Bounded checks: every order of five stretches of readings, a restart among them, and on the
// real line every order of four; a stretch is four readings ten seconds apart of one kind below.
// Two stretches pass the minute, so five reach a run told, a restart and the chip full again.

const STEP = 10_000;
/** Each kind's chip use in percent, the run's own part of the clock in percent, and who is there. */
const KINDS = {
  fills: { chip: 97, run: 95, there: true },
  justFills: { chip: 90, run: 45, there: true },
  mostlyOthers: { chip: 97, run: 20, there: true },
  roomLeft: { chip: 89, run: 89, there: true },
  nobodyThere: { chip: 97, run: 95, there: false },
} as const;
type Kind = keyof typeof KINDS | "missing";
type Step = Kind | "restart";

function orders<T>(kinds: readonly T[], length: number): T[][] {
  let all: T[][] = [[]];
  for (let i = 0; i < length; i++)
    all = all.flatMap((order) => kinds.map((kind) => [...order, kind]));
  return all;
}

const readings = (order: readonly Step[]): Step[] =>
  order.flatMap((kind) => (kind === "restart" ? [kind] : Array<Step>(4).fill(kind)));

/**
 * The reading a run is told at, counted from 1, looked for by going back from each reading over
 * whole numbers, never by the code's running sums; undefined when the rule tells nobody.
 */
function ruled(order: readonly Step[]): number | undefined {
  const all = readings(order);
  let reading = 0;
  for (const [at, now] of all.entries()) {
    if (now === "restart") continue;
    reading += 1;
    let [over, run, chip] = [0, 0, 0];
    let next: Step | undefined;
    for (let back = at; back >= 0 && over < 60_000; back--) {
      const one = all[back];
      if (one === undefined || one === "restart") break;
      if (one !== "missing" && (KINDS[one].chip < 90 || !KINDS[one].there)) break;
      if (one !== "missing" && next !== undefined && next !== "missing" && next !== "restart") {
        over += STEP;
        run += KINDS[next].run;
        chip += KINDS[next].chip;
      }
      next = one;
    }
    if (over >= 60_000 && run * 2 >= chip) return reading;
  }
  return undefined;
}

const GROUP = 5102;
/** A recorded Mac row, its graphics time set to what the driver says it spent. */
function program(graphicsMs: number | undefined): ProcessReading {
  const row = processesFromPs(
    `  ${GROUP}  4301  ${GROUP} 0:07.00  1048576 Tue Nov  3 21:25:10 2026\n`,
  )?.[0];
  if (!row) throw new Error("The recorded row reads.");
  return graphicsMs === undefined ? row : { ...row, graphicsMs };
}

/** What each reading finds as the run's programs go on using the chip, one unknown fact after another where it misses. */
function computer() {
  let spent = 4_000_000;
  let missed = 0;
  return (kind: Kind) => {
    const { chip, run, there } = KINDS[kind === "missing" ? "fills" : kind];
    spent += (run * STEP) / 100;
    const lost = kind === "missing" ? missed++ % 3 : undefined;
    return {
      rows: [program(lost === 0 ? undefined : spent)],
      busyFraction: lost === 1 ? undefined : chip / 100,
      someoneUsing: lost === 2 ? undefined : there,
    };
  };
}

/** A home that hears the line's row, and hears it again after a restart from the names its lane kept. */
function home() {
  const kept = new Set<string>();
  const told: number[] = [];
  let reading = 0;
  const start = () =>
    new GraphicsRunNotice({
      open: () => true,
      woken: (_task, once) => kept.has(once),
      steer: (_task, wake) => {
        if (wake.once) kept.add(wake.once);
        told.push(reading);
      },
    });
  let notice = start();
  return {
    told,
    restart: () => {
      notice = start();
    },
    hear: (fills: LoadFillsGraphics | undefined) => {
      reading += 1;
      const view: ComputerResourcesView = {
        computers: [
          {
            computerId: null,
            label: "Mac mini",
            reading: { status: "unknown", reason: "missing" },
            load: {
              status: "fresh",
              runs: [
                {
                  id: "a6e8e1e1-dbb5-4011-91a1-3c13579224e0",
                  taskId: "voice",
                  demand: { cpu: 4, memoryBytes: 9_437_184_000 },
                  state: "running",
                  ahead: 0,
                  ...(fills ? { fillsGraphics: fills } : {}),
                },
              ],
            },
          },
        ],
      };
      notice.observe(view);
    },
  };
}

describe("a run that fills the graphics chip", () => {
  it("tells its crewmate exactly when the rule says, once, over all 16,807 orders", () => {
    const all = orders<Step>([...(Object.keys(KINDS) as Kind[]), "missing", "restart"], 5);
    expect(all).toHaveLength(16_807);
    const wrong: unknown[] = [];
    let heard = 0;
    for (const order of all) {
      const at = home();
      const read = computer();
      let clock = 0;
      let stretch: GraphicsStretch | undefined;
      for (const one of readings(order)) {
        if (one === "restart") {
          stretch = undefined;
          at.restart();
          continue;
        }
        clock += STEP;
        stretch = nextGraphicsStretch(stretch, read(one), clock);
        at.hear(fillsGraphics(stretch));
      }
      const rule = ruled(order);
      if (rule !== undefined) heard += 1;
      if (at.told.join() !== `${rule ?? ""}` && wrong.length < 3)
        wrong.push({ order, told: at.told, rule });
    }
    expect(wrong).toEqual([]);
    expect(heard).toBeGreaterThan(0);
  });

  it("counts no time across a gap longer than a reading stays fresh, such as a sleep", () => {
    const read = computer();
    const before = nextGraphicsStretch(undefined, read("fills"), 0);
    const after = nextGraphicsStretch(before, read("fills"), 3_600_000);
    expect(after?.sums).toEqual([{ overMs: 0, runMs: 0, chipMs: 0 }]);
  });

  // The orders above read ten seconds apart, where one missed reading already leaves a gap too
  // long to count; the feed reads every two, where it does not.
  it("counts no time on either side of a reading that misses a fact, two seconds apart", () => {
    const read = computer();
    let clock = 0;
    let stretch: GraphicsStretch | undefined;
    const over = (kind: Kind) => {
      stretch = nextGraphicsStretch(stretch, read(kind), clock);
      clock += 2_000;
      return stretch?.sums.at(-1)?.overMs;
    };
    expect([over("fills"), over("fills")]).toEqual([0, 2_000]);
    // Three misses, since each leaves out another of the three facts.
    for (const counted of [2_000, 4_000, 6_000])
      expect([over("missing"), over("fills"), over("fills")]).toEqual([
        counted,
        counted,
        counted + 2_000,
      ]);
  });

  it("is told on the real line without a signal, a pause or a new place, over all 1,296 orders", async () => {
    const all = orders<Kind>([...(Object.keys(KINDS) as Kind[]), "missing"], 4);
    expect(all).toHaveLength(1_296);
    const dir = scratchDir("graphics-line-");
    const wrong: unknown[] = [];
    for (const [index, order] of all.entries()) {
      const clock = { now: 0 };
      const signals: string[] = [];
      const read = computer();
      const line = new LoadLine({
        stateFile: join(dir, String(index), "holds.json"),
        now: () => clock.now,
        wallClock: () => clock.now,
        processes: async () => [program(0)],
        groupExists: () => true,
        stopGroup: (_group, signal) => signals.push(signal),
      });
      line.observe(sampled, [program(0)]);
      const { id } = await line
        .forTask("voice")
        .claim({ pid: GROUP, demand: { cpu: 4, memoryBytes: 1024 ** 3 } });
      const at = home();
      for (const one of readings(order)) {
        if (one === "restart") continue;
        clock.now += STEP;
        const { rows, busyFraction, someoneUsing } = read(one);
        line.observe(
          {
            ...sampled,
            ...(busyFraction === undefined ? {} : { graphics: { busyFraction } }),
            ...(someoneUsing === undefined ? {} : { someoneUsing }),
          },
          rows,
        );
        at.hear(line.snapshot().runs[0]?.fillsGraphics);
      }
      const [now] = line.snapshot().runs;
      line.dispose();
      // A lone run put back in line starts again within one reading, so only its start shows it.
      const untouched =
        now?.state === "running" &&
        now.id === id &&
        now.runningMs === clock.now &&
        signals.length === 0;
      if ((at.told.join() !== `${ruled(order) ?? ""}` || !untouched) && wrong.length < 3)
        wrong.push({ order, told: at.told, rule: ruled(order), now, signals });
    }
    expect(wrong).toEqual([]);
  });
});

const sampled: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0.72 },
  memory: {
    totalBytes: 48 * 1024 ** 3,
    freeBytes: 30 * 1024 ** 3,
    purgeableBytes: 0,
    fileBackedBytes: 0,
    memoryPressure: "normal",
  },
};
