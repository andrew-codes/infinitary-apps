import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ComputerResourcesView } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readLoadJournal } from "../../../tests/helpers/loadJournal";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerLoads } from "./computerLoads";
import { LineStoppedNotice } from "./lineStoppedNotice";
import {
  JOURNAL_FILE,
  type LineJournalEntry,
  type LoadJournalEntry,
  LoadLine,
  workLoadLine,
} from "./loadLine";
import { processesFromPs } from "./processResources";

// #1536, as INF-13593 reproduced it: one background pass whose save of the holds
// failed, or whose listener threw after a save, refused every later heavy run
// until a restart, under words that named no cause. Identities are recorded Mac
// metadata from processResources.test.ts; the reading is loadLine.test.ts's.
const identities =
  processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
`) ?? [];
const reading = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled" as const,
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal" as const,
  },
};
// The wall clock of INF-13593's lab run, so a stop's time is typed, not read back.
const STOPPED_AT = Date.parse("2026-12-09T18:00:00.000Z");
const demand = { cpu: 4, memoryBytes: 1024 ** 3 };

const lines: LoadLine[] = [];
const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  for (const line of lines.splice(0)) line.dispose();
  vi.restoreAllMocks();
});

function pid(index: number): number {
  const row = identities[index];
  if (!row) throw new Error("The recorded process identity is missing");
  return row.pid;
}

const journal = (stateFile: string) =>
  readLoadJournal<LoadJournalEntry | LineJournalEntry>(dirname(stateFile));

function line(stateFile: string, changed?: () => void) {
  const made = new LoadLine({
    stateFile,
    // The journal stays writable while the holds' folder is not, as a log folder elsewhere would.
    journalFile: join(dirname(stateFile), JOURNAL_FILE),
    wallClock: () => STOPPED_AT,
    groupExists: () => true,
    ...(changed ? { changed } : {}),
  });
  lines.push(made);
  return made;
}

/** A reading pass whose table no longer lists the first run's group, so the line must save its end. */
function firstRunEnds(made: LoadLine): void {
  made.observe(reading, identities.slice(1));
}

describe("a heavy-run line whose holds could not be kept (#1536)", () => {
  it("starts runs again once its holds save, naming the cause while they cannot", async () => {
    const folder = join(scratchDir("line-stopped-"), "load");
    const stateFile = join(folder, "holds.json");
    const made = line(stateFile);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    made.observe(reading, identities);
    await made.forTask("first").claim({ pid: pid(0), demand });
    // A read-only folder still takes entries into a journal it holds, never a new file.
    await made.journalLog.written();
    chmodSync(folder, 0o500);
    restores.push(() => chmodSync(folder, 0o700));
    firstRunEnds(made);

    const refusal =
      "The computer's load holds could not be kept: the app cannot write its load folder; nothing started.";
    await expect(made.forTask("second").claim({ pid: pid(1), demand })).rejects.toThrow(refusal);
    expect(made.reading().stopped).toEqual({ cause: "not-writable", since: STOPPED_AT });
    expect((await journal(stateFile)).find((entry) => entry.event === "stopped")?.why).toMatch(
      /^the app cannot write its load folder: EACCES/,
    );
    expect((await journal(stateFile)).find((entry) => entry.event === "refuse")?.why).toBe(refusal);

    chmodSync(folder, 0o700);
    firstRunEnds(made);
    await made.written();
    expect(made.reading().stopped).toBeUndefined();
    const second = await made.forTask("second").claim({ pid: pid(1), demand });
    expect(second.state).toBe("running");
    expect(
      JSON.parse(readFileSync(stateFile, "utf8")).map((held: { taskId: string }) => held.taskId),
    ).toEqual(["second"]);
    expect((await journal(stateFile)).map((entry) => entry.event)).toContain("resumed");
  });

  it("logs a listener's failure after a save and goes on admitting", async () => {
    const stateFile = join(scratchDir("line-listener-"), "holds.json");
    let failing = false;
    const made = line(stateFile, () => {
      if (failing) throw new Error("SQLITE_FULL: database or disk is full");
    });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    made.observe(reading, identities);
    await made.forTask("first").claim({ pid: pid(0), demand });
    failing = true;
    firstRunEnds(made);
    failing = false;

    expect(warned).toHaveBeenCalledWith(
      "[load-line] a listener failed after a save: SQLITE_FULL: database or disk is full",
    );
    expect(made.reading().stopped).toBeUndefined();
    expect((await made.forTask("second").claim({ pid: pid(1), demand })).state).toBe("running");
  });

  it("keeps refusing an unreadable saved file, naming it, and never rewrites it", async () => {
    const stateFile = join(scratchDir("line-unreadable-"), "holds.json");
    // A save cut off in the middle, as INF-13593 wrote by hand.
    const cut = '[{"id":"run-1","taskId":"first","pid":118,"sta';
    writeFileSync(stateFile, cut);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const made = line(stateFile);
    made.observe(reading, identities);
    made.reconsider();

    await expect(made.forTask("first").claim({ pid: pid(0), demand })).rejects.toThrow(
      "The computer's load holds could not be kept: the saved holds file cannot be read; nothing started.",
    );
    expect(made.reading().stopped).toEqual({ cause: "unreadable", since: STOPPED_AT });
    expect(readFileSync(stateFile, "utf8")).toBe(cut);
  });

  it("carries a work computer's stop to its home, which reads that line unknown and why", async () => {
    const folder = join(scratchDir("line-work-"), "load");
    const stateFile = join(folder, "holds.json");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const work = workLoadLine({
      stateFile,
      journalFile: join(dirname(stateFile), JOURNAL_FILE),
      wallClock: () => STOPPED_AT,
      groupExists: () => true,
    });
    lines.push(work.line);
    work.line.observe(reading, identities);
    await work.line.forTask("first").claim({ pid: pid(0), demand });
    chmodSync(folder, 0o500);
    restores.push(() => chmodSync(folder, 0o700));
    firstRunEnds(work.line);
    await work.line.written();

    const home = new ComputerLoads({
      local: { snapshot: () => ({ runs: [] }), reconsider: () => {}, taskIds: () => [] },
      overrides: () => [],
      moving: () => [],
      work: {
        ask: async (_device, _channel, args) => work.answer(args),
        inReach: () => true,
        takesCurrentWork: () => true,
        onWorkDevice: () => () => {},
      },
    });
    restores.push(() => home.dispose());
    expect(await home.refresh("mini")).toBe(true);
    const read = home.read("mini");
    expect(read?.status).toBe("unknown");
    expect(read?.stopped).toEqual({ cause: "not-writable", since: STOPPED_AT });
    expect(read?.runs.map((run) => run.taskId)).toEqual(["first"]);
  });

  it("tells Activity once for each stop, across a restart of the home", () => {
    const remembered = new Set<string>();
    const told: unknown[] = [];
    const notice = () =>
      new LineStoppedNotice({
        remember: (once) => !remembered.has(once) && !!remembered.add(once),
        activity: (facts) => told.push(facts),
      });
    const view = (since: number): ComputerResourcesView =>
      ({
        computers: [
          {
            computerId: "mini",
            label: "Mac mini",
            load: { status: "unknown", runs: [], stopped: { cause: "disk-full", since } },
          },
          { computerId: null, label: "MacBook Pro", load: { status: "fresh", runs: [] } },
        ],
      }) as unknown as ComputerResourcesView;
    const first = notice();
    first.observe(view(STOPPED_AT));
    first.observe(view(STOPPED_AT));
    notice().observe(view(STOPPED_AT));
    expect(told).toEqual([{ label: "Mac mini", cause: "disk-full" }]);
    notice().observe(view(STOPPED_AT + 60_000));
    expect(told).toEqual([
      { label: "Mac mini", cause: "disk-full" },
      { label: "Mac mini", cause: "disk-full" },
    ]);
  });
});
