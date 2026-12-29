import { rmSync } from "node:fs";
import { join } from "node:path";
import { RESOURCE_REFRESH_MS, type ResourceObservation } from "@shared/resources";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readLoadJournal } from "../../../tests/helpers/loadJournal";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine, UNCOLLECTED_MS } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// INF-9225: the line saves an admission before any wrapper hears it. On a
// computer whose command channel stopped answering, a run's wrapper asked
// every two seconds and was never answered, and the admission its timer pass
// saved held four processors for 55 minutes. An admission no verified claim
// collects stops counting once two minutes pass; a run whose wrapper may have
// been told to start keeps its place while its group lives.
// Fixture: the recorded 14-core, 24 GB Mac reading and ps rows loadLine.test.ts
// uses, each run's group led by its wrapper under the crewmate's shell.
const gib = 1024 ** 3;
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const recorded =
  processesFromPs(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:20:01 2026
  4302  4301  4302 0:00.04  3120 Tue Nov  3 21:20:01 2026
  4402  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4403  4402  4403 0:00.03  3100 Tue Nov  3 21:25:10 2026
  4502  4210  4210 0:00.02  2800 Tue Nov  3 21:31:40 2026
  4503  4502  4503 0:00.03  3100 Tue Nov  3 21:31:40 2026
`) ?? [];
// The busy reading leaves about 7.6 processors: one of these fits, two do not.
const uncollected = { pid: 4302, demand: { cpu: 6, memoryBytes: 4 * gib } };
const behind = { pid: 4403, demand: { cpu: 6, memoryBytes: 4 * gib } };
const later = { pid: 4503, demand: { cpu: 6, memoryBytes: 4 * gib } };

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

function setup(folder = scratchDir("uncollected-line-")) {
  const clock = { now: 0 };
  const table: { rows: ProcessReading[] | null } = { rows: recorded };
  const open = () => {
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      now: () => clock.now,
      wallClock: () => Date.parse("2026-12-04T17:20:00-08:00") + clock.now,
      processes: async () => table.rows,
      groupExists: () => true,
    });
    lines.push(line);
    return line;
  };
  const journal = async (taskId: string) =>
    (await readLoadJournal(folder)).filter((entry) => entry.taskId === taskId);
  return { clock, table, open, journal };
}

describe("an admission no claim collected", () => {
  it("stops counting once two minutes pass, so the run behind it starts", async () => {
    const f = setup();
    const line = f.open();
    // No reading yet: both runs wait, and the first reading admits the first
    // before its wrapper asks again, as the timer pass did.
    expect((await line.forTask("uncollected").claim(uncollected)).state).toBe("waiting");
    expect((await line.forTask("behind").claim(behind)).state).toBe("waiting");
    line.observe(busy, recorded);
    expect(line.snapshot().runs).toMatchObject([
      { taskId: "uncollected", state: "running" },
      { taskId: "behind", state: "waiting", reason: "capacity" },
    ]);

    f.clock.now = UNCOLLECTED_MS - 1;
    line.observe(busy, recorded);
    expect(line.snapshot().runs.map((run) => run.state)).toEqual(["running", "waiting"]);

    f.clock.now = UNCOLLECTED_MS;
    line.observe(busy, recorded);
    expect(line.snapshot().runs).toMatchObject([
      { taskId: "uncollected", state: "waiting", ahead: 0, reason: "unavailable" },
      { taskId: "behind", state: "running" },
    ]);
    expect((await f.journal("uncollected")).map((entry) => entry.event)).toEqual([
      "wait",
      "blocked",
      "admit",
      "lapse",
    ]);
    // Started alone: the lapsed run no longer counts as running.
    expect((await f.journal("behind")).at(-1)).toMatchObject({
      event: "admit",
      basis: "installed",
      running: 0,
    });
  });

  it("starts on its wrapper's next verified claim, from the place it kept", async () => {
    const f = setup();
    const line = f.open();
    await line.forTask("uncollected").claim(uncollected);
    line.observe(busy, recorded);
    f.clock.now = UNCOLLECTED_MS;
    line.observe(busy, recorded);
    expect((await line.forTask("behind").claim(behind)).state).toBe("running");
    // A run that joins after the lapse is first in line while the lapsed one is away.
    expect(await line.forTask("later").claim(later)).toMatchObject({
      state: "waiting",
      ahead: 0,
      reason: "capacity",
    });

    expect(await line.forTask("uncollected").claim(uncollected)).toMatchObject({
      state: "waiting",
      ahead: 0,
      reason: "capacity",
    });
    expect(line.snapshot().runs.find((run) => run.taskId === "later")).toMatchObject({
      ahead: 1,
      reason: "line",
    });

    f.table.rows = recorded.filter((row) => row.group !== behind.pid);
    line.observe(busy, f.table.rows);
    expect(await line.forTask("uncollected").claim(uncollected)).toMatchObject({
      state: "running",
    });
    expect(line.snapshot().runs.map((run) => [run.taskId, run.state])).toEqual([
      ["uncollected", "running"],
      ["later", "waiting"],
    ]);
  });
});

// The rules, checked on the real line in every order of these events up to
// `BOUND` events long, after every event:
// 1. A run whose wrapper was answered running, or that a restart restored
//    running, stays running while its group lives.
// 2. A run no verified claim collected no longer counts as running after a pass
//    of the line at or past two minutes from its admission.
// 3. In one lifetime of the line, a lapsed run stays waiting until its
//    wrapper's next verified claim; a claim the line cannot check leaves it waiting.
describe("every order of events up to the bound", () => {
  const BOUND = 5;
  const events = ["reading", "timer", "claim", "unread", "tick", "restart"] as const;
  type Event = (typeof events)[number];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function* orders(length: number): Generator<Event[]> {
    if (length === 0) {
      yield [];
      return;
    }
    for (const head of orders(length - 1)) for (const event of events) yield [...head, event];
  }

  it(`keeps the three rules in all ${events.length ** BOUND} orders of ${BOUND} events`, async () => {
    const seen = { lapses: 0, returns: 0, keptTold: 0, keptRestored: 0 };
    const folder = join(scratchDir("uncollected-orders-"), "line");
    for (const order of orders(BOUND)) {
      rmSync(folder, { recursive: true, force: true });
      const f = setup(folder);
      let line = f.open();
      // Its first claim comes before any reading, so a later pass admits it untold.
      expect((await line.forTask("U").claim(uncollected)).state).toBe("waiting");
      let told = false;
      let restored = false;
      let since: number | undefined;
      let lapsed = false;
      let before = line.snapshot().runs[0];
      for (const [step, event] of order.entries()) {
        const where = `${order.join(", ")} at event ${step + 1}`;
        if (event === "reading") line.observe(busy, recorded);
        if (event === "timer") vi.advanceTimersByTime(RESOURCE_REFRESH_MS);
        if (event === "claim") {
          const answer = await line.forTask("U").claim(uncollected);
          if (answer.state === "running") told = true;
        }
        if (event === "unread") {
          // The sampler lists no table, and neither does the claim's own listing.
          line.observe(busy, null);
          f.table.rows = null;
          const answer = await line.forTask("U").claim(uncollected);
          f.table.rows = recorded;
          expect(answer.state, where).toBe("waiting");
        }
        if (event === "tick") f.clock.now += UNCOLLECTED_MS;
        if (event === "restart") {
          line.dispose();
          await line.written();
          line = f.open();
          if (before?.state === "running" && !told) restored = true;
        }
        const run = line.snapshot().runs[0];
        expect(run?.taskId, where).toBe("U");
        if (!run || !before) throw new Error(where);
        const pass = event !== "tick" && event !== "restart";

        if (told || restored) {
          expect(run.state, `rule 1: ${where}`).toBe("running");
          if (told) seen.keptTold++;
          else seen.keptRestored++;
        }

        if (run.state === "running" && !told && !restored) since ??= f.clock.now;
        else since = undefined;
        if (pass && since !== undefined)
          expect(f.clock.now - since, `rule 2: ${where}`).toBeLessThan(UNCOLLECTED_MS);

        if (event === "claim" || event === "restart") {
          if (lapsed && event === "claim" && run.state === "running") seen.returns++;
          lapsed = false;
        } else if (lapsed) expect(run.state, `rule 3: ${where}`).toBe("waiting");
        if (pass && before.state === "running" && run.state === "waiting" && !told && !restored) {
          lapsed = true;
          seen.lapses++;
        }
        before = run;
      }
      for (const opened of lines.splice(0)) {
        opened.dispose();
        await opened.written();
      }
    }
    // Each rule was reached, not passed by nothing happening.
    expect(seen.lapses).toBeGreaterThan(0);
    expect(seen.returns).toBeGreaterThan(0);
    expect(seen.keptTold).toBeGreaterThan(0);
    expect(seen.keptRestored).toBeGreaterThan(0);
  }, 120_000);
});
