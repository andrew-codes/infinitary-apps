import { feedLineFrom } from "@shared/feed";
import { inLanguage } from "@shared/i18n/current";
import type { ComputerResourcesView } from "@shared/resources";
import { describe, expect, it } from "vitest";
import day from "../../../tests/fixtures/memory-warnings/mac-mini-day.json";
import { renderWake, type TypedWake } from "../orchestrator/wakes";
import {
  MEMORY_CRITICAL_HOLD_MS,
  MEMORY_WARNING_HOLD_MS,
  type PressureLeftover,
  ResourcePressure,
} from "./resourcePressure";

const TASK_SHARES = [{ taskId: "task", processCount: 1, residentBytes: 45040 * 1024 }];

// INF-1621's recorded Mac reading; INF-3497 finding 5 keeps already-seen
// facts quiet even when a normal reading intervenes.
const view = (
  pressure: "normal" | "warning" | "critical",
  sequence: number,
  tasks: {
    taskId: string;
    processCount: number;
    residentBytes: number;
    cpuCores?: number;
  }[] = TASK_SHARES,
  label = "This computer",
  other: { processCount: number; residentBytes: number; cpuCores?: number } = {
    processCount: 0,
    residentBytes: 0,
  },
): ComputerResourcesView => ({
  computers: [
    {
      computerId: null,
      label,
      reading: {
        status: "fresh",
        ageMs: 0,
        observation: {
          epoch: "bd170962-0ab2-41e5-a1f7-fd7f9bb5ef56",
          sequence,
          status: "sampled",
          sampleMs: 250,
          cpu: { logicalCpus: 14, idleFraction: 0.8 },
          memory: {
            totalBytes: 24 * 1024 ** 3,
            freeBytes: 15979 * 16384,
            memoryPressure: pressure,
          },
          processes: {
            status: "sampled",
            processCount: 1,
            tasks,
            other,
          },
        },
      },
    },
  ],
});

/**
 * INF-8213: a warning opens only once pressure has held, so a test that wants
 * one open reads the same level at the start of a stretch and again once it
 * has held. Critical holds for its own shorter time.
 */
function hold(
  pressure: ResourcePressure,
  clock: { now: number },
  reading: () => ComputerResourcesView,
  level: "warning" | "critical" = "warning",
): void {
  pressure.observe(reading());
  clock.now += level === "critical" ? MEMORY_CRITICAL_HOLD_MS : MEMORY_WARNING_HOLD_MS;
  pressure.observe(reading());
}

describe("accepted load plan pressure notification", () => {
  it("deduplicates unchanged pressure, keeps unknown distinct from normal, and includes task shares", () => {
    const wakes: TypedWake[] = [];
    const activity: string[] = [];
    const clock = { now: Date.parse("2026-11-13T13:00:00.000Z") };
    const pressure = new ResourcePressure({
      taskKey: () => "INF-1629",
      now: () => clock.now,
      notify: (wake) => wakes.push(wake),
      activity: (fact) => {
        activity.push(fact.text);
        // Keep the published event additive: existing note, optional warning tone.
        expect(feedLineFrom({ type: "firstmate_note", text: fact.text, tone: "warn" })).toEqual({
          kind: "warn",
          text: fact.text,
        });
        expect(feedLineFrom({ type: "firstmate_note", text: fact.text })).toEqual({
          kind: "info",
          text: fact.text,
        });
      },
    });
    pressure.observe(view("warning", 1));
    clock.now += MEMORY_WARNING_HOLD_MS / 2;
    pressure.observe(view("warning", 2));
    pressure.observe({
      computers: [
        {
          computerId: null,
          label: "This computer",
          reading: { status: "unknown", reason: "timeout" },
        },
      ],
    });
    clock.now += MEMORY_WARNING_HOLD_MS / 2;
    pressure.observe(view("warning", 3));
    pressure.observe(view("warning", 4));
    expect(wakes).toHaveLength(1);
    expect(activity).toEqual([
      "This computer · Memory pressure warning · INF-1629: Processor use unavailable · 44.0 MB resident · 1 process",
    ]);
    expect(renderWake(wakes[0]!)).toContain("Nothing was killed, paused or slowed");
    expect(wakes[0]?.facts).toMatchObject({
      kind: "resource-pressure",
      tasks: [{ taskId: "task", key: "INF-1629", residentBytes: 45040 * 1024 }],
    });
    pressure.observe(view("critical", 5));
    clock.now += MEMORY_CRITICAL_HOLD_MS;
    pressure.observe(view("critical", 6));
    pressure.observe(view("normal", 7));
    pressure.observe(view("warning", 8));
    expect(wakes).toHaveLength(2);
    expect(new Set(wakes.map((wake) => wake.once)).size).toBe(2);
  });
});

