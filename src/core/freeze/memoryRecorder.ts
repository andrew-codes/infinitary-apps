import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getHeapStatistics } from "node:v8";
import { type SourceIdentity, sourceIdentitySchema } from "@shared/selfSource";
import { z } from "zod";
import { type SystemMemory, systemMemorySchema } from "./systemMemory";

/**
 * The freeze recorder's memory reading (docs/freeze-recorder.md, "The memory
 * reading"; INF-2392's plan). Every `MEMORY_READING_MS` the main thread reads
 * its own memory, split between what the JavaScript heap holds and what lies
 * outside it, and appends one line to a bounded local record. INF-2392 found
 * the main process holding 9 GB, most of it native and cold, and could not
 * tell from outside the app which kind it was; a line here tells the two
 * apart in the affected process itself.
 */

/**
 * How often the main thread reads its memory. The growth INF-2392 measured
 * was about 80 to 190 MB an hour, so a reading every five minutes shows its
 * slope within the hour while costing the main thread nothing it feels.
 */
export const MEMORY_READING_MS = 5 * 60_000;
/**
 * How long a reading waits for the footprint, which the system answers in
 * milliseconds, and again for the largest programs when it names them. One
 * that never answered stopped every later reading, and a run that crashed out
 * of memory had none for its last 26 minutes (INF-17458).
 */
export const FOOTPRINT_WAIT_MS = 10_000;
/** The record keeps the newest week of readings; older ones drop, so it never grows past this. */
export const MEMORY_RECORD_MAX_LINES = (7 * 24 * 60 * 60_000) / MEMORY_READING_MS;

/**
 * One program's memory: the name the system lists, never its command line,
 * and the open task it belongs to, if any.
 */
const programMemorySchema = z.object({
  name: z.string(),
  footprintBytes: z.number().int().nonnegative(),
  task: z.string().optional(),
});
export type ProgramMemory = z.infer<typeof programMemorySchema>;

/**
 * One reading, every figure in bytes. `footprintBytes` is the process's
 * physical footprint as the system counts it, compressed and swapped memory
 * included (macOS's `phys_footprint`, what Activity Monitor shows); it is
 * absent where the host cannot read it, never zero. `rssBytes` is resident
 * memory only, which leaves out what the system compressed or swapped. The
 * JavaScript heap is `heapTotalBytes` (`heapUsedBytes` of it live), and
 * `heapPeakBytes` the highest that total was since the reading before, absent
 * where nothing follows the heap between readings;
 * `externalBytes` is native memory JavaScript objects still hold, such as
 * buffers, `arrayBuffersBytes` the part of that in array buffers. What lies
 * outside both is native memory no JavaScript object holds.
 */
export const memoryLineSchema = z.object({
  at: z.string(),
  pid: z.number().int(),
  uptimeS: z.number().int().nonnegative(),
  build: sourceIdentitySchema.optional(),
  footprintBytes: z.number().int().nonnegative().optional(),
  rssBytes: z.number().int().nonnegative(),
  heapTotalBytes: z.number().int().nonnegative(),
  heapUsedBytes: z.number().int().nonnegative(),
  heapPeakBytes: z.number().int().nonnegative().optional(),
  externalBytes: z.number().int().nonnegative(),
  arrayBuffersBytes: z.number().int().nonnegative(),
  mallocedBytes: z.number().int().nonnegative(),
  // The whole computer's newest memory reading, from the freeze recorder's
  // watchdog; absent when no watchdog runs or it has not read one yet.
  system: systemMemorySchema.optional(),
  // The programs holding the most memory, largest first: only on the line
  // taken as the Mac's memory pressure turned critical.
  largestPrograms: z.array(programMemorySchema).optional(),
});
export type MemoryLine = z.infer<typeof memoryLineSchema>;

/** A reading's split: the JavaScript heap, native memory JavaScript holds, and native memory nothing in JavaScript holds. */
export type MemorySplit = {
  javascriptBytes: number;
  heldNativeBytes: number;
  /** Unknown, never zero, when the reading has no footprint. */
  unheldNativeBytes: number | null;
};

export function memorySplit(line: MemoryLine): MemorySplit {
  return {
    javascriptBytes: line.heapTotalBytes,
    heldNativeBytes: line.externalBytes,
    unheldNativeBytes:
      line.footprintBytes === undefined
        ? null
        : Math.max(0, line.footprintBytes - line.heapTotalBytes - line.externalBytes),
  };
}

export async function readMemory(options: {
  now: () => Date;
  footprint?: () => Promise<number | null>;
  build?: SourceIdentity;
  system?: () => SystemMemory | undefined;
  /** The highest heap total seen since the last reading; undefined where nothing follows it. */
  heapPeak?: () => number | undefined;
  largestPrograms?: () => Promise<ProgramMemory[] | null>;
}): Promise<MemoryLine> {
  const largest = await answerInTime(options.largestPrograms);
  const footprint = await answerInTime(options.footprint);
  const usage = process.memoryUsage();
  const heap = getHeapStatistics();
  const whole = (bytes: number) => Math.max(0, Math.round(bytes));
  const system = options.system?.();
  const peak = options.heapPeak?.();
  return {
    at: options.now().toISOString(),
    pid: process.pid,
    uptimeS: Math.floor(process.uptime()),
    ...(options.build ? { build: options.build } : {}),
    ...(footprint !== null && Number.isFinite(footprint) && footprint > 0
      ? { footprintBytes: whole(footprint) }
      : {}),
    rssBytes: whole(usage.rss),
    heapTotalBytes: whole(usage.heapTotal),
    heapUsedBytes: whole(usage.heapUsed),
    ...(peak !== undefined ? { heapPeakBytes: whole(Math.max(peak, usage.heapTotal)) } : {}),
    externalBytes: whole(usage.external),
    arrayBuffersBytes: whole(usage.arrayBuffers),
    mallocedBytes: whole(heap.malloced_memory),
    ...(system ? { system } : {}),
    ...(largest?.length ? { largestPrograms: largest } : {}),
  };
}

