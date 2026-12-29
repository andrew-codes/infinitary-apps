import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writePrivate } from "../devices/identity";

/**
 * What the guard keeps in the server's data folder (docs/run.md, "When the
 * system pauses it"): when it last ended a server here, and each wake or
 * restart Activity has not been told of yet. The guard alone writes it, so
 * a restart is on disk before the server it ends is gone, and the next
 * server tells it.
 */
export const SILENCE_RECORD_FILE = "silence-guard.json";

/** After one restart, the next within this time is left to the person. */
export const ONE_RESTART_WITHIN_MS = 3_600_000;

/** The most lines kept for a home that stays out of reach. */
const UNTOLD_MAX = 20;

const eventSchema = z.object({
  id: z.string(),
  outcome: z.enum(["woken", "restarted"]),
  silentMs: z.number().int().nonnegative(),
  /** The server it was about, by its start. */
  run: z.string(),
});
export type SilenceEvent = z.infer<typeof eventSchema>;

const recordSchema = z.object({
  version: z.literal(1),
  restarts: z.array(z.number()),
  untold: z.array(eventSchema),
});
type SilenceRecord = z.infer<typeof recordSchema>;

export class SilenceRecordFile {
  private constructor(
    private readonly path: string,
    private readonly run: string,
    /** Null where the file is another version's or could not be read, and then it is never written. */
    private record: SilenceRecord | null,
  ) {}

  static async open(dataDir: string, run: string): Promise<SilenceRecordFile> {
    const path = join(dataDir, SILENCE_RECORD_FILE);
    const file = new SilenceRecordFile(path, run, await read(path));
    // A restart named for the server that still runs never happened: the guard that wrote it ended first.
    for (const event of file.untold)
      if (event.outcome === "restarted" && event.run === run) file.told(event.id);
    return file;
  }

  get untold(): readonly SilenceEvent[] {
    return this.record?.untold ?? [];
  }

  /** Whether another restart now would leave the last one an hour behind; false where that cannot be told. */
  mayRestart(now: number): boolean {
    // A time ahead of now, as after a clock change, counts as recent.
    return this.record?.restarts.every((at) => now - at >= ONE_RESTART_WITHIN_MS) ?? false;
  }

  /** Keeps a wake that worked. False where it could not be written. */
  woken(silentMs: number): boolean {
    return this.add("woken", silentMs) !== null;
  }

  /** Keeps a restart before it is made; null where it could not be written, and then none is made. */
  restarting(silentMs: number, now: number): string | null {
    return this.add("restarted", silentMs, now);
  }

  /** Takes back a restart that was not made. */
  notRestarted(id: string, now: number): void {
    if (!this.record) return;
    this.write({
      ...this.record,
      restarts: this.record.restarts.filter((at) => at !== now),
      untold: this.record.untold.filter((event) => event.id !== id),
    });
  }

  told(id: string): void {
    if (!this.record) return;
    this.write({ ...this.record, untold: this.record.untold.filter((event) => event.id !== id) });
  }

  private add(outcome: SilenceEvent["outcome"], silentMs: number, now?: number): string | null {
    if (!this.record) return null;
    const event = { id: randomUUID(), outcome, silentMs: Math.round(silentMs), run: this.run };
    const restarts =
      now === undefined
        ? this.record.restarts
        : [...this.record.restarts.filter((at) => now - at < ONE_RESTART_WITHIN_MS), now];
    const kept = { ...this.record, restarts, untold: [...this.record.untold, event] };
    return this.write({ ...kept, untold: kept.untold.slice(-UNTOLD_MAX) }) ? event.id : null;
  }

  private write(record: SilenceRecord): boolean {
    try {
      writePrivate(this.path, `${JSON.stringify(record)}\n`);
      this.record = record;
      return true;
    } catch {
      return false;
    }
  }
}

async function read(path: string): Promise<SilenceRecord | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { version: 1, restarts: [], untold: [] }
      : null;
  }
  try {
    const value: unknown = JSON.parse(text);
    if ((value as { version?: unknown } | null)?.version !== 1) return null;
    return recordSchema.parse(value);
  } catch {
    // A damaged file may have named a restart a moment ago, so it counts as one now.
    return { version: 1, restarts: [Date.now()], untold: [] };
  }
}

/** Whether `dataDir` takes a small file and gives it back as written. */
export async function folderAnswers(dataDir: string): Promise<boolean> {
  const path = join(dataDir, `silence-guard-${process.pid}.check`);
  const text = randomUUID();
  try {
    writePrivate(path, text);
    return (await readFile(path, "utf8")) === text;
  } catch {
    return false;
  } finally {
    // One that stays is written over by the next check.
    await rm(path, { force: true }).catch(() => {});
  }
}