// INF-2299 finding 5: four warnings wrote 44 feed lines, a heading and one row
// per task, most of them using nothing. A warning is one line naming the
// computer and the task holding the most memory; the wake keeps every share.
describe("a memory warning in the feed", () => {
  // The Mac mini's 11:32 PM warning from that audit, as the feed showed it.
  const MB = 1024 ** 2;
  const shares = [
    ["INF-2245", 0.01, 225.7, 22],
    ["INF-2131", 0, 159.4, 1],
    ["INF-2025", 0.14, 833.8, 30],
    ["INF-2157", 0, 154.0, 1],
    ["INF-2271", 0, 9.1, 7],
    ["INF-2275", 0, 8.1, 7],
    ["INF-1706", 0, 10.0, 7],
  ].map(([taskId, cpuCores, mb, processCount]) => ({
    taskId: taskId as string,
    cpuCores: cpuCores as number,
    residentBytes: Math.round((mb as number) * MB),
    processCount: processCount as number,
  }));

  it("writes one line naming the computer and the task using the most memory", () => {
    const wakes: TypedWake[] = [];
    const activity: string[] = [];
    const clock = { now: 0 };
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: (wake) => wakes.push(wake),
      activity: (fact) => activity.push(fact.text),
    });
    hold(pressure, clock, () => view("warning", 1, shares, "Kun's Mac mini"));
    expect(activity).toEqual([
      "Kun's Mac mini · Memory pressure warning · INF-2025 uses the most of 7 tasks: 0.14 processors · 833.8 MB resident · 30 processes",
    ]);
    expect(wakes[0]?.facts).toMatchObject({ kind: "resource-pressure" });
    expect(wakes[0]?.facts).toHaveProperty("tasks.length", shares.length);
  });

  // INF-17878's plan: SCR-3109 held 36 GB on a Mac while its resident memory read 4.6 GB, so
  // the warning named a smaller task.
  it("ranks and words a task by the memory it holds where that was read", () => {
    const wakes: TypedWake[] = [];
    const activity: string[] = [];
    const clock = { now: 0 };
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: (wake) => wakes.push(wake),
      activity: (fact) => activity.push(fact.text),
    });
    const held = [
      { taskId: "INF-2025", cpuCores: 0.5, residentBytes: 9 * 1024 * MB, processCount: 30 },
      {
        taskId: "SCR-3109",
        cpuCores: 1.5,
        residentBytes: Math.round(4.6 * 1024 * MB),
        heldBytes: 36 * 1024 * MB,
        processCount: 3,
      },
    ];
    hold(pressure, clock, () => view("warning", 1, held, "Kun's Mac mini"));
    expect(activity).toEqual([
      "Kun's Mac mini · Memory pressure warning · SCR-3109 uses the most of 2 tasks: 1.50 processors · 36.00 GB memory · 3 processes",
    ]);
    expect(wakes[0]?.facts).toMatchObject({
      tasks: [{ taskId: "INF-2025" }, { taskId: "SCR-3109", heldBytes: 36 * 1024 * MB }],
    });
  });

  // INF-3060 finding 6: a warning named HEAD-11, holding 268 MB and almost
  // no processor, while the pressure came from outside the crew. The outside
  // share is a reading of the Mac mini's own processes at the time of the fix.
  it("names the programs outside the tasks when they hold more than any task", () => {
    const activity: string[] = [];
    const clock = { now: 0 };
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: () => {},
      activity: (fact) => activity.push(fact.text),
    });
    const idle = [
      { taskId: "HEAD-11", cpuCores: 0.04, residentBytes: Math.round(268 * MB), processCount: 9 },
      { taskId: "INF-3060", cpuCores: 0, residentBytes: Math.round(141.2 * MB), processCount: 4 },
    ];
    const outside = { processCount: 977, residentBytes: Math.round(39685.3 * MB), cpuCores: 1.62 };
    hold(pressure, clock, () => view("warning", 1, idle, "Kun's Mac mini", outside));
    expect(activity).toEqual([
      "Kun's Mac mini · Memory pressure warning · Programs not linked to open tasks use the most: 1.62 processors · 38.76 GB resident · 977 processes",
    ]);
  });

  // The line is saved as English text alone (docs/i18n.md, "Saved facts"), so a
  // home that speaks German must not put German figures inside it.
  it("keeps the whole line English on a home that speaks another language", () => {
    const activity: string[] = [];
    const clock = { now: 0 };
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: () => {},
      activity: (fact) => activity.push(fact.text),
    });
    const task = { taskId: "INF-3060", cpuCores: 0.14, residentBytes: 834 * MB, processCount: 30 };
    inLanguage("de", () =>
      hold(pressure, clock, () => view("warning", 1, [task], "Kun's Mac mini")),
    );
    expect(activity).toEqual([
      "Kun's Mac mini · Memory pressure warning · INF-3060: 0.14 processors · 834.0 MB resident · 30 processes",
    ]);
  });

  it("says task use is unavailable when no processes were sampled", () => {
    const activity: string[] = [];
    const clock = { now: 0 };
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: () => {},
      activity: (fact) => activity.push(fact.text),
    });
    const unsampled = () => {
      const critical = view("critical", 1);
      const reading = critical.computers[0]?.reading;
      if (reading?.status === "fresh")
        delete (reading.observation as { processes?: unknown }).processes;
      return critical;
    };
    hold(pressure, clock, unsampled, "critical");
    expect(activity).toEqual(["This computer · Memory pressure critical · Task use unavailable"]);
  });
});

