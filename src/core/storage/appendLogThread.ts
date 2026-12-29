import { Worker } from "node:worker_threads";

/** Where one line of a log sits in its file: its first byte, and its length in bytes without its newline. */
export type LineSpot = { at: number; bytes: number };

/** One whole line of a log as the log thread reads it (`AppendLogThread.outlines`). */
export type Outline = { value: unknown; spot: LineSpot };

/**
 * The one reading of an append-only log's lines (`AppendLog`), as plain
 * JavaScript: the calling thread runs it (`eachLine`) and so does the log
 * thread, so both read the same lines at the same spots. A line that is not
 * one whole JSON value is one a stop cut short, and is skipped.
 */
const LINES = `
function eachLine(bytes, visit) {
  for (let at = 0; at < bytes.length; ) {
    const newline = bytes.indexOf(0x0a, at);
    const end = newline < 0 ? bytes.length : newline;
    if (end > at) {
      let value;
      let whole = true;
      try {
        value = JSON.parse(bytes.toString("utf8", at, end));
      } catch {
        whole = false;
      }
      if (whole) visit(value, at, end - at);
    }
    at = end + 1;
  }
}
`;

/** Hands `visit` each whole line's value in `bytes`, with its first byte and its length in bytes. */
export const eachLine: (
  bytes: Buffer,
  visit: (value: unknown, at: number, bytes: number) => void,
) => void =
  // i18n-exempt: the line reader's own source, which no person reads
  new Function(`${LINES}\nreturn eachLine;`)();

const THREAD = `
const { parentPort } = require("node:worker_threads");
const fs = require("node:fs");
parentPort.on("message", (ask) => {
  let answer;
  try {
    let bytes;
    try {
      bytes = fs.readFileSync(ask.file);
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
    }
    const lines = [];
    if (bytes)
      eachLine(bytes, (value, at, length) => {
        if (value !== null && typeof value === "object" && !(ask.whole in value))
          for (const key of ask.omit) delete value[key];
        lines.push({ value, spot: { at, bytes: length } });
      });
    answer = { id: ask.id, lines };
  } catch (error) {
    answer = {
      id: ask.id,
      error: error && error.message ? error.message : String(error),
      code: error && error.code,
    };
  }
  parentPort.postMessage(answer);
});
`;

type OutlineAsk = { id: number; file: string; omit: readonly string[]; whole: string };
type OutlineAnswer = { id: number; lines?: Outline[]; error?: string; code?: string };
type Asked = { resolve: (lines: Outline[]) => void; reject: (error: Error) => void };

/**
 * The thread that reads a whole append-only log for the main thread. A
 * home's restart loads every task placed on a computer as that computer is
 * heard, and parsing each task's kept answers (`PlacedLedger`), a few
 * megabytes apiece, held the main thread for up to a second at each start
 * (the alpha.247 freeze record). The thread parses them and answers each
 * line with its heavy parts left out, so the main thread takes in only
 * what it keeps.
 *
 * - One thread reads every log, one at a time, in the order asked.
 * - An idle thread keeps no process alive: a plain Node process that used
 *   it ends once its last read is answered, and not before.
 * - A thread that stops fails every read asked of it; the next read starts
 *   another.
 */
export class AppendLogThread {
  private worker: Worker | undefined;
  private id = 0;
  private readonly asked = new Map<number, Asked>();

  /**
   * Each whole line of `file` with where it sits, oldest first; a missing
   * file holds none, and an unreadable one rejects with the read's error.
   * An object line leaves out the keys `omit` names unless it holds the key
   * `whole`.
   */
  outlines(file: string, omit: readonly string[], whole: string): Promise<Outline[]> {
    return new Promise((resolve, reject) => {
      const worker = this.started();
      const id = ++this.id;
      if (this.asked.size === 0) worker.ref();
      this.asked.set(id, { resolve, reject });
      const ask: OutlineAsk = { id, file, omit, whole };
      worker.postMessage(ask);
    });
  }

  private started(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(`${LINES}\n${THREAD}`, { eval: true });
    worker.on("message", (answer: OutlineAnswer) => {
      const asked = this.asked.get(answer.id);
      if (!asked) return;
      this.asked.delete(answer.id);
      if (this.asked.size === 0) worker.unref();
      if (answer.lines) asked.resolve(answer.lines);
      else
        asked.reject(
          Object.assign(new Error(answer.error), answer.code ? { code: answer.code } : {}),
        );
    });
    const lost = (why: string) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const asked = [...this.asked.values()];
      this.asked.clear();
      for (const each of asked) each.reject(new Error(why));
    };
    worker.on("error", (error) => lost(error.message));
    // i18n-exempt: a line in the app's own log, read in English like its others
    worker.on("exit", () => lost("the log reading thread stopped"));
    // After the listeners: adding a worker's first "message" listener refs it
    // again in Node, and an idle thread must keep no process alive.
    worker.unref();
    this.worker = worker;
    return worker;
  }
}

let shared: AppendLogThread | undefined;

/** The process's one log reading thread, started at its first read. */
export function appendLogThread(): AppendLogThread {
  shared ??= new AppendLogThread();
  return shared;
}
