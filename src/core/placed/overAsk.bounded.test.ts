import { join } from "node:path";
import type { LoadDemand, LoadOverAsk } from "@shared/load";
import type { ComputerResourcesView, ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine } from "./loadLine";
import {
  type MemoryStretch,
  nextMemoryStretch,
  nextProcessorWindow,
  overAsk,
  type ProcessorWindow,
} from "./overAsk";
import { OverAskNotice } from "./overAskNotice";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-17878's approved plan, with the captain's answers "Twice its ask" and "Memory, graphics
// and processors". Rule: a crewmate is told of its run exactly when the run held twice the
// memory it asked for, or 2, 4 or 8 times that, for a whole minute of readings, or averaged
// that many processors over five minutes; at most once a level, across restarts, only the
// highest of several at once, never inside twice its ask; and telling never signals, pauses
// or re-queues the run (docs/heavy-runs.md, "A run past its ask").
// Bounded checks: every order of six stretches of memory readings, every order of seven
// one-minute processor readings, and on the real line every order of four stretches; a
// stretch is four readings ten seconds apart of one kind below, a restart or a stretch of
// missing readings among them. Two stretches pass the minute, so six reach a level told, a
// restart and a level held again. Each check compares the reading a level was told at too.

const GIB = 1024 ** 3;
const run = "a6e8e1e1-dbb5-4011-91a1-3c13579224e0";
const TIMES = [1, 2, 4, 8];

function orders<T>(kinds: readonly T[], length: number): T[][] {
  let all: T[][] = [[]];
  for (let i = 0; i < length; i++)
    all = all.flatMap((order) => kinds.map((kind) => [...order, kind]));
  return all;
}

const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 48 * GIB,
    freeBytes: 30 * GIB,
    purgeableBytes: 0,
    fileBackedBytes: 0,
    memoryPressure: "normal",
  },
};

function view(runs: ComputerResourcesView["computers"][number]["load"]): ComputerResourcesView {
  return {
    computers: [
      {
        computerId: null,
        label: "Mac mini",
        reading: { status: "fresh", observation: reading, ageMs: 0 },
        ...(runs ? { load: runs } : {}),
      },
    ],
  };
}

/** A home that hears the line, and hears it again after a restart, from the names its lane kept. */
function home(demand: LoadDemand) {
  const kept = new Set<string>();
  const told: string[] = [];
  let readings = 0;
  const start = () =>
    new OverAskNotice({
      open: () => true,
      woken: (_task, once) => kept.has(once),
      steer: (_task, wake) => {
        if (wake.once) kept.add(wake.once);
        told.push(`${wake.facts.use.times} at reading ${readings}`);
      },
    });
  let notice = start();
  return {
    told,
    restart: () => {
      notice = start();
    },
    hear: (over: LoadOverAsk | undefined) => {
      readings += 1;
      notice.observe(
        view({
          status: "fresh",
          runs: [
            {
              id: run,
              taskId: "voice",
              demand,
              state: "running",
              ahead: 0,
              ...(over ? { overAsk: over } : {}),
            },
          ],
        }),
      );
    },
  };
}

/** The rule's own record: a level is told at the first reading that reaches it, and none under it after. */
function ruled() {
  const told: string[] = [];
  let highest = 0;
  return {
    told,
    reach: (times: number, reading: number) => {
      if (times <= highest) return;
      highest = times;
      told.push(`${times} at reading ${reading}`);
    },
  };
}

/** Collects the first few orders whose wakes are not the rule's, so a break names itself. */
function differences<T>(
  all: T[][],
  told: (order: T[]) => string[],
  rule: (order: T[]) => string[],
) {
  const wrong: { order: T[]; told: string[]; rule: string[] }[] = [];
  for (const order of all) {
    const got = told(order);
    const want = rule(order);
    if (got.join() !== want.join() && wrong.length < 3)
      wrong.push({ order, told: got, rule: want });
  }
  return wrong;
}

