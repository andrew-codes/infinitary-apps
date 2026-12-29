import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ComputerResourcesView, ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TypedWake } from "../orchestrator/wakes";
import { InboxStore } from "../storage/inboxStore";
import { type LoadJournalEntry, LoadLine } from "./loadLine";
import { OverAskNotice } from "./overAskNotice";
import { type ProcessReading, processesFromPs } from "./processResources";

// The captain, on a voice run that filled a Mac's memory: "if a crewmate asked for A, but used
// much more than A, we should automatically nudge the crewmate to do something about it"
// (INF-17878). Fixture: that run as the computer read it (SCR-3109): 9,000 MiB asked on a
// 48 GB Mac, 4.6 GB resident, 36 GB held, 33 GB of it graphics memory.
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const ask = { cpu: 4, memoryBytes: 9_000 * MIB };
const RESIDENT_KIB = Math.round(4.6 * 1024 ** 2);
const GROUP = 5102;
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

/** The run's wrapper and its program as ps lists them, with what the kernel says the program holds. */
function voiceRun(heldBytes: number | undefined, cpuTime = "0:07.00"): ProcessReading[] {
  const rows = processesFromPs(`  ${GROUP}  4301  ${GROUP} 0:00.03  3100 Thu Dec 24 22:15:10 2026
  5110  ${GROUP}  ${GROUP} ${cpuTime}  ${RESIDENT_KIB} Thu Dec 24 22:15:11 2026
`);
  if (!rows) throw new Error("The recorded rows read.");
  return rows.map((row) =>
    heldBytes === undefined || row.pid !== 5110 ? row : { ...row, footprintBytes: heldBytes },
  );
}

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

async function fixture(open: (taskId: string) => boolean = () => true) {
  const clock = { now: 0 };
  let rows = voiceRun(undefined);
  let now = reading;
  const stateFile = join(scratchDir("over-ask-"), "holds.json");
  const line = new LoadLine({
    stateFile,
    now: () => clock.now,
    wallClock: () => clock.now,
    processes: async () => rows,
    groupExists: () => true,
  });
  lines.push(line);
  line.observe(reading, rows);
  const { id } = await line.forTask("voice").claim({ pid: GROUP, demand: ask });
  const db = freshDatabase();
  let inbox = new InboxStore(db);
  const wakes: TypedWake[] = [];
  const start = () =>
    new OverAskNotice({
      open,
      woken: (_taskId, once) => inbox.woken("voice", once),
      steer: (_taskId, wake) => {
        inbox.enqueueWake("voice", wake, "scheduled", "voice");
        wakes.push(wake);
      },
    });
  let notice = start();
  const hear = () => {
    const view: ComputerResourcesView = {
      computers: [
        {
          computerId: "macbook",
          label: "MacBook Pro",
          reading: { status: "fresh", observation: reading, ageMs: 0 },
          load: { status: "fresh", ...line.snapshot() },
        },
      ],
    };
    notice.observe(view);
  };
  return {
    id,
    wakes,
    line,
    stateFile,
    /** The home as a new start finds it: only what its saved inbox kept. */
    restartHome: () => {
      inbox = new InboxStore(db);
      notice = start();
    },
    /** What the computer has free from the next reading on. */
    free: (freeBytes: number) => {
      now = { ...reading, memory: { ...reading.memory, freeBytes } };
    },
    /** The two-second readings of `seconds`, each holding `next`. */
    read: (seconds: number, next: ProcessReading[]) => {
      rows = next;
      for (let at = 0; at < seconds; at += 2) {
        clock.now += 2_000;
        line.observe(now, rows);
        hear();
      }
    },
  };
}

/** Two-second readings in which the run's program spends that many processors. */
function spending(f: Awaited<ReturnType<typeof fixture>>) {
  let spent = 0;
  return (minutes: number, processors: number) => {
    for (let at = 0; at < minutes * 30; at++) {
      spent += processors * 2;
      const time = `${Math.floor(spent / 60)}:${String(spent % 60).padStart(2, "0")}.00`;
      f.read(2, voiceRun(8 * GIB, time));
    }
  };
}

