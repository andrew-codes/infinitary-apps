import * as realFs from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RECORD_FILE_SOURCE } from "./recordFile";

// INF-17478's ask: the recorder appends each minute pass and trims now and then, and "what each
// file holds, its limits and its readers" stay as they were, "also after a crash in the middle of
// a write or a trim". Rules, from those words and docs/freeze-recorder.md:
//
// 1. Whatever step of an append or a trim a run ends in, or the disk refuses, the pass record
//    keeps its newest passes in order, up to its limit, each whole; only the pass being written
//    then can be lost, and a piece of it is gone once the next pass is written.
// 2. Whatever step of a stall's write a run ends in, the stall record reads as before or after it.
//
// Bounded check: every step that changes a file, over every start of 0 to 4 kept lines and 5
// passes at a limit of 2, with a write stopped before it, after its first byte, half way and one
// byte short.

type Writers = {
  appendingTo: (path: string, maxLines: number) => (line: string) => Promise<void>;
  replaceRecord: (path: string, lines: string[]) => void;
};
const writersOn = new Function(
  "fs",
  `${RECORD_FILE_SOURCE}\nreturn { appendingTo, replaceRecord };`,
) as (fs: unknown) => Writers;

const LIMIT = 2;
const ONCE_OVER = 3;
const PASSES = 5;
/** How much of a write reaches the disk before the stop. */
const PORTIONS = [
  () => 0,
  () => 1,
  (bytes: number) => Math.floor(bytes / 2),
  (bytes: number) => bytes - 1,
];

const lineOf = (index: number) => JSON.stringify({ at: index, steps: ["check-watch"] });
const textOf = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => `${lineOf(from + index)}\n`).join("");

/**
 * The real file system, stopped at change number `stopAt`: `ended` is a
 * process that ended there, so nothing after it happens, and `refused` is one
 * failed call, as on a full disk, after which the run goes on.
 */
function stoppingFs(stopAt: number, portion: (bytes: number) => number, how: "ended" | "refused") {
  let changes = 0;
  let atWrite = false;
  let stop: () => void = () => {};
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  const handles: FileHandle[] = [];
  const forever = new Promise<never>(() => {});
  const change = async <T>(run: () => Promise<T>, write?: (bytes: number) => Promise<unknown>) => {
    changes += 1;
    if (changes !== stopAt) return run();
    atWrite = write !== undefined;
    await write?.(0);
    if (how === "ended") {
      stop();
      return forever;
    }
    throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  };
  const partOf = (data: string | Uint8Array) => {
    const bytes = Buffer.from(data);
    return bytes.subarray(0, portion(bytes.length));
  };
  const promises = {
    rm: (...given: Parameters<typeof realFs.promises.rm>) =>
      change(() => realFs.promises.rm(...given)),
    truncate: (path: string, length: number) =>
      change(() => realFs.promises.truncate(path, length)),
    rename: (from: string, to: string) => change(() => realFs.promises.rename(from, to)),
    appendFile: (path: string, data: string, options: { mode: number }) =>
      change(
        () => realFs.promises.appendFile(path, data, options),
        () => realFs.promises.appendFile(path, partOf(data), options),
      ),
    open: async (path: string, flags: string, mode?: number) => {
      const open = () => realFs.promises.open(path, flags, mode);
      const handle = await (flags === "r" ? open() : change(open));
      handles.push(handle);
      return {
        read: handle.read.bind(handle),
        stat: () => handle.stat(),
        close: () => handle.close(),
        writeFile: (data: Uint8Array) =>
          change(
            () => handle.writeFile(data),
            () => handle.writeFile(partOf(data)),
          ),
      };
    },
  };
  return {
    fs: { promises },
    stopped,
    reached: () => changes >= stopAt,
    recover: () => {
      stopAt = Number.POSITIVE_INFINITY;
    },
    atWrite: () => atWrite,
    release: () => Promise.all(handles.map((handle) => handle.close().catch(() => {}))),
  };
}