// INF-4182's plan: a memory warning is one thing with an ID - the computer and
// when it began - told once until the computer stays clear for 30 minutes.
describe("a memory warning told once", () => {
  const MINUTE = 60_000;
  const leftover: PressureLeftover = {
    id: "task-event:closed:1",
    taskId: "closed",
    key: "INF-1629",
    report: {
      stops: [{ label: "scratch machine", outcome: "failed", exitCode: 1 }],
      programs: [{ pid: 4118, name: "sleep", outcome: "survived" }],
      holders: "checked",
    },
  };

  /** A stand-in inbox that queues each once-name a single time, as the durable one does. */
  function inbox() {
    const names: string[] = [];
    return {
      names,
      heard: (prefix: string) => names.filter((name) => name.startsWith(prefix)),
      queue: (wake: TypedWake) => {
        if (wake.once !== undefined && names.includes(wake.once)) return null;
        if (wake.once !== undefined) names.push(wake.once);
        return names.length;
      },
    };
  }

  function watcher(
    options: {
      leftovers?: () => PressureLeftover[];
      store?: ReturnType<typeof inbox>;
      start?: number;
    } = {},
  ) {
    const store = options.store ?? inbox();
    const clock = { now: options.start ?? Date.parse("2026-11-13T13:00:00.000Z") };
    const wakes: TypedWake[] = [];
    const activity: { text: string; pressure: string }[] = [];
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      leftovers: options.leftovers,
      now: () => clock.now,
      heard: store.heard,
      notify: (wake) => {
        const queued = store.queue(wake);
        if (queued !== null) wakes.push(wake);
        return queued;
      },
      activity: (fact) => activity.push({ text: fact.text, pressure: fact.pressure }),
    });
    return { pressure, clock, wakes, activity, store };
  }

  // The Mac mini on Nov 13 (INF-4165's evidence, read by INF-4182): 53
  // notices, 49 of them only for a newly seen task, while its level went
  // back to normal at least 41 times. A warning that ends only after 30
  // minutes clear was told 6 times that day; with the old rule it was 53.
  // Waiting 2 minutes of held pressure (INF-8213) tells 3, beginning at
  // 1:27 PM, 3:41 PM and 8:41 PM Pacific, worked out by hand from the rows:
  // the last opens on the warning rows at 8:41:22 PM and 8:44:23 PM.
  it("tells the same warning once through a day of real readings", () => {
    const { pressure, clock, wakes, activity } = watcher();
    let sequence = 0;
    for (const [at, level, taskIds] of day.readings as [
      string,
      "normal" | "warning" | "critical",
      string[]?,
    ][]) {
      clock.now = Date.parse(at);
      const tasks = (taskIds ?? ["task"]).map((taskId) => ({ ...TASK_SHARES[0]!, taskId }));
      pressure.observe(view(level, ++sequence, tasks, "Mac mini"));
    }
    const begun = wakes.filter((wake) => wake.facts.kind === "resource-pressure");
    const ended = wakes.filter((wake) => wake.facts.kind === "memory-warning-ended");
    expect(
      begun.map((wake) =>
        new Date((wake.facts as { warning: { since: string } }).warning.since).toLocaleTimeString(
          "en-US",
          { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" },
        ),
      ),
    ).toEqual(["1:27 PM", "3:41 PM", "8:41 PM"]);
    // Each of them ended before the day did.
    expect(ended).toHaveLength(3);
    expect(begun.map((wake) => wake.once)).toEqual(
      begun.map((wake) => (wake.facts as { warning: { id: string } }).warning.id),
    );
    expect(activity).toHaveLength(begun.length + ended.length);
  });

  it("names recorded leftovers in its one notice and stays quiet on new tasks, leftovers and flips", () => {
    let leftovers: PressureLeftover[] = [leftover];
    const { pressure, clock, wakes, activity } = watcher({ leftovers: () => leftovers });
    const began = clock.now;
    hold(pressure, clock, () => view("warning", 1));
    expect(activity.map((line) => line.text)).toEqual([
      'This computer · Memory pressure warning · Leftovers recorded at close: INF-1629: stop "scratch machine" failed, sleep survived · Current use unknown',
    ]);
    expect(wakes[0]).toMatchObject({
      facts: { recordedLeftovers: [leftover], leftoverUse: "unknown" },
      once: `memory-warning:home:${began}`,
    });
    expect(renderWake(wakes[0]!)).toContain(`This is memory warning memory-warning:home:${began}`);
    leftovers = [leftover, { ...leftover, id: "task-event:closed:2" }];
    clock.now += 10 * MINUTE;
    pressure.observe(view("warning", 2, [...TASK_SHARES, { ...TASK_SHARES[0]!, taskId: "new" }]));
    pressure.observe(view("normal", 3));
    pressure.observe(view("warning", 4));
    pressure.observe({
      computers: [
        {
          computerId: null,
          label: "This computer",
          reading: { status: "unknown", reason: "timeout" },
        },
      ],
    });
    clock.now += 40 * MINUTE;
    pressure.observe({ computers: [] });
    expect(wakes).toHaveLength(1);
    expect(activity).toHaveLength(1);
  });

  it("tells a first turn to critical once more under the same ID", () => {
    const { pressure, clock, wakes, activity } = watcher();
    const id = `memory-warning:home:${clock.now}`;
    hold(pressure, clock, () => view("warning", 1));
    clock.now += MINUTE;
    pressure.observe(view("critical", 2));
    pressure.observe(view("warning", 3));
    clock.now += MEMORY_CRITICAL_HOLD_MS - 1;
    pressure.observe(view("critical", 4));
    // A critical spike shorter than its hold re-tells nothing.
    expect(wakes.map((wake) => wake.once)).toEqual([id]);
    clock.now += 1;
    pressure.observe(view("critical", 5));
    pressure.observe(view("critical", 6));
    expect(wakes.map((wake) => wake.once)).toEqual([id, `${id}:critical`]);
    expect(wakes[1]?.facts).toMatchObject({ pressure: "critical", warning: { id } });
    expect(activity.map((line) => line.pressure)).toEqual(["warning", "critical"]);
  });

  it("ends a warning once the computer reads normal after 30 minutes clear, then tells a new one", () => {
    const { pressure, clock, wakes, activity } = watcher();
    const began = clock.now;
    hold(pressure, clock, () => view("warning", 1));
    clock.now += 29 * MINUTE;
    pressure.observe(view("normal", 2));
    expect(wakes).toHaveLength(1);
    clock.now += MINUTE;
    pressure.observe(view("normal", 3));
    pressure.observe(view("normal", 4));
    expect(wakes).toHaveLength(2);
    expect(wakes[1]).toMatchObject({
      facts: {
        kind: "memory-warning-ended",
        warning: { id: `memory-warning:home:${began}` },
        clearMinutes: 30,
      },
      once: `memory-clear:home:${began}`,
    });
    expect(renderWake(wakes[1]!)).toContain("Show no card for this.");
    expect(activity[1]).toEqual({
      text: "This computer · Memory warning ended · Normal for 30 minutes",
      pressure: "normal",
    });
    clock.now += MINUTE;
    const again = clock.now;
    hold(pressure, clock, () => view("warning", 5));
    expect(wakes[2]?.once).toBe(`memory-warning:home:${again}`);
  });

  it("keeps computers apart", () => {
    const { pressure, clock, wakes } = watcher();
    const remote = () => {
      const reading = view("warning", 1);
      return {
        computers: reading.computers.map((computer) => ({ ...computer, computerId: "work" })),
      };
    };
    pressure.observe(view("warning", 1));
    clock.now += MEMORY_WARNING_HOLD_MS / 2;
    pressure.observe(remote());
    clock.now += MEMORY_WARNING_HOLD_MS / 2;
    pressure.observe(view("warning", 2));
    expect(wakes).toHaveLength(1);
    clock.now += MEMORY_WARNING_HOLD_MS / 2;
    pressure.observe(remote());
    expect(wakes.map((wake) => wake.facts)).toMatchObject([
      { computerId: null },
      { computerId: "work" },
    ]);
  });

  it("tells nothing again after a restart, and counts the clear time from the restart", () => {
    const store = inbox();
    const first = watcher({ store });
    hold(first.pressure, first.clock, () => view("warning", 1));
    first.clock.now += MINUTE;
    hold(first.pressure, first.clock, () => view("critical", 2), "critical");
    expect(first.wakes).toHaveLength(2);
    // The restarted app reads its open warning back when it starts, an hour on.
    const second = watcher({ store, start: first.clock.now + 60 * MINUTE });
    second.pressure.observe(view("warning", 1));
    second.pressure.observe(view("critical", 2));
    second.clock.now += 20 * MINUTE;
    second.pressure.observe(view("normal", 3));
    expect(second.wakes).toHaveLength(0);
    second.clock.now += 10 * MINUTE;
    second.pressure.observe(view("normal", 4));
    expect(second.wakes.map((wake) => wake.facts.kind)).toEqual(["memory-warning-ended"]);
    expect(second.activity).toHaveLength(1);
  });

  it("writes no Activity line when its wake was already queued", () => {
    const store = inbox();
    const { pressure, clock, activity } = watcher({ store });
    store.names.push(`memory-warning:home:${clock.now}`);
    hold(pressure, clock, () => view("warning", 1));
    expect(activity).toHaveLength(0);
  });
});

