import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appendJournal, JOURNAL_FILE, JOURNAL_MAX_BYTES, journalWritten } from "./loadJournal";
import { LoadLine } from "./loadLine";
import { processesFromPs } from "./processResources";

// INF-17611's ask: "Writing the heavy-run line's journal never holds the app's main thread while
// the disk is busy; entries stay whole and in order." Rule, from those words and
// docs/heavy-runs.md, "The journal":
//
// Whatever the disk holds up or refuses, a full disk's part of a line included, every entry is in
// the journal whole and in the order it was given, but for one refused in a write of its own; past
// the size limit only the oldest lines drop.
//
// Bounded check: four entries given to a missing journal, a short one and one an entry away from
// its limit, the last none to three of them given while the disk holds a step. Either each single
// step of the writing is held, then finished or refused, or every write that holds one of the
// four entries is refused. A refused write leaves none, one byte, half or all but one byte of its
// data in the file.

type Portion = (bytes: number) => number;
const disk = vi.hoisted(() => ({
  /** Asked before each step with its data; a portion refuses the step once that much is written. */
  step: undefined as undefined | ((name: string, data: string) => Promise<Portion | undefined>),
}));

vi.mock("node:fs/promises", async (load) => {
  const real = await load<typeof import("node:fs/promises")>();
  const refused = () => Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  const plain =
    <A extends unknown[], R>(name: string, run: (...given: A) => Promise<R>) =>
    async (...given: A): Promise<R> => {
      if (await disk.step?.(name, "")) throw refused();
      return run(...given);
    };
  const writes =
    (name: string, run: typeof real.appendFile | typeof real.writeFile) =>
    async (path: string, data: string | Uint8Array, options: { mode: number }) => {
      const bytes = Buffer.from(data);
      const portion = await disk.step?.(name, bytes.toString());
      if (!portion) return run(path, data, options);
      await run(path, bytes.subarray(0, portion(bytes.length)), options);
      throw refused();
    };
  return {
    ...real,
    stat: plain("stat", (path: string) => real.stat(path)),
    readFile: plain("readFile", (path: string) => real.readFile(path)),
    rename: plain("rename", real.rename),
    truncate: plain("truncate", real.truncate),
    appendFile: writes("appendFile", real.appendFile),
    writeFile: writes("writeFile", real.writeFile),
  };
});

afterEach(() => {
  disk.step = undefined;
});

const ENTRIES = 4;
const PORTIONS: Portion[] = [
  () => 0,
  () => 1,
  (bytes) => Math.floor(bytes / 2),
  (bytes) => bytes - 1,
];
const entryOf = (index: number) => ({
  event: "wait",
  taskId: `INF-${index}`,
  hold: `new-${index}`,
});
const lineOf = (index: number) => `${JSON.stringify(entryOf(index))}\n`;
const oldLines = (count: number) =>
  Array.from({ length: count }, (_, index) => `${JSON.stringify({ event: "wait", old: index })}\n`);
/** As many lines as fit, so the first entry takes the journal past its limit. */
const fullLines = () => {
  const lines: string[] = [];
  let bytes = 0;
  for (const line of oldLines(JOURNAL_MAX_BYTES / 20)) {
    if (bytes + line.length > JOURNAL_MAX_BYTES) break;
    lines.push(line);
    bytes += line.length;
  }
  return lines;
};

const STARTS = [
  { start: "missing", before: "" },
  { start: "short", before: oldLines(3).join("") },
  { start: "full", before: fullLines().join("") },
];

/** Gives the entries, `late` of them once the disk holds a step; answers the journal's text. */
async function given(
  file: string,
  before: string,
  late: number,
  step: (name: string, data: string, holds: () => Promise<void>) => Promise<Portion | undefined>,
): Promise<string> {
  if (before) writeFileSync(file, before);
  let reached = () => {};
  const held = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  disk.step = (name, data) =>
    step(name, data, () => {
      reached();
      return released;
    });
  for (let index = 0; index < ENTRIES - late; index += 1) appendJournal(file, entryOf(index));
  await Promise.race([held, journalWritten(file)]);
  for (let index = ENTRIES - late; index < ENTRIES; index += 1) appendJournal(file, entryOf(index));
  release();
  await journalWritten(file);
  // One more on a sound disk: a refused trim is made good by the next entry.
  disk.step = undefined;
  appendJournal(file, entryOf(ENTRIES));
  await journalWritten(file);
  return readFileSync(file, "utf8");
}