it("keeps the newest passes whole and in order whatever step of an append or a trim a run ends in or the disk refuses", async () => {
  const dir = scratchDir("infinitary-pass-record-");
  let cases = 0;
  const everyStop = async (how: "ended" | "refused", start: number) => {
    for (let stopAt = 1, more = true; more; stopAt += 1) {
      for (const portion of PORTIONS) {
        cases += 1;
        const label = `${how}, ${start} kept, change ${stopAt}, portion ${PORTIONS.indexOf(portion)}`;
        const path = join(dir, `${cases}.jsonl`);
        writeFileSync(path, textOf(0, start));
        const disk = stoppingFs(stopAt, portion, how);
        const append = writersOn(disk.fs).appendingTo(path, LIMIT);
        let next = start;
        let lost: number | undefined;
        for (let pass = 0; pass < PASSES; pass += 1) {
          const before = disk.reached();
          await Promise.race([append(lineOf(next)), disk.stopped]);
          next += 1;
          if (before || !disk.reached()) continue;
          // The stop fell in this pass: whole lines, then at most a piece of this one.
          lost = next - 1;
          const text = readFileSync(path, "utf8");
          const whole = text.slice(0, text.lastIndexOf("\n") + 1);
          const written = whole.endsWith(`${lineOf(lost)}\n`);
          const newest = written ? next : lost;
          const count = whole.split("\n").length - 1;
          expect(whole, label).toBe(textOf(newest - count, newest));
          expect(count, label).toBeGreaterThanOrEqual(Math.min(newest, LIMIT));
          const piece = text.slice(whole.length);
          expect(lineOf(lost).startsWith(piece), label).toBe(true);
          if (written) lost = undefined;
          if (how === "ended") break;
        }
        more = disk.reached();
        disk.recover();
        await disk.release();

        // The next start of the app, or the same run going on, on a sound disk.
        const again = how === "ended" ? writersOn(realFs).appendingTo(path, LIMIT) : append;
        await again(lineOf(next));
        next += 1;
        const kept = Array.from({ length: next }, (_, index) => index).filter(
          (index) => index !== lost,
        );
        const text = readFileSync(path, "utf8");
        const count = text.split("\n").length - 1;
        expect(text, label).toBe(
          kept
            .slice(-count)
            .map((index) => `${lineOf(index)}\n`)
            .join(""),
        );
        expect(count, label).toBeGreaterThanOrEqual(Math.min(kept.length, LIMIT));
        expect(count, label).toBeLessThanOrEqual(ONCE_OVER);
        expect(existsSync(`${path}.next`), label).toBe(false);
        // Only a write can stop part way.
        if (!disk.atWrite()) break;
      }
    }
  };
  // Side by side, as each start's files are its own.
  await Promise.all(
    [0, 1, 2, 3, 4].flatMap((start) => [everyStop("ended", start), everyStop("refused", start)]),
  );
  expect(cases).toBeGreaterThan(300);
});

// A trim copies the file in pieces of 256 KiB, so a line can end exactly at a piece's end, just
// past it, or span more than one.
it.each([65_536, 65_537, 100_000, 300_000])(
  "trims a record of %i byte lines to its newest lines",
  async (bytes) => {
    const path = join(scratchDir("infinitary-pass-record-trim-"), "minute-passes.jsonl");
    const append = writersOn(realFs).appendingTo(path, LIMIT);
    const lines = Array.from({ length: ONCE_OVER + 1 }, (_, index) =>
      // Its first letter takes two bytes.
      `ж${index}`.padEnd(bytes - 2, "x"),
    );
    for (const line of lines) await append(line);
    const text = readFileSync(path, "utf8");
    expect(text === `${lines.slice(-LIMIT).join("\n")}\n`).toBe(true);
  },
);

it("leaves the stall record as it stood or whole whatever step of a stall's write a run ends in", () => {
  const path = join(scratchDir("infinitary-stall-record-"), "freezes.jsonl");
  const before = textOf(0, LIMIT);
  const after = [1, 2].map(lineOf);
  let changes = 0;
  for (let stopAt = 1, more = true; more; stopAt += 1) {
    for (const portion of PORTIONS) {
      writeFileSync(path, before);
      changes = 0;
      const change = (run: () => unknown, write?: () => unknown) => {
        changes += 1;
        if (changes < stopAt) return run();
        if (changes === stopAt) write?.();
        throw new Error("ended here");
      };
      const fs = {
        openSync: (...given: Parameters<typeof realFs.openSync>) =>
          change(() => realFs.openSync(...given)),
        closeSync: realFs.closeSync,
        renameSync: (from: string, to: string) => change(() => realFs.renameSync(from, to)),
        writevSync: (file: number, pieces: Buffer[]) => {
          const all = Buffer.concat(pieces);
          return change(
            () => realFs.writevSync(file, pieces),
            () => realFs.writeSync(file, all, 0, portion(all.length)),
          );
        },
      };
      let ended = false;
      try {
        writersOn(fs).replaceRecord(path, after);
      } catch {
        ended = true;
      }
      expect(readFileSync(path, "utf8")).toBe(ended ? before : textOf(1, 3));
      more = ended;
    }
  }
  // An open, a write and a rename.
  expect(changes).toBe(3);
});
