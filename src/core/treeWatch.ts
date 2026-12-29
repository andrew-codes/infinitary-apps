import { EventEmitter } from "node:events";
import type { FolderWatcher } from "./folderWatch";
import { hostPlatform } from "./platform";
import { type WatchHeard, type WatchPlace, WatchThread, watchHere } from "./standby/watchThread";

/**
 * Folder names a tree watch never enters: installed packages and a
 * repository's history, which can hold tens of thousands of entries and
 * which no watcher of a person's own folder reads.
 */
export const TREE_SKIPPED: readonly string[] = [".git", "node_modules"];

export type TreeWatchOptions = {
  /** Runs the watch on a thread of its own; by default only on Linux. */
  apart?: boolean;
};

class TreeWatcher extends EventEmitter implements FolderWatcher {
  stop: () => void = () => {};

  close(): void {
    this.stop();
    this.stop = () => {};
  }

  /** The watch keeps no process running on any thread. */
  unref(): this {
    return this;
  }

  fail(why: string): void {
    this.close();
    // An error with no listener would throw from inside the watch's callback.
    if (this.listenerCount("error") > 0) this.emit("error", new Error(why));
  }
}

/**
 * Watches a folder and everything in it but `TREE_SKIPPED`, telling
 * `changed` each path that changed, or null when anything may have.
 * A folder that is not there throws on the calling thread, as `fs.watch`
 * does, and emits `error` on a thread of its own, which says so only later;
 * `error` also follows a watch that stopped after it opened.
 *
 * On Linux Node watches a folder recursively with its own code on the
 * thread that opened the watch, tracking every entry under it, and the
 * removal of each entry goes over that whole list: removing a folder of
 * 24,000 entries held the main thread for 12 s, so nothing was answered and
 * a stop was not heard. There the watch runs on a thread of its own
 * (`WatchThread`), and the skipped names are never entered on any system.
 */
export function watchTree(
  dir: string,
  changed: (abs: string | null) => void,
  options: TreeWatchOptions = {},
): FolderWatcher {
  const watcher = new TreeWatcher();
  const places: WatchPlace[] = [{ dir, recursive: true, inTasks: false, skipNames: TREE_SKIPPED }];
  let opening: string | undefined;
  const heard: WatchHeard = {
    touched: (paths) => {
      for (const abs of paths) changed(abs);
    },
    lost: () => changed(null),
    failed: (_dir, why) => {
      opening ??= why;
      watcher.fail(why);
    },
    broke: (_dir, why) => watcher.fail(why),
  };
  if (options.apart ?? hostPlatform() === "linux") {
    const thread = new WatchThread(places, [], heard, (why) => watcher.fail(why));
    watcher.stop = () => thread.close();
    return watcher;
  }
  const stop = watchHere(places, [], heard);
  if (opening !== undefined) {
    stop();
    throw new Error(opening);
  }
  watcher.stop = stop;
  return watcher;
}