function expectKept(text: string, before: string, lost: number | undefined, label: string) {
  const kept = Array.from({ length: ENTRIES + 1 }, (_, index) => index)
    .filter((index) => index !== lost)
    .map(lineOf)
    .join("");
  expect(text.endsWith(kept), label).toBe(true);
  const old = text.slice(0, text.length - kept.length);
  if (before.length + kept.length <= JOURNAL_MAX_BYTES) {
    expect(old === before, label).toBe(true);
    return;
  }
  expect(before.endsWith(old), label).toBe(true);
  expect(text.length, label).toBeLessThanOrEqual(JOURNAL_MAX_BYTES);
  // The newest half stays, cut at a line's start.
  expect(old.length, label).toBeGreaterThan(JOURNAL_MAX_BYTES / 2 - 1024);
  expect(old.startsWith("{"), label).toBe(true);
}

it.each(STARTS)(
  "keeps every entry whole and in order in a $start journal whatever step the disk holds, then finishes or refuses",
  async ({ start, before }) => {
    const dir = scratchDir("load-journal-step-");
    let cases = 0;
    const seen = new Set<string>();
    for (let late = 0; late < ENTRIES; late += 1)
      for (let stopAt = 1, more = true; more; stopAt += 1)
        for (const portion of [undefined, ...PORTIONS]) {
          cases += 1;
          let steps = 0;
          let stopped = "";
          let alone: number | undefined;
          // The entries given together go in one write: the first ones, then the late ones.
          let writes = 0;
          const text = await given(
            join(dir, `${cases}.jsonl`),
            before,
            late,
            async (name, _data, holds) => {
              steps += 1;
              if (name === "stat") writes += 1;
              if (steps !== stopAt) return undefined;
              stopped = name;
              if (writes === 1 && late === ENTRIES - 1) alone = 0;
              if (writes === 2 && late === 1) alone = ENTRIES - 1;
              await holds();
              return portion;
            },
          );
          more = stopped !== "";
          if (more) seen.add(stopped);
          const refused = portion && ["stat", "appendFile"].includes(stopped);
          const label = `${late} late, step ${stopAt} ${stopped}, portion ${portion ? PORTIONS.indexOf(portion) : "whole"}`;
          expectKept(text, before, refused ? alone : undefined, label);
          // Only a write can stop part way.
          if (portion && !["appendFile", "writeFile"].includes(stopped)) break;
        }
    expect([...seen].sort()).toEqual(
      start === "full"
        ? ["appendFile", "readFile", "rename", "stat", "writeFile"]
        : ["appendFile", "stat"],
    );
    expect(cases).toBeGreaterThan(40);
  },
);

it.each(STARTS)(
  "loses in a $start journal only the entry the disk refuses, whichever entries were given with it",
  async ({ before }) => {
    const dir = scratchDir("load-journal-entry-");
    for (let late = 0; late < ENTRIES; late += 1)
      for (let bad = 0; bad < ENTRIES; bad += 1)
        for (const portion of PORTIONS) {
          const label = `${late} late, entry ${bad}, portion ${PORTIONS.indexOf(portion)}`;
          const text = await given(
            join(dir, `${label}.jsonl`),
            before,
            late,
            async (name, data, holds) => {
              await holds();
              return name === "appendFile" && data.includes(lineOf(bad)) ? portion : undefined;
            },
          );
          expectKept(text, before, bad, label);
        }
  },
);

it("answers a claim while the disk holds the journal's first write, then writes its entries in order", async () => {
  // Recorded Mac ps rows: a crewmate's shell runs the wrapper (4301), which started the leader (4302).
  const rows =
    processesFromPs(`  4301  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  4302  4301  4302 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
  const folder = scratchDir("load-journal-claim-");
  const file = join(folder, JOURNAL_FILE);
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Only the journal's own first step: the line's saves write beside it (`LoadSaves`).
  disk.step = async (name) => {
    if (name === "stat") await released;
    return undefined;
  };
  const line = new LoadLine({
    stateFile: join(folder, "holds.json"),
    processes: async () => rows,
    groupExists: () => true,
    scheduler: () => false,
  });
  try {
    const run = await line
      .forTask("INF-17611")
      .claim({ pid: 4302, demand: { cpu: 4, memoryBytes: 2 * 1024 ** 3 } });
    expect(run.state).toBe("running");
    expect(existsSync(file)).toBe(false);
    release();
    await line.journalLog.written();
    const entries = readFileSync(file, "utf8").trim().split("\n");
    expect(entries.map((text) => JSON.parse(text).event)).toEqual(["wait", "admit"]);
  } finally {
    release();
    line.dispose();
  }
});
