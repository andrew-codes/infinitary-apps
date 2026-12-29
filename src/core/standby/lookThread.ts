import * as fs from "node:fs";
import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { encodeClaudeProjectDir } from "../claude/claudeTranscript";
import {
  CLAUDE_FOLDERS,
  CLAUDE_PREFIX,
  DATABASE_SIDECARS,
  MOVE_ONLY_ROOTS,
  RECORD_ROOTS,
  SIGN_IN_PLACES,
  SKIPPED_IN_TASK,
} from "../homeMove/record";
import { hostEnv } from "../hostEnv";

/** Where the record lies, as the thread walks it: `listRecord`'s own roots but what only a move carries, passed in so they are written once. */
export type RecordPlaces = {
  userData: string;
  roots: readonly string[];
  /** Each Claude conversation folder that may hold the record, and its place in the record. */
  claude: readonly { dir: string; path: string }[];
  skippedInTask: readonly string[];
  sidecars: readonly string[];
  /** `signInStays`'s own expression. */
  signIns: RegExp;
};

export function recordPlaces(userData: string, claudeDir: string | null): RecordPlaces {
  return {
    userData,
    roots: RECORD_ROOTS.filter((root) => !MOVE_ONLY_ROOTS.includes(root)),
    claude: claudeDir
      ? CLAUDE_FOLDERS.map((folder, index) => ({
          dir: path.join(
            claudeDir,
            "projects",
            encodeClaudeProjectDir(path.join(userData, folder)),
          ),
          path: `${CLAUDE_PREFIX}/${index}`,
        }))
      : [],
    skippedInTask: [...SKIPPED_IN_TASK],
    sidecars: DATABASE_SIDECARS,
    signIns: SIGN_IN_PLACES,
  };
}

/** What the thread answers about the record. */
export type RecordLooks = {
  /** Lists the record afresh as the files to compare against; answers how many it holds. */
  list(pages: readonly string[]): number;
  /** Walks the record again: every file that appeared, changed size or time, or went, since it was last known. */
  look(pages: readonly string[]): string[];
  /** Files the home sent as it read them: what a copy holds of each now, or null for one gone. */
  seen(files: readonly SeenFile[]): void;
  /** The size of every file of the record, databases included. */
  bytes(): number;
  /** How many files it holds. */
  size(): number;
};

export type SeenFile = [path: string, facts: { size: number; mtimeMs: number } | null];

/**
 * The thread's code, as plain JavaScript a worker thread evaluates
 * (`new Worker(..., { eval: true })`), as `src/core/helper/outboxWriter.ts`
 * keeps its writer: the app's main bundle has no built file of its own for
 * a thread. Its walk is `recordEntries`'s in `src/core/homeMove/record.ts`
 * with kinds off; `lookThread.test.ts` holds the two to the same files.
 */
const CORE = `
function recordLooks(fs, path, places) {
  const skipped = new Set(places.skippedInTask);
  // Each file as last known, stamped with the look that last found it, so a
  // look compares in place and one map holds the record, never two.
  const known = new Map();
  let looks = 0;
  function walkRecord(each) {
    function add(abs, at) {
      let facts;
      try {
        facts = fs.lstatSync(abs);
      } catch {
        return;
      }
      if (facts.isDirectory()) return walk(abs, at);
      if (!facts.isFile() || places.signIns.test(at)) return;
      if (places.sidecars.some((suffix) => at.endsWith(suffix))) {
        const base = at.slice(0, at.lastIndexOf("-"));
        if (fs.existsSync(path.join(path.dirname(abs), base.slice(base.lastIndexOf("/") + 1)))) return;
      }
      each(at, facts.size, facts.mtimeMs);
    }
    function walk(dir, at) {
      let entries;
      try {
        entries = fs.readdirSync(dir);
      } catch {
        return;
      }
      for (const name of entries) {
        const child = at + "/" + name;
        if (at.startsWith("crewmates/") && at.indexOf("/", 10) === -1 && skipped.has(name)) continue;
        add(path.join(dir, name), child);
      }
    }
    for (const root of places.roots) add(path.join(places.userData, ...root.split("/")), root);
    for (const folder of places.claude) if (fs.existsSync(folder.dir)) walk(folder.dir, folder.path);
  }
  function list(pages) {
    const leave = new Set(pages);
    known.clear();
    looks = 0;
    walkRecord((at, size, mtimeMs) => {
      if (!leave.has(at)) known.set(at, { size, mtimeMs, look: 0 });
    });
    return known.size;
  }
  function look(pages) {
    const leave = new Set(pages);
    const now = ++looks;
    const changed = [];
    walkRecord((at, size, mtimeMs) => {
      if (leave.has(at)) return;
      const before = known.get(at);
      if (!before) {
        known.set(at, { size, mtimeMs, look: now });
        changed.push(at);
        return;
      }
      if (before.size !== size || before.mtimeMs !== mtimeMs) {
        before.size = size;
        before.mtimeMs = mtimeMs;
        changed.push(at);
      }
      before.look = now;
    });
    for (const [at, facts] of known)
      if (facts.look !== now) {
        known.delete(at);
        changed.push(at);
      }
    return changed;
  }
  function seen(files) {
    for (const [at, facts] of files) {
      if (facts === null) known.delete(at);
      else {
        const before = known.get(at);
        if (before) {
          before.size = facts.size;
          before.mtimeMs = facts.mtimeMs;
        } else known.set(at, { size: facts.size, mtimeMs: facts.mtimeMs, look: looks });
      }
    }
  }
  function bytes() {
    let sum = 0;
    walkRecord((_at, size) => {
      sum += size;
    });
    return sum;
  }
  return { list, look, seen, bytes, size: () => known.size };
}
`;

