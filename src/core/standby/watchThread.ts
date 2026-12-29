import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { watchFolder } from "../folderWatch";
import { hostEnv } from "../hostEnv";
import { CHANGED_PER_MESSAGE } from "./lookThread";

/** A folder of the record the stream watches. */
export type WatchPlace = {
  dir: string;
  recursive: boolean;
  /** It holds tasks' folders (`crewmates/`), whose own temporary and move folders the watch skips. */
  inTasks: boolean;
  /** Folder names the watch never enters at any depth, such as `node_modules`. */
  skipNames?: readonly string[];
};

/** What a watch tells the stream. */
export type WatchHeard = {
  /** Files or folders the watch named, by absolute path. */
  touched: (paths: string[]) => void;
  /** The watch could not say what changed, or failed: a look over the record finds it. */
  lost: () => void;
  /** A folder that could not be watched; the look over the record covers it instead. */
  failed: (dir: string, why: string) => void;
  /** A watch that stopped after it opened, told after `lost`; it names nothing more. */
  broke?: (dir: string, why: string) => void;
};

/**
 * The watch's code, as plain JavaScript both the main thread
 * (`watchHere`) and a worker thread (`WatchThread`) run, so the two open
 * the same watches with the same folders skipped.
 *
 * The skip goes through the watch's own `ignore`, never a filter here after
 * an event: Node's recursive watch on Linux lists and tracks every entry under
 * its folder, so a task's temporary folder filled with packages costs the
 * watch for each of them, and their removal costs it the whole list for
 * each entry removed (#1697). An ignored folder is never entered.
 */
const CORE = `
function openWatches(fs, path, places, skipped, persistent, heard) {
  const skip = new Set(skipped);
  const inTask = (name) => {
    const parts = name.split(/[\\\\/]/);
    return parts.length >= 2 && skip.has(parts[1]);
  };
  const watchers = [];
  for (const place of places) {
    const options = { recursive: place.recursive, persistent };
    const names = new Set(place.skipNames || []);
    const named = (name) => name.split(/[\\\\/]/).some((part) => names.has(part));
    if (place.inTasks || names.size > 0)
      options.ignore = (name) => (place.inTasks && inTask(name)) || named(name);
    try {
      const watcher = fs.watch(place.dir, options, (_event, name) => {
        if (name === null) return heard.lost();
        heard.touched(path.join(place.dir, name.toString()));
      });
      watcher.on("error", (error) => {
        heard.lost();
        if (heard.broke) heard.broke(place.dir, String(error));
      });
      watchers.push(watcher);
    } catch (error) {
      heard.failed(place.dir, String(error));
    }
  }
  return () => {
    for (const watcher of watchers) watcher.close();
  };
}
`;

/**
 * Names each touched path once per turn of the thread's loop, in messages
 * of at most \`CHANGED_PER_MESSAGE\` paths: a removal of a large folder names
 * every entry in it, and one message per entry, or one with all of them,
 * would hold the main thread to read it.
 */
const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
let batch = new Set();
let sending = false;
function send() {
  sending = false;
  const paths = [...batch];
  batch = new Set();
  for (let at = 0; at < paths.length; at += ${CHANGED_PER_MESSAGE})
    parentPort.postMessage({ kind: "touched", paths: paths.slice(at, at + ${CHANGED_PER_MESSAGE}) });
}
// Persistent: the thread's own loop lives only as long as its watches keep it, and the main thread unrefs the thread.
openWatches(require("node:fs"), require("node:path"), workerData.places, workerData.skipped, true, {
  touched(abs) {
    batch.add(abs);
    if (sending) return;
    sending = true;
    setImmediate(send);
  },
  lost() {
    parentPort.postMessage({ kind: "lost" });
  },
  failed(dir, why) {
    parentPort.postMessage({ kind: "failed", dir, why });
  },
  broke(dir, why) {
    parentPort.postMessage({ kind: "broke", dir, why });
  },
});
`;

type OpenWatches = (
  fsModule: { watch: typeof watchFolder },
  pathModule: typeof path,
  places: readonly WatchPlace[],
  skipped: readonly string[],
  persistent: boolean,
  heard: {
    touched: (abs: string) => void;
    lost: () => void;
    failed: WatchHeard["failed"];
    broke?: WatchHeard["broke"];
  },
) => () => void;

/** Opens the watches on the calling thread, where a system's own recursive watch costs the thread nothing (macOS and Windows); answers how to close them. */
export function watchHere(
  places: readonly WatchPlace[],
  skipped: readonly string[],
  heard: WatchHeard,
): () => void {
  // i18n-exempt: the watch's own source, which no person reads
  const open = new Function(`${CORE}\nreturn openWatches;`)() as OpenWatches;
  return open({ watch: watchFolder }, path, places, skipped, false, {
    touched: (abs) => heard.touched([abs]),
    lost: heard.lost,
    failed: heard.failed,
    broke: heard.broke,
  });
}

/**
 * The watches on a thread of their own, for Linux (docs/devices.md,
 * "Keeping a copy on another computer"): Node watches a folder recursively
 * there with its own code on the thread that opened it, which goes over
 * every entry it tracks for each entry removed, so a large removal held the
 * main thread for minutes and every device's link dropped (#1697). A thread
 * that fails or ends tells `ended` once; `close` tells nothing.
 */
export class WatchThread {
  private readonly thread: Worker;
  private ended = false;

  constructor(
    places: readonly WatchPlace[],
    skipped: readonly string[],
    heard: WatchHeard,
    ended: (why: string) => void,
  ) {
    this.thread = new Worker(`${CORE}\n${THREAD}`, {
      eval: true,
      workerData: { places, skipped },
      env: hostEnv(),
    });
    this.thread.on(
      "message",
      (
        message:
          | { kind: "touched"; paths: string[] }
          | { kind: "lost" }
          | { kind: "failed" | "broke"; dir: string; why: string },
      ) => {
        if (this.ended) return;
        if (message.kind === "touched") heard.touched(message.paths);
        else if (message.kind === "lost") heard.lost();
        else if (message.kind === "broke") heard.broke?.(message.dir, message.why);
        else heard.failed(message.dir, message.why);
      },
    );
    const end = (why: string) => {
      if (this.ended) return;
      this.ended = true;
      ended(why);
    };
    // i18n-exempt: a developer log line.
    this.thread.on("error", (error) => end(`the watch thread failed: ${String(error)}`));
    // i18n-exempt: a developer log line.
    this.thread.on("exit", (code) => end(`the watch thread ended (${code})`));
    // After the listeners: adding a worker's first "message" listener refs it again in Node.
    this.thread.unref();
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;
    void this.thread.terminate();
  }
}
