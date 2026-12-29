import { join } from "node:path";
import { loadSnapshotSchema } from "@shared/load";
import {
  type ComputerResourcesView,
  panelComputerResources,
  type ResourceObservation,
  resourceObservationSchema,
  taskResourceWords,
} from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TypedWake } from "../orchestrator/wakes";
import { InboxStore } from "../storage/inboxStore";
import type { GraphicsReading } from "./graphicsReader";
import { GraphicsRunNotice } from "./graphicsRunNotice";
import { LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs, processResources } from "./processResources";
import { ResourcePressure } from "./resourcePressure";
import { ResourceSampler } from "./resourceSampler";

// INF-17878's approved plan: "The computer's meters show graphics beside processor, memory and
// disk, and a task's Use line shows its share", and "a computer that does not answer shows no
// figure, never 0". Fixture: the voice run that lagged a Mac for the person at it, its chip 97%
// busy and its processors 72% idle (SCR-3109), beside the window server's own drawing.
const GIB = 1024 ** 3;
const GROUP = 5102;

/** The voice run's wrapper and program, and the window server, as ps lists them. */
function table(graphics: { voice: number; windows: number } | undefined): ProcessReading[] {
  const rows = processesFromPs(`  ${GROUP}  4301  ${GROUP} 0:00.03  3100 Thu Dec 24 22:15:10 2026
  5110  ${GROUP}  ${GROUP} 0:07.00  4823449 Thu Dec 24 22:15:11 2026
   199     1   199 90:12.11  310240 Tue Nov  3 21:25:10 2026
`);
  if (!rows) throw new Error("The recorded rows read.");
  if (!graphics) return rows;
  const ms = new Map([
    [5110, graphics.voice],
    [199, graphics.windows],
  ]);
  return rows.map((row) => ({ ...row, graphicsMs: ms.get(row.pid) ?? 0 }));
}

const owners = new Map([
  [GROUP, "voice"],
  [5110, "voice"],
]);
/** Two readings two seconds apart, in which the voice program used the chip for `voice` ms. */
function shares(voice: number) {
  const read = processResources(
    table({ voice: 60_000, windows: 785_000 }),
    table({ voice: 60_000 + voice, windows: 785_080 }),
    owners,
    2_000,
  );
  if (read.status !== "sampled") throw new Error("Both tables read.");
  return read;
}

const reading: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0.72 },
  memory: {
    totalBytes: 48 * GIB,
    freeBytes: 30 * GIB,
    purgeableBytes: 0,
    fileBackedBytes: 0,
    memoryPressure: "normal",
  },
};

describe("a task's share of the graphics chip", () => {
  it("is what its programs used of it, in its Use line", () => {
    const read = shares(1_860);
    expect(read.tasks[0]?.graphicsFraction).toBeCloseTo(0.93);
    expect(read.other.graphicsFraction).toBeCloseTo(0.04);
    expect(taskResourceWords(read.tasks[0] ?? read.other)).toContain(
      " · 93% of the graphics chip · 2 processes",
    );
  });

  it("is never more than the whole chip, nor less than none after a program closes its connection", () => {
    expect(shares(2_300).tasks[0]?.graphicsFraction).toBe(1);
    expect(shares(-60_000).tasks[0]?.graphicsFraction).toBe(0);
  });

  it("is absent, never 0, where the chip does not answer in either reading", () => {
    const read = [
      processResources(table(undefined), table(undefined), owners, 2_000),
      processResources(table(undefined), table({ voice: 9, windows: 9 }), owners, 2_000),
    ];
    for (const one of read) {
      if (one.status !== "sampled" || !one.tasks[0]) throw new Error("Both tables read.");
      expect(one.tasks[0]).not.toHaveProperty("graphicsFraction");
      expect(taskResourceWords(one.tasks[0])).not.toContain("graphics");
    }
  });

  // The plan leaves the memory warning as it was: "Untouched: who starts when, the memory
  // warning's numbers".
  it("stays out of a memory warning", () => {
    const wakes: TypedWake[] = [];
    const lines: string[] = [];
    let clock = 0;
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      notify: (wake) => wakes.push(wake),
      activity: ({ text }) => lines.push(text),
      now: () => clock,
    });
    const processes = shares(1_860);
    for (; clock <= 300_000; clock += 2_000)
      pressure.observe(
        view({
          ...reading,
          memory: { ...reading.memory, memoryPressure: "critical" },
          processes,
        }),
      );
    expect(wakes.length).toBeGreaterThan(0);
    expect(JSON.stringify(wakes)).toContain('"cpuCores"');
    expect(JSON.stringify(wakes)).not.toContain("graphics");
    expect(lines.join()).not.toContain("graphics");
  });
});

function view(
  observation: Extract<ResourceObservation, { status: "sampled" }>,
  load?: ComputerResourcesView["computers"][number]["load"],
): ComputerResourcesView {
  return {
    computers: [
      {
        computerId: "macbook",
        label: "MacBook Pro",
        reading: { status: "fresh", observation, ageMs: 0 },
        ...(load ? { load } : {}),
      },
    ],
  };
}