describe("a run over its memory ask", () => {
  // An ask of 2 GiB is over from 4 GiB. Readings come every 10 seconds, four to a stretch.
  const demand = { cpu: 4, memoryBytes: 2 * GIB };
  const STEP = 10_000;
  const HELD = { inside: 4 * GIB - 1, twice: 4 * GIB, eight: 16 * GIB, over: 40 * GIB };
  type Kind = keyof typeof HELD | "missing" | "restart";
  const kinds: Kind[] = ["inside", "twice", "eight", "over", "missing", "restart"];

  /** One entry a reading: the bytes held, "missing", or "restart" before the stretch's first reading. */
  const readings = (order: readonly Kind[]) =>
    order.flatMap((kind): (number | "missing" | "restart")[] =>
      kind === "restart" ? ["restart"] : Array(4).fill(kind === "missing" ? kind : HELD[kind]),
    );

  /** The rule worked out by looking back from each reading, never by the code's running count. */
  const rule = (order: readonly Kind[]): string[] => {
    const all = readings(order);
    const by = ruled();
    let reading = 0;
    all.forEach((now, at) => {
      if (now === "restart") return;
      reading += 1;
      const held = TIMES.filter((times) => {
        let over = 0;
        let next: number | "missing" | undefined;
        for (let back = at; back >= 0; back--) {
          const bytes = all[back];
          if (bytes === undefined || bytes === "restart") break;
          if (bytes !== "missing" && bytes < 4 * GIB * times) break;
          if (bytes !== "missing" && next !== undefined && next !== "missing") over += STEP;
          next = bytes;
        }
        return over >= 60_000;
      });
      by.reach(Math.max(0, ...held), reading);
    });
    return by.told;
  };

  const heard = (order: readonly Kind[]): string[] => {
    const at = home(demand);
    let clock = 0;
    let stretch: MemoryStretch | undefined;
    for (const one of readings(order)) {
      if (one === "restart") {
        stretch = undefined;
        at.restart();
        continue;
      }
      clock += STEP;
      const size = one === "missing" ? undefined : { residentBytes: GIB, heldBytes: one };
      stretch = nextMemoryStretch(stretch, demand, size, clock);
      at.hear(overAsk(demand, stretch, undefined));
    }
    return at.told;
  };

  it("tells its crewmate exactly when the rule says, over all 46,656 orders", () => {
    const all = orders(kinds, 6);
    expect(all).toHaveLength(46_656);
    expect(differences(all, heard, rule)).toEqual([]);
  });

  it("counts no time across a gap longer than a reading stays fresh, such as a sleep", () => {
    const size = { residentBytes: 5 * GIB };
    const before = nextMemoryStretch(undefined, demand, size, 0);
    const after = nextMemoryStretch(before, demand, size, 3_600_000);
    expect(overAsk(demand, after, undefined)).toBeUndefined();
    expect(after?.overMs[0]).toBe(0);
  });

  it("counts no time on either side of a reading that could not measure the run", () => {
    const size = { residentBytes: 5 * GIB };
    let stretch: MemoryStretch | undefined;
    for (let at = 0; at <= 600_000; at += 4_000) {
      stretch = nextMemoryStretch(stretch, demand, size, at);
      stretch = nextMemoryStretch(stretch, demand, undefined, at + 2_000);
    }
    expect(stretch?.overMs[0]).toBe(0);
    expect(overAsk(demand, stretch, undefined)).toBeUndefined();
  });

  it("is told on the real line without a signal, a pause or a new place, over all 625 orders", async () => {
    const all = orders<Exclude<Kind, "restart">>(
      ["inside", "twice", "eight", "over", "missing"],
      4,
    );
    expect(all).toHaveLength(625);
    const wrong: unknown[] = [];
    for (const order of all) {
      const line = await started(demand);
      const at = home(demand);
      for (const one of readings(order)) {
        line.read(one === "missing" || one === "restart" ? undefined : one, STEP);
        at.hear(line.now()?.overAsk);
      }
      const now = line.now();
      const told = at.told;
      const untouched = now?.state === "running" && now.id === line.id && line.signals.length === 0;
      if ((told.join() !== rule(order).join() || !untouched) && wrong.length < 3)
        wrong.push({ order, told, rule: rule(order), now, signals: line.signals });
      line.dispose();
    }
    expect(wrong).toEqual([]);
  });
});