/** How many changed paths cross in one message, so a look that found many never holds the main thread to read them all. */
export const CHANGED_PER_MESSAGE = 4096;

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const looks = recordLooks(require("node:fs"), require("node:path"), workerData);
parentPort.on("message", (order) => {
  if (order.kind === "seen") return looks.seen(order.files);
  if (order.kind === "list") return parentPort.postMessage({ id: order.id, files: looks.list(order.pages) });
  if (order.kind === "bytes") return parentPort.postMessage({ id: order.id, bytes: looks.bytes() });
  if (order.kind === "look") {
    const changed = looks.look(order.pages);
    for (let at = 0; at < changed.length; at += ${CHANGED_PER_MESSAGE})
      parentPort.postMessage({ id: order.id, changed: changed.slice(at, at + ${CHANGED_PER_MESSAGE}) });
    parentPort.postMessage({ id: order.id, files: looks.size() });
  }
});
`;

/** The thread's code on the calling thread, with the real file system, for a test to step. */
export function recordLooksHere(places: RecordPlaces): RecordLooks {
  // i18n-exempt: the thread's own source, which no person reads
  return new Function(`${CORE}\nreturn recordLooks;`)()(fs, path, places);
}

type Waiting = {
  resolve: (answer: { files?: number; bytes?: number }) => void;
  reject: (error: Error) => void;
  changed?: (paths: string[]) => void;
};

/**
 * One thread kept while the stream keeps copies, holding the record's files
 * as last known (docs/devices.md, "Keeping a copy on another computer"): the
 * first listing, each look over the record and the size read walk it there,
 * so the main thread never walks the record, holds its list or compares it.
 * It answers its orders in order. A thread that fails or ends answers every
 * order still waiting with an error, and `lost` hears it once.
 */
export class LookThread {
  private readonly thread: Worker;
  private readonly waiting = new Map<number, Waiting>();
  private nextId = 1;
  private ended = false;

  constructor(places: RecordPlaces, lost: (why: string) => void) {
    this.thread = new Worker(`${CORE}\n${THREAD}`, {
      eval: true,
      workerData: places,
      env: hostEnv(),
    });
    this.thread.on(
      "message",
      (message: { id: number; changed?: string[]; files?: number; bytes?: number }) => {
        const waiting = this.waiting.get(message.id);
        if (!waiting) return;
        if (message.changed) {
          waiting.changed?.(message.changed);
          return;
        }
        this.waiting.delete(message.id);
        if (this.waiting.size === 0) this.thread.unref();
        waiting.resolve(message);
      },
    );
    const end = (why: string) => {
      if (this.ended) return;
      this.ended = true;
      const error = new Error(why);
      for (const waiting of this.waiting.values()) waiting.reject(error);
      this.waiting.clear();
      lost(why);
    };
    // i18n-exempt: a developer log line.
    this.thread.on("error", (error) => end(`the record's thread failed: ${String(error)}`));
    // i18n-exempt: a developer log line.
    this.thread.on("exit", (code) => end(`the record's thread ended (${code})`));
    // An order waiting keeps the process alive until it is answered, and an
    // idle thread keeps none alive. After the listeners: adding a worker's
    // first "message" listener refs it again in Node.
    this.thread.unref();
  }

  private ask(
    order: { kind: "list" | "look"; pages: readonly string[] } | { kind: "bytes" },
    changed?: (paths: string[]) => void,
  ): Promise<{ files?: number; bytes?: number }> {
    // i18n-exempt: a developer log line.
    if (this.ended) return Promise.reject(new Error("the record's thread has ended"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, ...(changed ? { changed } : {}) });
      if (this.waiting.size === 1) this.thread.ref();
      this.thread.postMessage({ ...order, id });
    });
  }

  async list(pages: readonly string[]): Promise<number> {
    return (await this.ask({ kind: "list", pages })).files ?? 0;
  }

  /** One look; `changed` hears the paths found, a part at a time, before it resolves. */
  async look(pages: readonly string[], changed: (paths: string[]) => void): Promise<void> {
    await this.ask({ kind: "look", pages }, changed);
  }

  async bytes(): Promise<number> {
    return (await this.ask({ kind: "bytes" })).bytes ?? 0;
  }

  seen(files: readonly SeenFile[]): void {
    if (this.ended || files.length === 0) return;
    this.thread.postMessage({ kind: "seen", files });
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;
    // i18n-exempt: a developer log line.
    for (const waiting of this.waiting.values())
      waiting.reject(new Error("the record's thread was closed"));
    this.waiting.clear();
    void this.thread.terminate();
  }
}