describe("a computer's graphics use", () => {
  const sampled = async (read?: () => Promise<GraphicsReading>) => {
    let clock = 0;
    let tick = 0;
    const observation = await new ResourceSampler({
      memory: () => reading.memory,
      cpus: () => {
        tick += 1;
        const times = { user: 28 * tick, nice: 0, sys: 0, idle: 72 * tick, irq: 0 };
        return [{ model: "Apple M4 Pro", speed: 24, times }];
      },
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
      ...(read ? { graphics: { read, dispose: () => {} } } : {}),
    }).read();
    const sent = resourceObservationSchema.parse(observation);
    if (sent.status !== "sampled") throw new Error("The computer answers.");
    const [computer] = panelComputerResources(view(sent)).computers;
    if (computer?.reading.status !== "fresh") throw new Error("The reading is fresh.");
    return computer.reading.observation;
  };

  it("reaches a panel's meters beside processor and memory, 0 included", async () => {
    expect(await sampled(async () => ({ busy: 0.97 }))).toMatchObject({
      cpu: { idleFraction: 0.72 },
      graphics: { busyFraction: 0.97 },
      memory: { totalBytes: 48 * GIB },
    });
    expect((await sampled(async () => ({ busy: 0 }))).graphics).toEqual({ busyFraction: 0 });
  });

  it("is absent, never 0, where the chip does not answer, and costs the rest of the reading nothing", async () => {
    const failed = async () => {
      throw new Error("The driver refused.");
    };
    for (const read of [undefined, async () => ({}), failed])
      expect(await sampled(read)).not.toHaveProperty("graphics");
  });
});

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

/** What a stretch of readings finds beside the voice run; `apart` is the milliseconds between two. */
type Readings = { extra?: ProcessReading[]; busyFraction?: number; apart?: number };

/** The voice run on the real line of a computer in the state given, two seconds to a reading, and a home hearing it. */
async function lagging(state: { busyFraction?: number; someoneUsing?: boolean }) {
  const clock = { now: 0 };
  let voice = 60_000;
  let rows = table({ voice, windows: 785_000 });
  const line = new LoadLine({
    stateFile: join(scratchDir("graphics-use-"), "holds.json"),
    now: () => clock.now,
    wallClock: () => clock.now,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  line.observe(reading, rows);
  const { id } = await line
    .forTask("voice")
    .claim({ pid: GROUP, demand: { cpu: 4, memoryBytes: 9_000 * 1024 ** 2 } });
  const db = freshDatabase();
  const wakes: TypedWake[] = [];
  const start = () => {
    const inbox = new InboxStore(db);
    return new GraphicsRunNotice({
      open: () => true,
      woken: (_task, once) => inbox.woken("voice", once),
      steer: (_task, wake) => {
        inbox.enqueueWake("voice", wake, "scheduled", "voice");
        wakes.push(wake);
      },
    });
  };
  let notice = start();
  return {
    id,
    line,
    wakes,
    restartHome: () => {
      notice = start();
    },
    read: (
      seconds: number,
      { extra = [], busyFraction = state.busyFraction ?? 0.97, apart = 2_000 }: Readings = {},
    ) => {
      const observation = {
        ...reading,
        graphics: { busyFraction },
        someoneUsing: state.someoneUsing ?? true,
      };
      for (let at = 0; at < seconds; at += 2) {
        clock.now += apart;
        voice += 1_860;
        rows = [...table({ voice, windows: 785_000 }), ...extra];
        line.observe(observation, rows);
        notice.observe(view(observation, { status: "fresh", ...line.snapshot() }));
      }
    },
  };
}

describe("a heavy run that fills the graphics chip of a computer someone uses", () => {
  it("wakes its crewmate once, after a whole minute, and not again after the home restarts", async () => {
    const f = await lagging({});
    f.read(60);
    expect(f.wakes).toEqual([]);
    f.read(2);
    expect(f.wakes).toEqual([
      {
        once: `heavy-run-graphics:macbook:${f.id}`,
        facts: {
          kind: "heavy-run-graphics",
          label: "MacBook Pro",
          hold: f.id,
          busyFraction: expect.closeTo(0.97),
          runPart: expect.closeTo(0.93 / 0.97),
          overMs: 60_000,
        },
      },
    ]);
    f.read(300);
    f.restartHome();
    f.read(300);
    expect(f.wakes).toHaveLength(1);
  });

  // Independent review of INF-17900: over readings 2,001 ms apart, a minute at 100% after a few
  // at 97% divided to 1.0000000000000002, and a home refuses a row that says more than the whole.
  it("says no more than the whole chip, so a home can read the row", async () => {
    const f = await lagging({});
    f.read(10, { apart: 2_001 });
    for (let at = 0; at < 80; at += 2) {
      f.read(2, { busyFraction: 1, apart: 2_001 });
      expect(loadSnapshotSchema.safeParse(f.line.snapshot()).error).toBeUndefined();
    }
    expect(f.line.snapshot().runs[0]?.fillsGraphics?.busyFraction).toBe(1);
  });

  it("wakes no one while nobody is there", async () => {
    const f = await lagging({ someoneUsing: false });
    f.read(600);
    expect(f.wakes).toEqual([]);
  });

  // The plan: "The ask, the line's order and admission stay as they are".
  it("leaves what the line answers a waiting run as it was with the chip at rest", async () => {
    const answers = await Promise.all(
      [0.97, 0].map(async (busyFraction) => {
        const f = await lagging({ busyFraction });
        const other = processesFromPs(
          "  6203  4301  6203 0:00.03  3100 Thu Dec 24 22:16:10 2026\n",
        );
        f.read(120, { extra: other ?? [] });
        const { id: _id, ...second } = await f.line
          .forTask("other")
          .claim({ pid: 6203, demand: { cpu: 1, memoryBytes: 40 * GIB } });
        return { second, wakes: f.wakes.length };
      }),
    );
    expect(answers[0]?.second).toMatchObject({ state: "waiting" });
    expect(answers[0]?.second).toEqual(answers[1]?.second);
    expect(answers.map(({ wakes }) => wakes)).toEqual([1, 0]);
  });
});
