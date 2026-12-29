import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Held } from "./loadRunCalls";
import { LoadStoreFailure, stopCauseOf } from "./loadStopped";

/** The line's saved files in the order a round writes them (`LoadSaves`). */
export type LoadFiles = { places: string; holds: string; ended: string };

/**
 * Writes the line's holds, and the restart places and ended runs beside them,
 * off the main thread: on a disk other programs kept busy, one rename of the
 * holds held the app for 15 seconds (INF-20326). The line changes in memory at
 * once, and whoever tells a caller of a change waits for `landed` first.
 *
 * One round runs at a time and takes every file's newest text. It writes the
 * places before the holds that no longer list their runs, and the ended runs
 * after, so an end of the app between two writes loses no place.
 */
export class LoadSaves {
  private readonly unsaved = new Map<string, string>();
  private readonly order: readonly string[];
  private newest: readonly Held[] = [];
  /** Counts the holds given, and the newest of them that is on the disk. */
  private given = 0;
  private kept = 0;
  private round?: Promise<void>;
  /** Whether the files' folders are there; a round after a refused write looks again. */
  private made = false;
  /** A text arrived after the running round took its own. */
  private more = false;
  private diskText = "";
  /** The holds as the disk has them. */
  onDisk: readonly Held[] = [];

  constructor(private readonly files: LoadFiles) {
    this.order = [files.places, files.holds, files.ended];
  }

  /** The holds the line opened with, which its file already has. */
  opened(held: readonly Held[]): void {
    this.newest = held;
    this.landedWith(held, JSON.stringify(held));
  }

  holds(next: readonly Held[]): void {
    this.newest = next;
    this.given++;
    const text = JSON.stringify(next);
    if (!this.round && text === this.diskText) {
      this.unsaved.delete(this.files.holds);
      this.kept = this.given;
      return;
    }
    this.add(this.files.holds, text);
  }

  /** Writes these holds whatever the disk is thought to have: only a write tells whether it takes one again. */
  retry(held: readonly Held[]): void {
    this.newest = held;
    this.given++;
    this.add(this.files.holds, JSON.stringify(held));
  }

  /** A best-effort file: one the disk refuses waits for the next round. */
  beside(file: "places" | "ended", text: string): void {
    this.add(this.files[file], text);
  }

  /** Whether the newest holds are not on the disk yet. */
  get behind(): boolean {
    return this.kept < this.given;
  }

  /** Whether the holds on the disk have this run as running. */
  savedRunning(id: string): boolean {
    return this.onDisk.some((row) => row.id === id && row.state === "running");
  }

  /**
   * Resolves once every hold given before the call is on the disk, trying again
   * what an earlier round could not write; rejects with `LoadStoreFailure`.
   */
  async landed(): Promise<void> {
    const wanted = this.given;
    while (this.kept < wanted) await this.start();
  }

  /** Resolves once nothing is being written: a quit waits for it. */
  async written(): Promise<void> {
    while (this.round) await this.round.catch(() => {});
  }

  private add(file: string, text: string): void {
    this.unsaved.set(file, text);
    this.more = true;
    // Whoever needs the outcome asks `landed`.
    this.start().catch(() => {});
  }

  private start(): Promise<void> {
    this.round ??= this.write().finally(() => {
      this.round = undefined;
      if (this.more) this.start().catch(() => {});
    });
    return this.round;
  }

  private async write(): Promise<void> {
    // The changes one pass makes in this turn go to the disk together.
    await Promise.resolve();
    this.more = false;
    const texts = new Map(this.unsaved);
    this.unsaved.clear();
    const held = this.newest;
    const version = this.given;
    const make = !this.made;
    this.made = true;
    const putBack = (file: string) => {
      const text = texts.get(file);
      if (text !== undefined && !this.unsaved.has(file)) this.unsaved.set(file, text);
    };
    for (const file of this.order) {
      const text = texts.get(file);
      if (text === undefined) continue;
      try {
        if (make) await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const temporary = `${file}.new`;
        await writeFile(temporary, text, { mode: 0o600 });
        await rename(temporary, file);
      } catch (error) {
        this.made = false;
        putBack(file);
        if (file !== this.files.holds) continue;
        // An ended run saved while its hold still is would read as ending twice.
        putBack(this.files.ended);
        throw new LoadStoreFailure(stopCauseOf(error), { cause: error });
      }
      if (file === this.files.holds) {
        this.kept = version;
        this.landedWith(held, text);
      }
    }
  }

  private landedWith(held: readonly Held[], text: string): void {
    this.diskText = text;
    this.onDisk = held;
  }
}
