import { basename, join } from "node:path";
import type { ToolObservation } from "@shared/toolCompletion";
import { bridgedToolFromShellCommand } from "../axi/appToolRegistry";
import { completionDigest } from "../session/completionFingerprint";
import {
  bareToolName,
  CLIENT_INTERRUPT_NOTICE,
  CLIENT_NOTICE,
  type SessionDeltaTail,
  type SessionFileLook,
  sessionCompleteOffset,
  visitSessionDelta,
} from "./sessionReader";
import { type SqliteStatement, type SqliteThread, sqliteThread } from "./sqliteThread";

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS cursors (
    stream TEXT PRIMARY KEY, path TEXT NOT NULL, inode REAL NOT NULL, offset INTEGER NOT NULL, sequence INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pairs (
    stream TEXT NOT NULL, call_id TEXT NOT NULL, tool TEXT NOT NULL, operation TEXT NOT NULL,
    PRIMARY KEY (stream, call_id)
  );
  CREATE TABLE IF NOT EXISTS outbox (
    stream TEXT NOT NULL, sequence INTEGER NOT NULL, fact TEXT NOT NULL,
    PRIMARY KEY (stream, sequence)
  );
`;

type Cursor = { stream: string; path: string; inode: number; offset: number; sequence: number };
type Pair = { tool: string; operation: string };
type Pending = { sequence: number; fact: string };
/** Why a conversation's last scan failed, and the byte its kept checkpoint stands at. */
export type StuckConversation = { path: string; offset: number; error: unknown };

/** The most of a source one read hands back, so a long suffix is read in parts. */
const READ_BYTES = 1024 * 1024;

/**
 * Work-side session record adjunct. The transcript remains the source; this
 * derived, disposable index owns its byte checkpoint, in-flight pair digests
 * and unacknowledged compact facts. No old transcript or image is retained.
 *
 * Its database lives on the database thread (`sqliteThread`), and so do its
 * reads of the transcript, so no commit and no read holds the main thread,
 * which only splits and parses the lines the thread hands back. The store
 * keeps what the database holds in memory, read once when it opens, and
 * answers from that:
 *
 * - A scan keeps every whole line it read in one transaction, and hands a
 *   fact on only once that transaction is kept. A write that fails leaves
 *   the store to read the database again before its next call.
 * - A fact handed on is acknowledged, its row deleted, in the store's next
 *   write or its close; a crash before then hands it on again, which its
 *   receiver ignores (docs/tool-repetition.md).
 * - Its calls run one at a time, in the order made.
 * - A conversation whose scan fails is stuck until a scan of it succeeds,
 *   and holds up none of the others.
 */
export class SessionCompletionStore {
  /** By stream, in the order each was first activated. */
  private cursors = new Map<string, Cursor>();
  private pairs = new Map<string, Map<string, Pair>>();
  /** Each stream's kept facts not yet handed on, oldest first. */
  private outbox = new Map<string, Pending[]>();
  /** Facts handed on whose rows the next write deletes. */
  private handedOn: { stream: string; sequence: number }[] = [];
  /**
   * Where each stream's activation in this process started reading. A first
   * activation whose write was lost is made again by the next scan, after the
   * stream's later lines landed: it starts where the lost one did, or it
   * would checkpoint those lines unread.
   */
  private readonly checkpoints = new Map<string, number>();
  /** Streams whose last scan by this store failed. */
  private readonly stuckAt = new Map<string, StuckConversation>();
  /** Streams whose last scan by this store succeeded, which `recover` leaves alone. */
  private readonly caughtUp = new Set<string>();
  private tail: { path: string; state: SessionDeltaTail } | undefined;
  private handle: number | undefined;
  /** What is in memory may be ahead of the database: read it again first. */
  private stale = false;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly look: SessionFileLook;
  readonly work = { lines: 0, sourceBytes: 0, fingerprintBytes: 0, completions: 0 };

  private constructor(
    private readonly path: string,
    private readonly now: () => number,
    private readonly thread: SqliteThread,
  ) {
    this.look = (file, from, max) => thread.read(file, from, max);
  }

  static async open(
    path: string,
    now: () => number = Date.now,
    thread: SqliteThread = sqliteThread(),
  ): Promise<SessionCompletionStore> {
    const store = new SessionCompletionStore(path, now, thread);
    await store.serial(() => store.load());
    return store;
  }

  /** First activation observes fresh work, rather than replaying the old conversation. */
  activate(path: string, baseline?: number): Promise<void> {
    return this.serial(async () => {
      const writes: SqliteStatement[] = [];
      await this.activated(path, baseline, writes);
      await this.write(writes);
    });
  }

  /** The conversations whose last scan failed, by stream. */
  get stuck(): ReadonlyMap<string, StuckConversation> {
    return this.stuckAt;
  }

  /**
   * Scans every stream not yet read to its end by this store, in their
   * durable activation order: at first each one the journal holds, later
   * only those still stuck. A stuck stream holds up none after it; the first
   * failure is thrown once all were tried. Only a journal that cannot be
   * read ends the pass early, since no stream has a checkpoint without it.
   */
  recover(deliver: (fact: ToolObservation) => void, directory?: string): Promise<void> {
    return this.serial(async () => {
      const paths = new Map([...this.cursors.values()].map(({ stream, path }) => [stream, path]));
      // A stream stuck since its first scan has no kept cursor to list it.
      for (const [stream, { path }] of this.stuckAt)
        if (!paths.has(stream)) paths.set(stream, path);
      let failed: { error: unknown } | undefined;
      for (const [stream, path] of paths) {
        if (this.caughtUp.has(stream)) continue;
        if (this.stale) await this.load();
        try {
          await this.attempted(directory ? join(directory, stream) : path, deliver);
        } catch (error) {
          failed ??= { error };
        }
      }
      if (failed) throw failed.error;
    });
  }

  /** Delivery acknowledges only after its downstream owner has kept the fact. */
  drain(path: string, deliver: (fact: ToolObservation) => void): Promise<void> {
    return this.serial(async () => this.handOn(basename(path), deliver));
  }

  scan(path: string, deliver: (fact: ToolObservation) => void): Promise<void> {
    return this.serial(() => this.attempted(path, deliver));
  }

  /** Deletes what was handed on since the last write, then closes the database; a second close does nothing. */
  close(): Promise<void> {
    if (this.closed) return this.queue.then(() => {});
    this.closed = true;
    const run = this.queue.then(async () => {
      const handle = this.handle;
      this.handle = undefined;
      if (handle === undefined) return;
      try {
        await this.write([], handle);
      } finally {
        await this.thread.close(handle);
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The completion journal is closed"));
    const run = this.queue.then(async () => {
      if (this.stale) await this.load();
      return work();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async load(): Promise<void> {
    const old = this.handle;
    this.handle = undefined;
    // A handle on a thread that stopped is gone with it, which is what closing it asks.
    if (old !== undefined) await this.thread.close(old).catch(() => {});
    const handle = await this.thread.open(this.path, SCHEMA);
    const [cursors, pairs, outbox] = await Promise.all([
      this.thread.all(
        handle,
        "SELECT stream, path, inode, offset, sequence FROM cursors ORDER BY rowid",
      ),
      this.thread.all(handle, "SELECT stream, call_id, tool, operation FROM pairs"),
      this.thread.all(
        handle,
        "SELECT stream, sequence, fact FROM outbox ORDER BY stream, sequence",
      ),
    ]);
    this.cursors = new Map(cursors.map((row) => [String(row.stream), row as unknown as Cursor]));
    this.pairs = new Map();
    for (const row of pairs)
      this.pairsOf(String(row.stream)).set(String(row.call_id), {
        tool: String(row.tool),
        operation: String(row.operation),
      });
    const handedOn = new Set(this.handedOn.map(({ stream, sequence }) => `${sequence}:${stream}`));
    this.outbox = new Map();
    for (const row of outbox) {
      const stream = String(row.stream);
      const sequence = Number(row.sequence);
      if (handedOn.has(`${sequence}:${stream}`)) continue;
      const pending = this.outbox.get(stream) ?? [];
      pending.push({ sequence, fact: String(row.fact) });
      this.outbox.set(stream, pending);
    }
    this.tail = undefined;
    this.handle = handle;
    this.stale = false;
  }

  /**
   * Keeps the writes, after deleting what was handed on, in one transaction.
   * A write that fails leaves what is in memory ahead of the database, or
   * its handle gone with a thread that stopped: the next call reads it again.
   */
  private async write(writes: readonly SqliteStatement[], handle = this.handle): Promise<void> {
    const handedOn = this.handedOn.length;
    const statements: SqliteStatement[] = this.handedOn.map(({ stream, sequence }) => [
      "DELETE FROM outbox WHERE stream = ? AND sequence = ?",
      stream,
      sequence,
    ]);
    statements.push(...writes);
    if (!statements.length) return;
    if (handle === undefined) throw new Error("The completion journal is not open");
    try {
      await this.thread.write(handle, statements);
    } catch (error) {
      this.stale = true;
      throw error;
    }
    this.handedOn.splice(0, handedOn);
  }

  private async activated(
    path: string,
    baseline: number | undefined,
    writes: SqliteStatement[],
  ): Promise<void> {
    const stream = basename(path);
    const firstActivation = this.cursors.size === 0;
    const cursor = this.cursors.get(stream);
    if (cursor?.path === path) return;
    const inode = (await this.look(path, 0, 0))?.ino ?? 0;
    if (!cursor) {
      const offset =
        this.checkpoints.get(stream) ??
        (firstActivation ? (baseline ?? (await sessionCompleteOffset(this.look, path))) : 0);
      this.checkpoints.set(stream, offset);
      this.cursors.set(stream, { stream, path, inode, offset, sequence: 0 });
      writes.push([
        "INSERT OR IGNORE INTO cursors VALUES (?, ?, ?, ?, 0)",
        stream,
        path,
        inode,
        offset,
      ]);
      return;
    }
    // A task-folder move changes its path, not its durable conversation.
    // Rebind the location without treating its recorded calls as new work.
    cursor.path = path;
    cursor.inode = inode;
    writes.push(["UPDATE cursors SET path = ?, inode = ? WHERE stream = ?", path, inode, stream]);
  }

  /** Hands on the stream's kept facts in order; one its owner refuses stays first. */
  private handOn(stream: string, deliver: (fact: ToolObservation) => void): void {
    const pending = this.outbox.get(stream);
    while (pending?.length) {
      const next = pending[0] as Pending;
      deliver(JSON.parse(next.fact) as ToolObservation);
      pending.shift();
      this.handedOn.push({ stream, sequence: next.sequence });
    }
  }

  /** Scans a stream and keeps whether it is stuck, and where. */
  private async attempted(path: string, deliver: (fact: ToolObservation) => void): Promise<void> {
    const stream = basename(path);
    const before = this.cursors.get(stream)?.offset;
    try {
      await this.scanned(path, deliver);
      this.stuckAt.delete(stream);
      this.caughtUp.add(stream);
    } catch (error) {
      // A failure that left memory ahead of the database kept nothing, so
      // the checkpoint is where it stood before; a refused hand-on comes
      // after the write that moved it.
      const kept = this.stale ? before : this.cursors.get(stream)?.offset;
      this.stuckAt.set(stream, { path, offset: kept ?? this.checkpoints.get(stream) ?? 0, error });
      this.caughtUp.delete(stream);
      throw error;
    }
  }

  private async scanned(path: string, deliver: (fact: ToolObservation) => void): Promise<void> {
    const stream = basename(path);
    this.handOn(stream, deliver);
    const writes: SqliteStatement[] = [];
    const found: Pending[] = [];
    try {
      await this.activated(path, undefined, writes);
      const cursor = this.cursors.get(stream) as Cursor;
      if (this.tail?.path !== path || this.tail.state.offset < cursor.offset)
        this.tail = { path, state: { offset: cursor.offset, pieces: [] } };
      let read = await this.look(path, this.tail.state.offset, READ_BYTES);
      if (
        read &&
        ((cursor.inode !== 0 && cursor.inode !== read.ino) || read.size < cursor.offset)
      ) {
        // The existing deletion/scrubbing owner may replace a transcript.
        // Its new byte layout is not an append, so observe only later work;
        // preserve delivered counts and pending compact facts, never replay it.
        cursor.offset = await sessionCompleteOffset(this.look, path);
        cursor.inode = read.ino;
        this.pairs.delete(stream);
        writes.push(
          [
            "UPDATE cursors SET offset = ?, inode = ? WHERE stream = ?",
            cursor.offset,
            read.ino,
            stream,
          ],
          ["DELETE FROM pairs WHERE stream = ?", stream],
        );
        this.tail = { path, state: { offset: cursor.offset, pieces: [] } };
        read = await this.look(path, cursor.offset, READ_BYTES);
      } else if (read && cursor.inode === 0) {
        cursor.inode = read.ino;
        writes.push(["UPDATE cursors SET inode = ? WHERE stream = ?", read.ino, stream]);
      }
      if (read && read.size < cursor.offset)
        throw new Error("The observed conversation no longer extends its checkpoint");
      const from = { offset: cursor.offset, sequence: cursor.sequence };
      const visit = (entry: Record<string, unknown>, end: number) => {
        if (end <= cursor.offset) return;
        const source = `${stream}:${typeof entry.id === "string" ? entry.id : typeof entry.uuid === "string" ? entry.uuid : end}`;
        const timestamp = entry.timestamp;
        const at =
          typeof timestamp === "number"
            ? timestamp
            : typeof timestamp === "string"
              ? Date.parse(timestamp)
              : this.now();
        const emit = (fact: ToolObservation["fact"]) => {
          cursor.sequence += 1;
          const observation: ToolObservation = {
            type: "tool_observation",
            stream,
            sequence: cursor.sequence,
            source,
            at: Number.isFinite(at) ? at : this.now(),
            fact,
          };
          const kept = JSON.stringify(observation);
          found.push({ sequence: cursor.sequence, fact: kept });
          writes.push(["INSERT INTO outbox VALUES (?, ?, ?)", stream, cursor.sequence, kept]);
        };
        this.readEntry(stream, entry, emit, writes);
        cursor.offset = end;
      };
      const tail = this.tail.state;
      const started = tail.offset;
      let lines = 0;
      // Up to the size the first read found, as the client had written it then.
      const end = read?.size ?? 0;
      while (read) {
        lines += visitSessionDelta(read.bytes, tail, visit);
        if (tail.offset >= end) break;
        const next = await this.look(path, tail.offset, Math.min(READ_BYTES, end - tail.offset));
        // Replaced or cut short since the first read: the next scan finds which.
        read = next && next.ino === read.ino && next.bytes.length > 0 ? next : undefined;
      }
      if (cursor.offset !== from.offset || cursor.sequence !== from.sequence)
        writes.push([
          "UPDATE cursors SET offset = ?, sequence = ? WHERE stream = ?",
          cursor.offset,
          cursor.sequence,
          stream,
        ]);
      this.work.lines += lines;
      this.work.sourceBytes += tail.offset - started;
    } catch (error) {
      // What is in memory moved on without its write.
      this.stale = true;
      throw error;
    }
    await this.write(writes);
    if (found.length) {
      const pending = this.outbox.get(stream) ?? [];
      pending.push(...found);
      this.outbox.set(stream, pending);
    }
    this.handOn(stream, deliver);
  }

  private pairsOf(stream: string): Map<string, Pair> {
    let pairs = this.pairs.get(stream);
    if (!pairs) {
      pairs = new Map();
      this.pairs.set(stream, pairs);
    }
    return pairs;
  }

  private readEntry(
    stream: string,
    entry: Record<string, unknown>,
    emit: (fact: ToolObservation["fact"]) => void,
    writes: SqliteStatement[],
  ): void {
    const pairs = this.pairsOf(stream);
    const message = record(entry.message);
    if (entry.isSidechain === true) return;
    const attachment = record(entry.attachment);
    if (attachment?.type === "queued_command" && attachment.commandMode !== CLIENT_NOTICE)
      emit({ kind: "guidance" });
    if (!message) return;
    if (entry.isCompactSummary === true) return;
    const role = message.role;
    const content = message.content;
    const blocks = Array.isArray(content)
      ? content.map(record).filter((block) => block !== undefined)
      : [];
    if (role === "assistant") {
      for (const block of blocks) {
        const pi = block.type === "toolCall";
        if (!pi && block.type !== "tool_use") continue;
        const callId = block.id;
        if (typeof callId !== "string" || typeof block.name !== "string") continue;
        if (pairs.has(callId)) continue;
        const rawTool = bareToolName(block.name);
        const input = pi ? block.arguments : block.input;
        const shellCommand =
          rawTool.toLowerCase() === "bash" && isRecordWithCommand(input)
            ? input.command
            : undefined;
        const bridged = shellCommand ? bridgedToolFromShellCommand(shellCommand) : undefined;
        const tool = bridged?.tool ?? rawTool;
        const operation = completionDigest([tool, input], (count) => {
          this.work.fingerprintBytes += count;
        });
        pairs.set(callId, { tool, operation });
        writes.push(["INSERT INTO pairs VALUES (?, ?, ?, ?)", stream, callId, tool, operation]);
      }
    }
    const complete = (callId: unknown, content: unknown, isError: boolean) => {
      if (typeof callId !== "string" || content === undefined) return;
      const pair = pairs.get(callId);
      // No complete observed pair means no positive evidence (including an
      // operation already consumed, or one begun before first activation).
      if (!pair) return;
      const result = completionDigest([content, isError], (count) => {
        this.work.fingerprintBytes += count;
      });
      emit({
        kind: "completed",
        callId,
        toolName: pair.tool,
        operation: pair.operation,
        result,
        failed: isError,
      });
      this.work.completions += 1;
      pairs.delete(callId);
      writes.push(["DELETE FROM pairs WHERE stream = ? AND call_id = ?", stream, callId]);
    };
    if (role === "toolResult") complete(message.toolCallId, content, message.isError === true);
    if (role === "user") {
      for (const block of blocks) {
        if (block.type === "tool_result")
          complete(block.tool_use_id, block.content, block.is_error === true);
      }
      const hasResults = blocks.some((block) => block.type === "tool_result");
      if (
        !hasResults &&
        entry.isMeta !== true &&
        !(typeof content === "string" && CLIENT_INTERRUPT_NOTICE.test(content)) &&
        (typeof content === "string" || blocks.some((block) => block.type === "text"))
      ) {
        emit({ kind: "guidance" });
      }
    }
  }

  get retainedSourceBytes(): number {
    return this.tail?.state.pieces.reduce((bytes, piece) => bytes + piece.length, 0) ?? 0;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isRecordWithCommand(value: unknown): value is { command: string } {
  const rec = record(value);
  return rec !== undefined && typeof rec.command === "string";
}
