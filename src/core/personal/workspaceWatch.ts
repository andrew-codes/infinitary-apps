import { realpathSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { FolderWatcher } from "../folderWatch";
import { watchTree } from "../treeWatch";
import { errorText } from "./errorText";
import { isPanelFolder } from "./liveWorkspace";
import type { PersonalExtensionsOptions } from "./personalExtensionsOptions";

const DEBOUNCE_MS = 150;
const POLL_MS = 500;
/** How long the workspace is read again after the last sign of activity. */
const SETTLE_MS = 5_000;

/** What the workspace watch reads of the personal extension host, and the host's rescan. */
export type WorkspaceWatchHost = {
  options: PersonalExtensionsOptions;
  log: (message: string) => void;
  readonly enabled: boolean;
  readonly disposed: boolean;
  refresh: () => Promise<void>;
};

/**
 * The watch on the personal workspace: a change rescans it after a short
 * debounce.
 * The watch (../treeWatch.ts) skips installed packages and `.git`, and
 * runs on a thread of its own on Linux, where a large removal on the main
 * thread held it for seconds. It can miss a save on a Mac: a new watch
 * hears nothing for its first moment, and the system drops changes when
 * the disk is busy without naming them. A missed save
 * would leave the old panel drawing, so for a few seconds after each
 * sign of activity (the watch opening, a folder event, a crewmate's
 * write) the source mtimes are read again on a short clock, and once
 * more when a window comes to the front. At rest no clock runs.
 */
export class WorkspaceWatch {
  private watcher: FolderWatcher | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private settle: ReturnType<typeof setInterval> | null = null;
  private settleUntil = 0;
  /** What the rails were last built from, as `workspaceFingerprint` read it; the host sets it. */
  lastFingerprint = "";

  constructor(private readonly host: WorkspaceWatchHost) {}

  windowFocused(): void {
    if (!this.watcher) return;
    void this.pollWorkspace();
  }

  stopWatching(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    if (this.settle) clearInterval(this.settle);
    this.settle = null;
  }

  startWatching(): void {
    let dir = this.host.options.workspaceDir;
    try {
      dir = realpathSync(dir);
    } catch {
      // The path we have is still watchable if realpath cannot resolve it.
    }
    try {
      this.watcher = watchTree(dir, () => {
        this.scheduleRefresh();
        this.lookAgain();
      });
      this.watcher.on("error", (error) => {
        this.host.log(`personal workspace: watcher stopped: ${errorText(error)}`);
        this.pollWithoutWatch();
      });
      // A save just after the watch opens is not reported.
      this.lookAgain();
    } catch (error) {
      this.host.log(
        `personal workspace: cannot watch ${this.host.options.workspaceDir}: ${errorText(error)}`,
      );
      this.pollWithoutWatch();
    }
  }

  // A workspace at rest costs nothing while its watch holds: the clock runs only without one.
  private pollWithoutWatch(): void {
    this.watcher?.close();
    this.watcher = null;
    const pollMs = this.host.options.pollMs ?? POLL_MS;
    if (this.settle) clearInterval(this.settle);
    this.settle = null;
    if (this.poll || pollMs <= 0 || this.host.disposed) return;
    this.poll = setInterval(() => void this.pollWorkspace(), pollMs);
    this.poll.unref?.();
  }

  // The clock that backs the watch up runs only until SETTLE_MS after the
  // last sign of activity, so a workspace at rest wakes nothing.
  lookAgain(): void {
    const pollMs = this.host.options.pollMs ?? POLL_MS;
    if (!this.watcher || this.poll || pollMs <= 0 || this.host.disposed) return;
    this.settleUntil = Date.now() + (this.host.options.settleMs ?? SETTLE_MS);
    if (this.settle) return;
    this.settle = setInterval(() => {
      if (Date.now() < this.settleUntil) {
        void this.pollWorkspace();
        return;
      }
      if (this.settle) clearInterval(this.settle);
      this.settle = null;
    }, pollMs);
    this.settle.unref?.();
  }

  private scheduleRefresh(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.host.refresh();
    }, this.host.options.debounceMs ?? DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  private async pollWorkspace(): Promise<void> {
    if (!this.host.enabled || this.host.disposed) return;
    const fingerprint = await this.workspaceFingerprint();
    if (fingerprint === this.lastFingerprint) return;
    this.lookAgain();
    void this.host.refresh();
  }

  /** mtime+size of every non-hidden file under each loaded extension. */
  async workspaceFingerprint(): Promise<string> {
    const ids = await this.discover();
    const parts: string[] = [];
    for (const id of ids) {
      await walkSourceStats(join(this.host.options.workspaceDir, id), id, parts);
    }
    return parts.join("\n");
  }

  async discover(): Promise<string[]> {
    return (await this.folders()) ?? [];
  }

  /** The panel folders there are now, or null when the workspace could not be read. */
  async folders(): Promise<string[] | null> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(this.host.options.workspaceDir, { withFileTypes: true });
    } catch {
      return null;
    }
    const ids: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (await isPanelFolder(entry.name, join(this.host.options.workspaceDir, entry.name))) {
        ids.push(entry.name);
      }
    }
    return ids.sort();
  }
}

async function walkSourceStats(dir: string, rel: string, parts: string[]): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const path = join(dir, entry.name);
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await walkSourceStats(path, child, parts);
    else if (entry.isFile()) {
      try {
        const info = await stat(path);
        parts.push(`${child}:${info.mtimeMs}:${info.size}`);
      } catch {
        // The file left between readdir and stat; skip it.
      }
    }
  }
}