describe("a heavy run that outgrows its ask", () => {
  it("wakes its crewmate at twice the ask and again at four times it, once each", async () => {
    const f = await fixture();
    f.read(120, voiceRun(8 * GIB));
    expect(f.wakes).toEqual([]);
    f.read(120, voiceRun(18 * GIB));
    f.read(600, voiceRun(36 * GIB));
    const facts = {
      kind: "heavy-run-over-ask",
      label: "MacBook Pro",
      hold: f.id,
      demand: ask,
    };
    const wrapper = 3100 * 1024;
    expect(f.wakes).toEqual([
      {
        once: `heavy-run-over-ask:macbook:${f.id}:memory:1`,
        facts: {
          ...facts,
          use: {
            resource: "memory",
            times: 1,
            heldBytes: 18 * GIB + wrapper,
            footprint: true,
            overMs: 60_000,
          },
        },
      },
      {
        once: `heavy-run-over-ask:macbook:${f.id}:memory:2`,
        facts: {
          ...facts,
          use: {
            resource: "memory",
            times: 2,
            heldBytes: 36 * GIB + wrapper,
            footprint: true,
            overMs: 60_000,
          },
        },
      },
    ]);
  });

  it("would wake nobody by resident memory alone, which leaves the graphics memory out", async () => {
    const f = await fixture();
    f.read(600, voiceRun(undefined));
    expect(f.wakes).toEqual([]);
  });

  it("tells nothing again after the home restarts, and still tells a level not yet told", async () => {
    const f = await fixture();
    f.read(120, voiceRun(18 * GIB));
    f.restartHome();
    f.read(120, voiceRun(18 * GIB));
    expect(f.wakes).toHaveLength(1);
    f.read(120, voiceRun(36 * GIB));
    f.restartHome();
    f.read(120, voiceRun(18 * GIB));
    expect(f.wakes.map((wake) => wake.once?.slice(-1))).toEqual(["1", "2"]);
  });

  it("tells no crewmate of a closed task", async () => {
    const f = await fixture(() => false);
    f.read(120, voiceRun(36 * GIB));
    expect(f.wakes).toEqual([]);
  });

  // The heavy-run line counts no program as the task's in a run it cannot show to be that task's
  // (docs/heavy-runs.md, "sends no quiet-run or over-ask notice about it").
  it("measures no run against its ask that is not shown to be its task's", async () => {
    const f = await fixture();
    f.line.dispose();
    await f.line.written();
    const saved = JSON.parse(readFileSync(f.stateFile, "utf8")) as object[];
    const told: { id: string | undefined; times: number | undefined }[] = [];
    for (const shown of [{}, { owned: true }]) {
      writeFileSync(f.stateFile, JSON.stringify(saved.map((held) => ({ ...held, ...shown }))));
      const clock = { now: 0 };
      const rows = voiceRun(36 * GIB);
      const line = new LoadLine({
        stateFile: f.stateFile,
        now: () => clock.now,
        wallClock: () => clock.now,
        processes: async () => rows,
        groupExists: () => true,
        owners: { shells: () => undefined },
      });
      lines.push(line);
      for (; clock.now <= 120_000; clock.now += 2_000) line.observe(reading, rows);
      const [run] = line.snapshot().runs;
      line.dispose();
      await line.written();
      told.push({ id: run?.id, times: run?.overAsk?.memory?.times });
    }
    expect(told).toEqual([
      { id: f.id, times: undefined },
      { id: f.id, times: 2 },
    ]);
  });

  // The captain's answer: "Memory, graphics and processors, like asking for 2 and using 8".
  it("wakes its crewmate once for processors after five minutes at twice its ask", async () => {
    const f = await fixture();
    const busy = spending(f);
    busy(1, 0);
    busy(4, 12);
    busy(1, 2);
    // Four minutes at 12 and two at under 3 average 9 at most, over an ask of 4: twice it.
    expect(f.wakes.map(({ facts }) => facts)).toMatchObject([
      { use: { resource: "processors", times: 1, overMs: 300_000 } },
    ]);
    busy(10, 12);
    expect(f.wakes).toHaveLength(1);
  });

  it("wakes nobody for four minutes at twice its processors, or ten at one and a half times", async () => {
    const f = await fixture();
    const busy = spending(f);
    busy(5, 0);
    busy(4, 8);
    busy(5, 0);
    busy(10, 6);
    expect(f.wakes).toEqual([]);
  });

  // The plan: "who starts when does not change through it". The computer has 8 GiB
  // less free once the run holds its memory, more than its resident memory explains, so the
  // line credits the growth to the run's declaration.
  it("leaves the room the line gives a waiting run as it was", async () => {
    const rooms = await Promise.all(
      [undefined, 36 * GIB].map(async (heldBytes) => {
        const f = await fixture();
        f.free(22 * GIB);
        f.read(10, voiceRun(heldBytes));
        const second = processesFromPs(
          "  6203  4301  6203 0:00.03  3100 Thu Dec 24 22:16:10 2026\n",
        );
        f.read(2, [...voiceRun(heldBytes), ...(second ?? [])]);
        const waiting = await f.line
          .forTask("other")
          .claim({ pid: 6203, demand: { cpu: 1, memoryBytes: 40 * GIB } });
        expect(waiting.state).toBe("waiting");
        await f.line.journalLog.written();
        const journal = readFileSync(join(dirname(f.stateFile), "journal.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((text) => JSON.parse(text) as LoadJournalEntry);
        return journal.find((entry) => entry.event === "blocked")?.capacity;
      }),
    );
    expect(rooms[0]?.memoryBytes).toBeGreaterThan(0);
    expect(rooms[1]).toEqual(rooms[0]);
  });
});
