import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { lstat, statSync, watch } from "node:fs";
import { basename, join } from "node:path";
import { hostEnv } from "./hostEnv";
import { loadBinProgram } from "./loadBin";

/**
 * How the app watches a folder on every system. Windows and Linux watch with
 * `fs.watch`. A Mac watches through a small program of the app's own
 * (scripts/folder-watch.c), because `fs.watch` can hold the main thread there
 * for as long as the file change service takes to come back after a restart,
 * whichever thread opened the watch (docs/fseventsd.md, "The app's own
 * folder watches").
 */

export type FolderWatcher = {
  on(event: "error", heard: (error: Error) => void): unknown;
  close(): void;
  unref(): unknown;
};

export type FolderWatchOptions = {
  /** Also what the folder's own folders hold. */
  recursive?: boolean;
  persistent?: boolean;
  /** A name inside the folder that is never told, such as one in a temporary folder. */
  ignore?: (name: string) => boolean;
};

/** A changed name inside the folder, or null when any name in it may have changed. */
export type FolderChanged = (event: string, name: string | null) => void;

export const FOLDER_WATCH_HELPER = "infinitary-folder-watch";

let shared: FolderWatchProgram | null = null;

/** Has every later folder watch of this process go through the Mac program this build ships. */
export function watchFoldersThrough(app: Parameters<typeof loadBinProgram>[0]): void {
  shared = new FolderWatchProgram(loadBinProgram(app, FOLDER_WATCH_HELPER));
}

/** The program this process watches through, for a thread that starts its own; undefined where `fs.watch` does it. */
export function folderWatchProgram(): string | undefined {
  return shared?.givenUp ? undefined : shared?.program;
}

/** Watches a folder; throws, as `fs.watch` does, when it is not there. */
export function watchFolder(
  dir: string,
  options: FolderWatchOptions,
  changed: FolderChanged,
): FolderWatcher {
  if (!shared || shared.givenUp) return watch(dir, options, changed);
  // The program could only say so later, and a caller may watch another folder instead.
  statSync(dir);
  return shared.watch(dir, options, changed);
}

/** Splits a stream of zero-ended records, however its chunks cut them. */
export function zeroEndedRecords(heard: (record: string) => void): (chunk: Buffer) => void {
  let open: Buffer[] = [];
  return (chunk) => {
    let from = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, from)) {
      const last = chunk.subarray(from, end);
      from = end + 1;
      if (open.length === 0) heard(last.toString("utf8"));
      else {
        const record = Buffer.concat([...open, last]).toString("utf8");
        open = [];
        heard(record);
      }
    }
    if (from < chunk.length) open.push(chunk.subarray(from));
  };
}

/** Starts in a row that ended early before the process watches its folders itself. */
const STARTS = 4;
const RESTART_MS = 1_000;
/** A program that ran this long ended for a new reason, so its starts count from none again. */
const STEADY_MS = 60_000;

class ProgramWatcher extends EventEmitter implements FolderWatcher {
  /** Its next `s` follows a start in which changes went unheard. */
  missed = false;
  private own: FolderWatcher | null = null;
  private closed = false;

  constructor(
    readonly dir: string,
    readonly options: FolderWatchOptions,
    readonly changed: FolderChanged,
    private readonly end: () => void,
  ) {
    super();
  }

  close(): void {
    this.closed = true;
    this.end();
    this.own?.close();
  }

  /** Neither the program nor a watch of this process's own keeps it running. */
  unref(): this {
    return this;
  }

  watchHere(): void {
    try {
      const own = basename(this.dir);
      this.own = watch(this.dir, { ...this.options, persistent: false }, (event, name) => {
        if (name !== own) {
          this.changed(event, name);
          return;
        }
        // `fs.watch` names a change of the watched folder itself by the folder's
        // own name, such as a Mac's late word of its creation, and the program
        // never tells one. A child of that name is told while it is there; only
        // its removal goes unheard.
        lstat(join(this.dir, name), (error) => {
          if (!error && !this.closed) this.changed(event, name);
        });
      });
      this.own.on("error", (error) => this.emit("error", error));
      this.changed("rename", null);
    } catch (error) {
      this.emit("error", error);
    }
  }
}