/** What `read` answers, or null when it fails or does not answer within `FOOTPRINT_WAIT_MS`. */
async function answerInTime<T>(read?: () => Promise<T | null>): Promise<T | null> {
  if (!read) return null;
  let wait: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<null>((resolve) => {
        wait = setTimeout(resolve, FOOTPRINT_WAIT_MS, null);
        wait.unref();
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(wait);
  }
}

/**
 * Takes a reading at start and every `MEMORY_READING_MS` after, appending
 * each to the record and keeping its newest `MEMORY_RECORD_MAX_LINES`, and
 * one more, naming the largest programs, as memory pressure turns critical. A
 * failed read or write loses that reading and never the app.
 */
export class MemoryRecorder {
  private timer: ReturnType<typeof setInterval> | undefined;
  private lines = -1;
  private writing: Promise<void> = Promise.resolve();
  private stopped = false;
  private heapPeak: number | undefined;
  /** The reading being written to the record, which stopping waits for. */
  private appending: Promise<void> | undefined;
  private pressure: SystemMemory["pressure"];
  /** When the largest programs were last asked for, on the monotonic clock. */
  private programsAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly options: {
      recordPath: string;
      build?: SourceIdentity;
      footprint?: () => Promise<number | null>;
      system?: () => SystemMemory | undefined;
      largestPrograms?: () => Promise<ProgramMemory[] | null>;
      now?: () => Date;
      maxLines?: number;
    },
  ) {}

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => void this.read(), MEMORY_READING_MS);
    this.timer.unref();
    void this.read();
  }

  /**
   * Takes no more readings, and resolves once a reading already being
   * written is in the record: nothing writes the record after that. A
   * reading still being taken is dropped, so a footprint read that never
   * answers holds no stop.
   */
  stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.stopped = true;
    return this.appending ?? Promise.resolve();
  }

  /**
   * Notes the highest heap total since the last call, 0 when nothing raised
   * it: a heap grows until a collection, so its size as each one began is
   * every peak there was.
   */
  heapReached(bytes: number): void {
    this.heapPeak = Math.max(this.heapPeak ?? 0, bytes);
  }

  /**
   * Hears each reading of the whole computer's memory. The first critical one
   * after any other takes a line with the largest programs at once, since a
   * server that macOS pauses or ends minutes later records nothing more.
   * Pressure that flaps asks at most once every `MEMORY_READING_MS`.
   */
  heardSystem(system: SystemMemory): void {
    if (system.pressure === undefined) return;
    const turned = system.pressure === "critical" && this.pressure !== "critical";
    this.pressure = system.pressure;
    if (!turned || !this.options.largestPrograms) return;
    const now = performance.now();
    if (now - this.programsAt < MEMORY_READING_MS) return;
    this.programsAt = now;
    void this.read(true);
  }

  /** Take one reading now and append it, with the largest programs when asked; resolves once it is written. */
  read(programs = false): Promise<void> {
    const next = this.writing.then(async () => {
      try {
        const line = await readMemory({
          now: this.options.now ?? (() => new Date()),
          ...(this.options.footprint ? { footprint: this.options.footprint } : {}),
          ...(this.options.build ? { build: this.options.build } : {}),
          ...(this.options.system ? { system: this.options.system } : {}),
          heapPeak: () => {
            const peak = this.heapPeak;
            if (peak !== undefined) this.heapPeak = 0;
            return peak;
          },
          ...(programs && this.options.largestPrograms
            ? { largestPrograms: this.options.largestPrograms }
            : {}),
        });
        if (this.stopped) return;
        this.appending = this.append(line).catch(() => {});
        await this.appending;
        this.appending = undefined;
      } catch {
        // A reading that cannot be taken or written is lost; the next one still runs.
      }
    });
    this.writing = next;
    return next;
  }

  private async append(line: MemoryLine): Promise<void> {
    const path = this.options.recordPath;
    const max = this.options.maxLines ?? MEMORY_RECORD_MAX_LINES;
    if (this.lines < 0) this.lines = existing(path).length;
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(line)}\n`, "utf8");
    this.lines += 1;
    // Trimmed once a tenth over, so the whole file is rewritten rarely.
    if (this.lines > max + Math.ceil(max / 10)) {
      const kept = existing(path).slice(-max);
      await writeFile(path, kept.map((each) => `${each}\n`).join(""), "utf8");
      this.lines = kept.length;
    }
  }
}

function existing(path: string): string[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((each) => each.trim() !== "");
}

/** The record's readings, oldest first; a torn or foreign line is skipped. */
export function readMemoryRecord(path: string): MemoryLine[] {
  return existing(path).flatMap((each) => {
    try {
      const parsed = memoryLineSchema.safeParse(JSON.parse(each));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}