describe("a run over its processor ask", () => {
  // An ask of 2 is over from an average of 4. Readings come each minute.
  const demand = { cpu: 2, memoryBytes: GIB };
  const MINUTE = 60_000;
  const BUSY = { inside: 3, twice: 4, eight: 16 };
  type Kind = keyof typeof BUSY | "missing" | "restart";
  const kinds: Kind[] = ["inside", "twice", "eight", "missing", "restart"];

  /** The rule from the run's own total: what it spent since the newest reading five minutes old. */
  const rule = (order: readonly Kind[]): string[] => {
    const by = ruled();
    let seen: { at: number; total: number }[] = [{ at: 0, total: 0 }];
    let total = 0;
    order.forEach((kind, index) => {
      const at = (index + 1) * MINUTE;
      total += (kind in BUSY ? BUSY[kind as keyof typeof BUSY] : 3) * MINUTE;
      if (kind === "missing") return;
      seen = kind === "restart" ? [{ at, total }] : [...seen, { at, total }];
      const from = seen.filter((one) => at - one.at >= 5 * MINUTE).at(-1);
      if (!from) return;
      const average = (total - from.total) / (at - from.at);
      by.reach(Math.max(0, ...TIMES.filter((times) => average >= 4 * times)), index + 1);
    });
    return by.told;
  };

  const heard = (order: readonly Kind[]): string[] => {
    const at = home(demand);
    let cpuMs = 7_000;
    const rows = (): ProcessReading[] => [{ ...program(GIB), cpuMs }];
    let window: ProcessorWindow | undefined = nextProcessorWindow(undefined, rows(), 0);
    order.forEach((kind, index) => {
      cpuMs += (kind in BUSY ? BUSY[kind as keyof typeof BUSY] : 3) * MINUTE;
      const clock = (index + 1) * MINUTE;
      if (kind === "restart") {
        window = undefined;
        at.restart();
      }
      window = nextProcessorWindow(window, kind === "missing" ? [] : rows(), clock);
      at.hear(overAsk(demand, undefined, window));
    });
    return at.told;
  };

  it("tells its crewmate exactly when the rule says, over all 78,125 orders", () => {
    const all = orders(kinds, 7);
    expect(all).toHaveLength(78_125);
    expect(differences(all, heard, rule)).toEqual([]);
  });

  it("needs at least 2 more processors than a small ask, not only twice it", () => {
    const small = { cpu: 0.5, memoryBytes: GIB };
    const over = (cpuMs: number) =>
      overAsk(small, undefined, {
        cpu: new Map(),
        sums: [
          { at: 0, spentMs: 0 },
          { at: 5 * MINUTE, spentMs: cpuMs },
        ],
      });
    expect(over(2.4 * 5 * MINUTE)).toBeUndefined();
    expect(over(2.5 * 5 * MINUTE)?.processors).toEqual({
      times: 1,
      used: 2.5,
      overMs: 5 * MINUTE,
    });
  });
});

const GROUP = 5102;
/** A recorded Mac row, its footprint set to what the kernel says it holds. */
function program(footprintBytes: number): ProcessReading {
  const row = processesFromPs(
    `  ${GROUP}  4301  ${GROUP} 0:07.00  1048576 Tue Nov  3 21:25:10 2026\n`,
  )?.[0];
  if (!row) throw new Error("The recorded row reads.");
  return { ...row, footprintBytes };
}

const open: LoadLine[] = [];
const dir = scratchDir("over-ask-line-");
afterEach(() => {
  for (const line of open.splice(0)) line.dispose();
});

let lines = 0;
/** One run admitted on a real line, its table read at each step. */
async function started(demand: LoadDemand) {
  const clock = { now: 0 };
  let rows = [program(GIB)];
  const signals: string[] = [];
  const line = new LoadLine({
    stateFile: join(dir, String(lines++), "holds.json"),
    now: () => clock.now,
    wallClock: () => clock.now,
    processes: async () => rows,
    groupExists: () => true,
    stopGroup: (_group, signal) => signals.push(signal),
  });
  open.push(line);
  line.observe(reading, rows);
  const claimed = await line.forTask("voice").claim({ pid: GROUP, demand });
  if (claimed.state !== "running") throw new Error("The run starts at its first claim.");
  return {
    id: claimed.id,
    signals,
    now: () => line.snapshot().runs[0],
    read: (heldBytes: number | undefined, step: number) => {
      clock.now += step;
      if (heldBytes !== undefined) rows = [program(heldBytes)];
      line.observe(reading, heldBytes === undefined ? null : rows);
    },
    dispose: () => line.dispose(),
  };
}
