import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  FOOTPRINT_WAIT_MS,
  MEMORY_READING_MS,
  MemoryRecorder,
  memorySplit,
  readMemoryRecord,
} from "./memoryRecorder";

// INF-2392: the main process held 9 GB, 6.6 GB of it native and cold, and an
// outside reading could not tell retained native objects from buffers
// JavaScript still references. The plan's first step: a periodic reading in
// the alpha freeze recorder that splits native from JavaScript memory.

describe("the freeze recorder's memory reading", () => {
  it("records the process's own memory, split between the JavaScript heap and native memory", async () => {
    const recordPath = join(scratchDir("infinitary-memory-reading-"), "memory.jsonl");
    // A buffer JavaScript still holds is native memory it references.
    const held = Buffer.alloc(32 * 1024 * 1024, 1);
    const recorder = new MemoryRecorder({
      recordPath,
      // The system's footprint counts the heap and the native memory
      // JavaScript holds whether or not their pages are resident, so the
      // stand-in is those two plus 64 MiB that nothing in JavaScript holds.
      // Resident memory is no stand-in: a worker that has run many files
      // can hold more heap and external memory than is resident, once the
      // system compressed pages or never touched them.
      footprint: async () => {
        const { heapTotal, external } = process.memoryUsage();
        return heapTotal + external + 64 * 1024 * 1024;
      },
      build: {
        computer: "disposable test process",
        version: "0.6.2-alpha.80",
        commit: null,
        mutable: false,
      },
    });
    await recorder.read();
    const [line] = readMemoryRecord(recordPath);
    expect(line).toMatchObject({ pid: process.pid, build: { version: "0.6.2-alpha.80" } });
    expect(line?.externalBytes).toBeGreaterThanOrEqual(held.byteLength);
    expect(line?.arrayBuffersBytes).toBeGreaterThanOrEqual(held.byteLength);
    expect(line?.heapUsedBytes).toBeLessThanOrEqual(line?.heapTotalBytes ?? 0);
    const split = memorySplit(line ?? expect.unreachable());
    expect(split.javascriptBytes).toBe(line?.heapTotalBytes);
    expect(split.heldNativeBytes).toBe(line?.externalBytes);
    expect(split.unheldNativeBytes).toBe(
      (line?.footprintBytes ?? 0) - (line?.heapTotalBytes ?? 0) - (line?.externalBytes ?? 0),
    );
    held.fill(0);
  });

  it("says the footprint is unknown, never zero, when the host cannot read it", async () => {
    const recordPath = join(scratchDir("infinitary-memory-unknown-"), "memory.jsonl");
    await new MemoryRecorder({ recordPath, footprint: async () => null }).read();
    await new MemoryRecorder({
      recordPath,
      footprint: () => Promise.reject(new Error("unreadable")),
    }).read();
    const lines = readMemoryRecord(recordPath);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.footprintBytes).toBeUndefined();
      expect(line.rssBytes).toBeGreaterThan(0);
      expect(memorySplit(line).unheldNativeBytes).toBeNull();
    }
  });

  it("keeps only the newest readings, so the record never grows past its bound", async () => {
    const recordPath = join(scratchDir("infinitary-memory-bound-"), "memory.jsonl");
    let minute = 0;
    const recorder = new MemoryRecorder({
      recordPath,
      maxLines: 10,
      now: () => new Date(Date.UTC(2026, 10, 3, 12, minute++)),
    });
    for (let i = 0; i < 40; i++) await recorder.read();
    const lines = readMemoryRecord(recordPath);
    expect(lines.length).toBeGreaterThanOrEqual(10);
    expect(lines.length).toBeLessThanOrEqual(11);
    expect(lines.at(-1)?.at).toBe(new Date(Date.UTC(2026, 10, 3, 12, 39)).toISOString());
    // Oldest first, with no torn lines.
    expect(readFileSync(recordPath, "utf8").trim().split("\n")).toHaveLength(lines.length);
  });

  // INF-17278 could not say which programs took the memory before macOS paused
  // the server, since the record kept only totals. Its approved plan, piece 1:
  // "When pressure first reads critical, memory.jsonl also keeps the ten
  // largest programs by name, size and task".
  describe("as memory pressure turns critical", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    const programs = [
      { name: "com.apple.Virtua", footprintBytes: 17_179_869_184, task: "INF-17277" },
      { name: "esbuild", footprintBytes: 4_418_699_264 },
    ];
    const at = (pressure: "normal" | "warn" | "critical") => ({
      readAt: "2026-12-24T07:26:27.000Z",
      pressure,
    });

    it("takes a line naming the largest programs at the first critical reading, and none while it stays critical", async () => {
      const recordPath = join(scratchDir("infinitary-memory-critical-"), "memory.jsonl");
      const recorder = new MemoryRecorder({ recordPath, largestPrograms: async () => programs });
      for (const pressure of ["normal", "warn", "critical", "critical"] as const)
        recorder.heardSystem(at(pressure));
      // The five-minute reading, which waits behind the one the pressure asked for.
      await recorder.read();
      expect(readMemoryRecord(recordPath).map((line) => line.largestPrograms)).toEqual([
        programs,
        undefined,
      ]);
    });

    it("names them again for a later critical stretch, but not for pressure that flaps within five minutes", async () => {
      const recordPath = join(scratchDir("infinitary-memory-flaps-"), "memory.jsonl");
      const recorder = new MemoryRecorder({ recordPath, largestPrograms: async () => programs });
      let now = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      recorder.heardSystem(at("critical"));
      now += MEMORY_READING_MS - 1;
      recorder.heardSystem(at("warn"));
      recorder.heardSystem(at("critical"));
      await recorder.read();
      expect(readMemoryRecord(recordPath).filter((line) => line.largestPrograms)).toHaveLength(1);
      now += 1;
      // Critical all along is no new stretch, however long it lasts.
      recorder.heardSystem(at("critical"));
      await recorder.read();
      expect(readMemoryRecord(recordPath).filter((line) => line.largestPrograms)).toHaveLength(1);
      recorder.heardSystem(at("warn"));
      recorder.heardSystem(at("critical"));
      await recorder.read();
      expect(readMemoryRecord(recordPath).filter((line) => line.largestPrograms)).toHaveLength(2);
    });

    it("keeps the line when the programs cannot be read", async () => {
      const recordPath = join(scratchDir("infinitary-memory-unnamed-"), "memory.jsonl");
      const recorder = new MemoryRecorder({
        recordPath,
        system: () => at("critical"),
        largestPrograms: () => Promise.reject(new Error("top did not answer")),
      });
      recorder.heardSystem(at("critical"));
      await recorder.read();
      // The line the pressure asked for, then the one this test did.
      expect(
        readMemoryRecord(recordPath).map((line) => [line.system?.pressure, line.largestPrograms]),
      ).toEqual([
        ["critical", undefined],
        ["critical", undefined],
      ]);
    });

    // INF-17473, for this read too: "keep memory readings coming when one
    // footprint read never answers".
    it("keeps the line and the next reading when the programs never answer", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const recordPath = join(scratchDir("infinitary-memory-unanswering-"), "memory.jsonl");
      const recorder = new MemoryRecorder({
        recordPath,
        system: () => at("critical"),
        largestPrograms: () => new Promise(() => {}),
      });
      recorder.heardSystem(at("critical"));
      const next = recorder.read();
      await vi.advanceTimersByTimeAsync(FOOTPRINT_WAIT_MS);
      await next;
      expect(readMemoryRecord(recordPath).map((line) => line.largestPrograms)).toEqual([
        undefined,
        undefined,
      ]);
    });
  });

  // INF-16197: a merge batch's Linux run failed the alpha boot test's removal
  // of the app's folder with ENOTEMPTY after the core's dispose resolved;
  // nothing the recorder started may write there once its stop resolves.
  it("writes nothing once stopped, dropping a reading still being taken", async () => {
    const recordPath = join(scratchDir("infinitary-memory-stop-taking-"), "memory.jsonl");
    let answer: (bytes: number) => void = () => {};
    const footprint = new Promise<number>((resolve) => {
      answer = resolve;
    });
    const recorder = new MemoryRecorder({ recordPath, footprint: () => footprint });
    recorder.start();
    await recorder.stop();
    answer(process.memoryUsage().rss);
    // A reading asked for now waits behind the one being taken.
    await recorder.read();
    expect(existsSync(recordPath)).toBe(false);
  });

  // INF-17473: "keep memory readings coming when one footprint read never
  // answers". A crashed run had no reading for its last 26 minutes (INF-17458).
  describe("with a footprint read that may not answer", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const OUTCOMES = ["answers", "fails", "never answers", "answers late"] as const;
    const orders = (length: number): (typeof OUTCOMES)[number][][] =>
      length === 0
        ? [[]]
        : orders(length - 1).flatMap((order) => OUTCOMES.map((outcome) => [...order, outcome]));

    it("records every reading in order, whatever each of up to four footprint reads does", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const dir = scratchDir("infinitary-memory-unanswered-");
      const FOOTPRINT = 3_000_000_000;
      const LATE = 9_000_000_000;
      for (const [index, order] of [1, 2, 3, 4].flatMap(orders).entries()) {
        const recordPath = join(dir, `${index}.jsonl`);
        const late: (() => void)[] = [];
        let asked = 0;
        let minute = 0;
        const recorder = new MemoryRecorder({
          recordPath,
          now: () => new Date(Date.UTC(2026, 11, 24, 3, minute++)),
          footprint: () => {
            const outcome = order[asked++];
            if (outcome === "answers") return Promise.resolve(FOOTPRINT);
            if (outcome === "fails") return Promise.reject(new Error("unreadable"));
            return new Promise((resolve) => {
              if (outcome === "answers late") late.push(() => resolve(LATE));
            });
          },
        });
        const readings = order.map(() => recorder.read());
        for (const [at, reading] of readings.entries()) {
          if (order[at] === "never answers" || order[at] === "answers late") {
            while (vi.getTimerCount() === 0) await new Promise((next) => setImmediate(next));
            vi.advanceTimersByTime(FOOTPRINT_WAIT_MS);
            for (const answer of late.splice(0)) answer();
          }
          await reading;
        }
        const lines = readMemoryRecord(recordPath);
        expect(
          lines.map((line) => [line.at, line.footprintBytes]),
          order.join(", "),
        ).toEqual(
          order.map((outcome, at) => [
            new Date(Date.UTC(2026, 11, 24, 3, at)).toISOString(),
            outcome === "answers" ? FOOTPRINT : undefined,
          ]),
        );
      }
    });
  });

  // INF-17473: "with the highest heap total between readings".
  it("carries the highest heap total since the reading before, and starts over after it", async () => {
    const recordPath = join(scratchDir("infinitary-memory-peak-"), "memory.jsonl");
    const recorder = new MemoryRecorder({ recordPath });
    await recorder.read();
    // The crashed run's own swing, 809 to 1,807 MB, far over this process's heap.
    for (const megabytes of [809, 1_807, 889]) recorder.heapReached(megabytes * 1024 * 1024 * 8);
    await recorder.read();
    recorder.heapReached(0);
    await recorder.read();
    const [first, second, third] = readMemoryRecord(recordPath);
    expect(first?.heapPeakBytes).toBeUndefined();
    expect(second?.heapPeakBytes).toBe(1_807 * 1024 * 1024 * 8);
    expect(third?.heapPeakBytes).toBe(third?.heapTotalBytes);
  });
});