// INF-8213's plan, with the captain's answers "2 minutes" and "After 1 minute
// of critical": a warning opens only once warning or critical readings hold
// with no normal reading between.
describe("a memory warning waits for sustained pressure", () => {
  const SECOND = 1000;
  const START = Date.parse("2026-12-01T23:34:00.000Z");
  const stale: ComputerResourcesView = {
    computers: [
      {
        computerId: null,
        label: "This computer",
        reading: { status: "unknown", reason: "timeout" },
      },
    ],
  };

  function watcher() {
    const clock = { now: START };
    const wakes: TypedWake[] = [];
    const activity: string[] = [];
    const pressure = new ResourcePressure({
      taskKey: (id) => id,
      now: () => clock.now,
      notify: (wake) => wakes.push(wake),
      activity: (fact) => activity.push(fact.text),
    });
    return { pressure, clock, wakes, activity };
  }

  it("tells nothing for a 20-second burst of warning readings on the 2-second feed", () => {
    const { pressure, clock, wakes, activity } = watcher();
    for (let sequence = 1; sequence <= 10; sequence++) {
      pressure.observe(view("warning", sequence));
      clock.now += 2 * SECOND;
    }
    pressure.observe(view("normal", 11));
    clock.now += 10 * 60 * SECOND;
    pressure.observe(view("warning", 12));
    expect(wakes).toEqual([]);
    expect(activity).toEqual([]);
  });

  it("starts the stretch over at a normal reading, and lets stale readings neither end nor extend it", () => {
    const { pressure, clock, wakes } = watcher();
    pressure.observe(view("warning", 1));
    clock.now += 119 * SECOND;
    pressure.observe(view("normal", 2));
    const restarted = clock.now + SECOND;
    clock.now = restarted;
    pressure.observe(view("warning", 3));
    clock.now += 60 * SECOND;
    pressure.observe(stale);
    clock.now += 60 * SECOND;
    pressure.observe(stale);
    expect(wakes).toEqual([]);
    pressure.observe(view("warning", 4));
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      once: `memory-warning:home:${restarted}`,
      facts: { pressure: "warning", warning: { since: new Date(restarted).toISOString() } },
    });
  });

  it("opens a critical warning after a minute of critical, dated from the stretch's first high reading", () => {
    const { pressure, clock, wakes, activity } = watcher();
    pressure.observe(view("warning", 1));
    clock.now += 30 * SECOND;
    pressure.observe(view("critical", 2));
    clock.now += 59 * SECOND;
    pressure.observe(view("critical", 3));
    expect(wakes).toEqual([]);
    clock.now += SECOND;
    pressure.observe(view("critical", 4));
    expect(wakes.map((wake) => wake.once)).toEqual([`memory-warning:home:${START}`]);
    expect(wakes[0]?.facts).toMatchObject({ pressure: "critical" });
    expect(activity).toEqual([
      "This computer · Memory pressure critical · task: Processor use unavailable · 44.0 MB resident · 1 process",
    ]);
  });

  it("opens as a warning when the 2 minutes pass on a critical reading that has not held a minute", () => {
    const { pressure, clock, wakes } = watcher();
    pressure.observe(view("warning", 1));
    clock.now += 2 * 60 * SECOND;
    pressure.observe(view("critical", 2));
    expect(wakes[0]?.facts).toMatchObject({ pressure: "warning" });
    clock.now += 60 * SECOND;
    pressure.observe(view("critical", 3));
    expect(wakes.map((wake) => wake.once)).toEqual([
      `memory-warning:home:${START}`,
      `memory-warning:home:${START}:critical`,
    ]);
  });

  /*
   * The opening rule, written from the plan before reading the code:
   * 1. A warning opens at a fresh warning or critical reading when none is
   *    open and either the stretch's first high reading was at least 2
   *    minutes before, or the reading is critical and the stretch's first
   *    critical reading was at least 1 minute before; a stretch is the high
   *    readings since the last fresh normal one, and stale readings are no
   *    part of it. Its ID and since are the stretch's first high reading,
   *    and it is critical only by the second condition.
   * 2. An open warning tells a turn to critical once, at the first critical
   *    reading at least 1 minute after the first critical of its stretch.
   * Every sequence of 6 readings, each normal, warning, critical or stale and
   * 30 or 60 seconds after the last, is played against the real class. Six
   * readings span at most 5 minutes, inside the 30-minute clear, so a warning
   * once open stays open.
   */
  it("follows the opening rule for every short sequence of readings", () => {
    const symbols = (["normal", "warning", "critical", "stale"] as const).flatMap((level) =>
      [30 * SECOND, 60 * SECOND].map((gap) => ({ level, gap })),
    );
    const length = 6;
    let checked = 0;
    for (let code = 0; code < symbols.length ** length; code++) {
      const steps: { level: (typeof symbols)[number]["level"]; at: number }[] = [];
      let rest = code;
      let at = START;
      for (let index = 0; index < length; index++) {
        const symbol = symbols[rest % symbols.length];
        if (!symbol) throw new Error("every remainder names a symbol");
        rest = Math.floor(rest / symbols.length);
        at += symbol.gap;
        steps.push({ level: symbol.level, at });
      }

      const expected: string[] = [];
      let open: string | undefined;
      let critical = false;
      let since: number | undefined;
      let criticalSince: number | undefined;
      for (const { level, at } of steps) {
        if (level === "stale") continue;
        if (level === "normal") {
          since = undefined;
          criticalSince = undefined;
          continue;
        }
        since ??= at;
        if (level === "critical") criticalSince ??= at;
        const criticalHeld =
          level === "critical" && criticalSince !== undefined && at - criticalSince >= 60 * SECOND;
        if (open === undefined) {
          if (criticalHeld || at - since >= 2 * 60 * SECOND) {
            open = `memory-warning:home:${since}`;
            critical = criticalHeld;
            expected.push(`${at} ${open} ${critical ? "critical" : "warning"}`);
          }
        } else if (criticalHeld && !critical) {
          critical = true;
          expected.push(`${at} ${open}:critical critical`);
        }
      }

      const { pressure, clock, wakes } = watcher();
      const told: string[] = [];
      let sequence = 0;
      for (const { level, at } of steps) {
        clock.now = at;
        const before = wakes.length;
        pressure.observe(level === "stale" ? stale : view(level, ++sequence));
        for (const wake of wakes.slice(before))
          told.push(`${at} ${wake.once} ${(wake.facts as { pressure: string }).pressure}`);
      }
      expect(told, JSON.stringify(steps)).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(262_144);
  });
});