/**
 * The Mac program and the watches it holds. It starts with the first watch
 * and ends with the last; ended early, it is started again and each watcher
 * then told that any name may have changed. One that is missing or keeps
 * ending is given up, and its watchers go on with `fs.watch`.
 */
export class FolderWatchProgram {
  private readonly watchers = new Map<number, ProgramWatcher>();
  private child: ChildProcess | null = null;
  private restart: NodeJS.Timeout | null = null;
  private nextId = 1;
  private starts = 0;
  givenUp = false;

  constructor(
    readonly program: string,
    private readonly restartMs = RESTART_MS,
  ) {}

  watch(dir: string, options: FolderWatchOptions, changed: FolderChanged): FolderWatcher {
    const id = this.nextId++;
    const watcher = new ProgramWatcher(dir, options, changed, () => {
      if (!this.watchers.delete(id)) return;
      if (this.watchers.size === 0) this.stop();
      else this.ask(`u${id}`);
    });
    this.watchers.set(id, watcher);
    if (this.child) this.askFor(id, watcher);
    else if (!this.restart) this.start();
    return watcher;
  }

  private ask(request: string): void {
    this.child?.stdin?.write(`${request}\0`);
  }

  private askFor(id: number, watcher: ProgramWatcher): void {
    this.ask(`w${id} ${watcher.options.recursive ? "r" : "f"} ${watcher.dir}`);
  }

  private start(): void {
    this.starts += 1;
    const startedAt = Date.now();
    const child = spawn(this.program, [], {
      env: hostEnv(),
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.child = child;
    let over = false;
    const ended = (missing: boolean) => {
      if (over) return;
      over = true;
      if (this.child !== child) return;
      this.child = null;
      if (Date.now() - startedAt >= STEADY_MS) this.starts = 0;
      if (missing || this.starts >= STARTS) this.giveUp();
      else this.startAgain();
    };
    child.once("error", (error: NodeJS.ErrnoException) => ended(error.code === "ENOENT"));
    child.once("exit", () => ended(false));
    // A write to a program that just ended: its exit says so.
    child.stdin.on("error", () => {});
    child.stdout.on(
      "data",
      zeroEndedRecords((record) => {
        if (this.child === child) this.hear(record);
      }),
    );
    child.unref();
    (child.stdin as unknown as { unref: () => void }).unref();
    (child.stdout as unknown as { unref: () => void }).unref();
    for (const [id, watcher] of this.watchers) this.askFor(id, watcher);
  }

  private giveUp(): void {
    // i18n-exempt: a developer log line.
    console.warn(`[folder watch] ${this.program} does not run; this process watches by itself`);
    this.givenUp = true;
    const left = [...this.watchers.values()];
    this.watchers.clear();
    for (const watcher of left) watcher.watchHere();
  }

  private startAgain(): void {
    for (const watcher of this.watchers.values()) watcher.missed = true;
    this.restart = setTimeout(() => {
      this.restart = null;
      this.start();
    }, this.restartMs);
    this.restart.unref();
  }

  private stop(): void {
    if (this.restart) clearTimeout(this.restart);
    this.restart = null;
    this.starts = 0;
    const child = this.child;
    this.child = null;
    // It ends when its input does.
    child?.stdin?.end();
  }

  private hear(record: string): void {
    const space = record.indexOf(" ");
    const id = Number(record.slice(1, space === -1 ? undefined : space));
    const watcher = this.watchers.get(id);
    if (!watcher) return;
    const kind = record[0];
    if (kind === "c") {
      const name = record.slice(space + 1);
      if (!watcher.options.ignore?.(name)) watcher.changed("rename", name);
    } else if (kind === "l" || (kind === "s" && watcher.missed)) {
      watcher.missed = false;
      watcher.changed("rename", null);
    } else if (kind === "f") {
      this.watchers.delete(id);
      if (this.watchers.size === 0) this.stop();
      watcher.emit("error", new Error(`could not watch ${watcher.dir}`));
    }
  }
}