// INF-13309 finding 2, the captain's "Start" pick: the warning names each
// task's holding and whether it is working, idle or waiting in line, so an
// idle task can be asked to shut down what it holds. Work that outlives its
// crewmate's turn (a background job, or a heavy run running in the line) is
// working, so a simulator a running test uses is never offered (INF-14917).
describe("a memory warning names each task's state", () => {
  const GB = 1024 ** 3;
  it("reads each task's state from the record, its work posture and the computer's line, and names its machines", () => {
    const wakes: TypedWake[] = [];
    const clock = { now: 0 };
    const records = {
      "photo-task": { key: "INF-14056", status: "active", activity: "idle" },
      "android-a": { key: "INF-14076", status: "active", activity: "running" },
      "android-b": { key: "INF-13697", status: "active", activity: "running" },
      "sim-test-job": {
        key: "INF-7411",
        status: "active",
        activity: "idle",
        posture: { state: "active", reason: "job" },
      },
      "sim-heavy-run": { key: "INF-7374", status: "active", activity: "idle" },
      closed: { key: "INF-6476", status: "done", activity: null },
    } as const;
    const pressure = new ResourcePressure({
      taskKey: (id) => records[id as keyof typeof records]?.key ?? id,
      task: (id) => records[id as keyof typeof records],
      now: () => clock.now,
      notify: (wake) => wakes.push(wake),
      activity: () => {},
    });
    const shares = [
      { taskId: "photo-task", processCount: 40, residentBytes: Math.round(2.8 * GB) },
      { taskId: "android-a", processCount: 12, residentBytes: Math.round(1.1 * GB) },
      { taskId: "android-b", processCount: 9, residentBytes: Math.round(0.9 * GB) },
      { taskId: "sim-test-job", processCount: 228, residentBytes: Math.round(23.1 * GB) },
      { taskId: "sim-heavy-run", processCount: 30, residentBytes: Math.round(8.4 * GB) },
      { taskId: "closed", processCount: 4, residentBytes: 95 * 1024 ** 2 },
    ];
    // The captain's pick on INF-14917: the warning names each task's machines
    // by kind and size, and one several tasks tie as shared, by their keys.
    const simulatorBytes = Math.round(23.1 * GB);
    const emulatorBytes = Math.round(4.2 * GB);
    const machines = [
      {
        kind: "ios-simulator",
        name: "72C3D9BB-44D8-4C57-9B7F-82E4E3994DFF",
        taskIds: ["sim-test-job"],
        processCount: 228,
        residentBytes: simulatorBytes,
      },
      {
        kind: "android-avd",
        name: "pixel-shared",
        taskIds: ["android-a", "android-b"],
        processCount: 6,
        residentBytes: emulatorBytes,
      },
    ];
    const reading = () => {
      const [first] = view("warning", 1, shares, "Mac mini").computers;
      const computer = first as NonNullable<typeof first>;
      const observation =
        computer.reading.status === "fresh" ? computer.reading.observation : undefined;
      const processes = observation?.status === "sampled" ? observation.processes : undefined;
      if (!observation || observation.status !== "sampled" || processes?.status !== "sampled")
        throw new Error("the view is a fresh sampled reading");
      return {
        computers: [
          {
            ...computer,
            reading: {
              status: "fresh" as const,
              ageMs: 0,
              observation: { ...observation, processes: { ...processes, machines } },
            },
            load: {
              status: "fresh" as const,
              runs: [
                {
                  id: "6f1b5c1e-2f4f-4a3e-9d55-6f0b6f1c2a11",
                  taskId: "android-b",
                  demand: { cpu: 4, memoryBytes: 8 * GB },
                  state: "waiting" as const,
                  ahead: 0,
                },
                {
                  id: "0b7e2d4a-8c61-4f0e-a3b9-5d2c7e9f1a40",
                  taskId: "sim-heavy-run",
                  demand: { cpu: 4, memoryBytes: 8 * GB },
                  state: "running" as const,
                  ahead: 0,
                },
              ],
            },
          },
        ],
      };
    };
    hold(pressure, clock, reading);
    expect(wakes).toHaveLength(1);
    const [wake] = wakes;
    const tasks = (wake?.facts as { tasks: { key: string; state?: string }[] } | undefined)?.tasks;
    expect(tasks?.map(({ key, state }) => [key, state])).toEqual([
      ["INF-14056", "idle"],
      ["INF-14076", "working"],
      ["INF-13697", "waiting-in-line"],
      ["INF-7411", "working"],
      ["INF-7374", "working"],
      ["INF-6476", undefined],
    ]);
    expect((wake?.facts as { machines?: unknown } | undefined)?.machines).toEqual([
      {
        kind: "ios-simulator",
        name: "72C3D9BB-44D8-4C57-9B7F-82E4E3994DFF",
        taskKeys: ["INF-7411"],
        processCount: 228,
        residentBytes: simulatorBytes,
      },
      {
        kind: "android-avd",
        name: "pixel-shared",
        taskKeys: ["INF-14076", "INF-13697"],
        processCount: 6,
        residentBytes: emulatorBytes,
      },
    ]);
  });
});
