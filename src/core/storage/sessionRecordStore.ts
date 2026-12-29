import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { appendFile, mkdir, open, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterLine, type LineScan, lineScanStart, type ScannedLine, takeBytes } from "./lineScan";
import {
  type SessionCopier,
  type SessionMirrorOutcome,
  sessionCopyThread,
} from "./sessionCopyThread";
import { sidecarPathOf } from "./sessionReader";

export type { SessionMirrorOutcome } from "./sessionCopyThread";

/**
 * A Claude-served rolling session's durable record (W1 S6): the app's own
 * copy of the client's transcript, one JSONL file per session in the spec's
 * record dir - the seat's `userData/firstmate/claude/`, a crewmate's
 * `crewmates/<task>/sessions/` - and beside each one a sidecar
 * `<sessionId>.served.jsonl` carrying what the transcript cannot: the
 * contract that served the session, when its spec stamps one, and where
 * each prompt landed.
 *
 * Why a copy at all: Claude's client keeps its own transcript under its
 * config dir and sweeps it after `cleanupPeriodDays` (30 by default), and
 * every session runs with `settingSources: []`, so no person's longer
 * setting is ever read. "Sessions are durable and nothing prunes them"
 * (AGENTS.md) therefore needs a copy the app owns. The session copies the
 * client's file here at every boundary (`mirror`): the copy is the client's
 * file, byte for byte, so it grows only by what the client appended since.
 * The passes run on a thread of their own (`sessionCopyThread`), one at a
 * time per copy, so the main thread never waits on the disk for them.
 * (The SDK's own session store is not used: resuming from it makes the SDK
 * read the person's Claude credential and copy it into a temporary config
 * dir, and the app never reads a provider token - docs/claude-client.md.)
 *
 * One writer: this class is the only code that writes these files, and
 * nothing here deletes.
 */

export type SessionRecordEntry = { type: string; uuid?: string; [key: string]: unknown };

/**
 * What a held copy keeps of an entry: the fields that say what it is and
 * where it sits in its chain. Its words stay in the file (`json`), because a
 * seat's copy grows to hundreds of megabytes and every one of them held
 * parsed took more of the main process's heap than the file's own size.
 */
const HELD_FIELDS = ["type", "subtype", "uuid", "parentUuid", "scope", "originalModel"] as const;

/**
 * One served message, by the id the client acknowledged it under: its
 * transcript records a prompt as its own entry under that uuid, and a steer
 * folded into a running turn as an attachment naming it as `source_uuid`.
 */
export type SessionServedMessage = { textSha256: string; uuid: string };

export type SessionSidecarRecord =
  | {
      kind: "contract";
      at: number;
      version: string;
      prompt_sha: string;
      instructions_sha?: string;
      tools_sha: string;
      /** Each tool's own sha, when the role's stamp names them (`ContractStamp.tools`). */
      tool_shas?: Record<string, string>;
      /** The app builds that wrote it, when the role's stamp names them (`ContractStamp.build`). */
      build?: string;
    }
  | {
      kind: "served";
      /** Digests of the explicit personal instruction file and SKILL.md index. */
      personalResources?: { instructions: string | null; skills: string | null };
      at: number;
      /** The prompt, when the client took it in. */
      prompt: SessionServedMessage | null;
      steers: SessionServedMessage[];
    }
  | {
      /**
       * The session goes on from a cut copy of `from` (`claudeCutCopy.ts`):
       * its first `lines` lines are that session's, so a reader of both
       * records passes them over.
       */
      kind: "cut";
      at: number;
      from: string;
      lines: number;
    };

/** A session id is a file name here, so only the client's own id shape is accepted. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * A copy's passes: the one asked and not yet started, which every later ask
 * joins, and the end of the last one asked.
 */
type CopyQueue = {
  waiting: { source: string; outcome: Promise<SessionMirrorOutcome> } | undefined;
  done: Promise<void>;
};

/** How much of a copy one read takes: a whole copy can be longer than a string may be. */
const READ_BYTES = 4 * 1024 * 1024;

/** The line an entry was read from: its file, and where its bytes are in it. */
type EntryPlace = { path: string; at: number; length: number };

/**
 * A copy's entries, each held as `HELD_FIELDS`, read once and extended as the
 * copy grows: a rolling session is never re-read or re-parsed whole at a
 * turn's end.
 */
type ParsedCopy = {
  entries: SessionRecordEntry[];
  byUuid: Map<string, SessionRecordEntry>;
  /** How far the copy was read, and the line the client was still writing there. */
  scan: LineScan;
  /** The file read, by its inode: a copy written again whole (`SavedOutsideData`) is read from its start. */
  ino: number;
};

export type SessionRecordIndex = {
  entries: readonly SessionRecordEntry[];
  byUuid: ReadonlyMap<string, SessionRecordEntry>;
};

export class SessionRecordStore {
  /** Each sidecar's pending append, so stamps land in call order. */
  private readonly tails = new Map<string, Promise<void>>();
  private readonly parsed = new Map<string, ParsedCopy>();
  /** Where each held entry's whole line is, for as long as the entry is held. */
  private readonly places = new WeakMap<SessionRecordEntry, EntryPlace>();
  /** Each copy's read in progress (`catchUp`), so two never parse the same lines. */
  private readonly reading = new Map<string, Promise<void>>();
  /** Each copy's passes asked and not yet done. */
  private readonly copies = new Map<string, CopyQueue>();

  constructor(
    private readonly dir: string,
    private readonly copier: SessionCopier = sessionCopyThread(),
  ) {}

  transcriptPath(sessionId: string): string {
    return join(this.dir, `${checked(sessionId)}.jsonl`);
  }

  sidecarPath(sessionId: string): string {
    return sidecarPathOf(this.transcriptPath(sessionId));
  }

  has(sessionId: string): boolean {
    const path = this.transcriptPath(sessionId);
    return existsSync(path) && statSync(path).size > 0;
  }

  /**
   * Bring the copy up to the client's file: append whatever the client
   * wrote since the last pass. The copy must be a prefix of the client's
   * file - the client only ever appends - so a file that no longer extends
   * it (rewritten, or a different session under the same id) is never
   * spliced in; the pass reports it and leaves the copy alone.
   *
   * It answers with a pass that started after the ask: an ask while one
   * waits to start joins it, and an ask while one runs waits for the next,
   * so a burst of asks costs at most two passes.
   */
  mirror(sessionId: string, source: string | null): Promise<SessionMirrorOutcome> {
    if (!source) return Promise.resolve({ kind: "no-source" });
    const target = this.transcriptPath(sessionId);
    const queue = this.copies.get(target) ?? { waiting: undefined, done: Promise.resolve() };
    if (queue.waiting) {
      // The newest source wins: a session moved to another login folder reads from there.
      queue.waiting.source = source;
      return queue.waiting.outcome;
    }
    const outcome: Promise<SessionMirrorOutcome> = queue.done.then(() => {
      queue.waiting = undefined;
      return this.copier.pass(waiting.source, target);
    });
    const waiting: NonNullable<CopyQueue["waiting"]> = { source, outcome };
    queue.waiting = waiting;
    const done = outcome.then(
      () => {},
      () => {},
    );
    queue.done = done;
    this.copies.set(target, queue);
    void done.then(() => {
      if (this.copies.get(target)?.done === done) this.copies.delete(target);
    });
    return outcome;
  }

  /**
   * The same pass with the main thread waiting for it: for the seat's turn
   * close, which reads where its prompt landed at once (`servedState`). It
   * runs behind the one pass the copy thread has in hand, if any, ahead of
   * every pass still waiting to be handed to it, and the copy is whole when
   * it returns. Throws when the pass outlasts `COPY_WAIT_MS`, and the copy
   * is then read as it stands.
   */
  mirrorNow(sessionId: string, source: string | null): SessionMirrorOutcome {
    if (!source) return { kind: "no-source" };
    return this.copier.passWaiting(source, this.transcriptPath(sessionId));
  }

  /**
   * The record of a session whose transcript the app wrote itself, before
   * its client's copy: the pass over words from outside finds that copy by
   * this one, so this one is there first.
   */
  async begin(
    sessionId: string,
    transcript: string,
    sidecar: readonly SessionSidecarRecord[],
  ): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(
      this.sidecarPath(sessionId),
      sidecar.map((record) => `${JSON.stringify(record)}\n`).join(""),
      { flag: "wx" },
    );
    await writeFile(this.transcriptPath(sessionId), transcript, { flag: "wx" });
  }

  /** Takes back what `begin` wrote. */
  async discard(sessionId: string): Promise<void> {
    await rm(this.transcriptPath(sessionId), { force: true });
    await rm(this.sidecarPath(sessionId), { force: true });
  }

  /** The copy's entries whole, read from the file at each call and never held. */
  entries(sessionId: string): SessionRecordEntry[] {
    return this.index(sessionId).entries.map((entry) => this.whole(entry));
  }

  /**
   * A held entry's JSON, whole: `JSON.stringify` of the line it was read
   * from. Throws when the file no longer holds that line there.
   */
  json(entry: SessionRecordEntry): string {
    return JSON.stringify(this.whole(entry));
  }

  private whole(entry: SessionRecordEntry): SessionRecordEntry {
    const place = this.places.get(entry);
    if (!place) throw new Error("Not an entry of a session's copy");
    const line = withFile(place.path, (fd) => readAt(fd, place.at, place.length));
    const [read] = parseLines(line.toString("utf8"));
    if (!read || read.uuid !== entry.uuid || read.type !== entry.type) {
      throw new Error("The session's copy no longer holds an entry where it was read");
    }
    return read;
  }

  /**
   * The copy's entries (`HELD_FIELDS` of each) and their index by uuid,
   * reading only what the copy gained since the last call, `READ_BYTES` at a
   * time. A complete line is parsed once; a line the client was still writing
   * waits for its end.
   */
  index(sessionId: string): SessionRecordIndex {
    const path = this.transcriptPath(sessionId);
    const { copy, size } = this.parsedCopy(path);
    if (size > copy.scan.offset) {
      withFile(path, (fd) => {
        while (copy.scan.offset < size) {
          const { offset } = copy.scan;
          const fresh = readAt(fd, offset, Math.min(READ_BYTES, size - offset));
          if (fresh.length === 0) break;
          const { lines, next } = takeBytes(copy.scan, fresh);
          for (const line of lines) this.hold(path, copy, line);
          copy.scan = next;
        }
      });
    }
    return copy;
  }

  /** Holds the entry of one complete line. */
  private hold(path: string, copy: ParsedCopy, { at, bytes }: ScannedLine): void {
    for (const entry of parseLines(bytes.toString("utf8"))) {
      const held = heldOf(entry);
      this.places.set(held, { path, at, length: bytes.length });
      copy.entries.push(held);
      if (typeof held.uuid === "string") copy.byUuid.set(held.uuid, held);
    }
  }

  /**
   * Let go of the session's parsed entries: its session ended, or a renewal
   * moved it to a new id. The copy on disk stays; a later `index` reads it
   * again from its start. Without this, every session the app ever read
   * stayed parsed in memory for as long as the app ran (INF-2392).
   */
  release(sessionId: string): void {
    this.parsed.delete(this.transcriptPath(sessionId));
  }

  holdsParsed(sessionId: string): boolean {
    return this.parsed.has(this.transcriptPath(sessionId));
  }

  /**
   * Read what the copy gained since the last read without holding the main
   * thread (INF-2408): the bytes are read off it, `READ_BYTES` at a time, and
   * their lines are parsed one per turn of the event loop. Each line parsed moves the copy on by
   * itself, so an `index` in between carries on from where the read stands.
   * One read runs per copy at a time; a second waits for it and reads what
   * came after. It settles once the copy holds every complete line the file
   * had; a line the client was still writing waits for its end, as in `index`.
   * A copy let go of while it reads (`release`) stays let go of.
   */
  async catchUp(sessionId: string): Promise<void> {
    const path = this.transcriptPath(sessionId);
    let held = this.parsed.get(path);
    for (;;) {
      const running = this.reading.get(path);
      if (running) {
        await running;
        continue;
      }
      if (held && !this.parsed.has(path)) return;
      const { copy, size } = this.parsedCopy(path);
      held = copy;
      const { offset } = copy.scan;
      if (size <= offset) return;
      const read = this.readLines(path, copy, size).finally(() => {
        if (this.reading.get(path) === read) this.reading.delete(path);
      });
      this.reading.set(path, read);
      await read;
      // A file that gave no more than it had read before has nothing left to read.
      if (this.parsed.get(path) === copy && copy.scan.offset === offset) return;
    }
  }

  private async readLines(path: string, copy: ParsedCopy, size: number): Promise<void> {
    const started = copy.scan;
    const { offset } = started;
    const fresh = await readRange(path, offset, Math.min(READ_BYTES, size - offset));
    const { lines, next } = takeBytes(started, fresh);
    // The read stops wherever anything else read further or started the copy over.
    let ours = started;
    const stillOurs = () => this.parsed.get(path) === copy && copy.scan === ours;
    for (const line of lines) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (!stillOurs()) return;
      this.hold(path, copy, line);
      ours = afterLine(line);
      copy.scan = ours;
    }
    if (stillOurs()) copy.scan = next;
  }

  /** A copy's parsed state, started over when the file was written again whole. */
  private parsedCopy(path: string): { copy: ParsedCopy; size: number } {
    const facts = existsSync(path) ? statSync(path) : undefined;
    const size = facts?.size ?? 0;
    const ino = facts?.ino ?? 0;
    let copy = this.parsed.get(path);
    if (!copy || (copy.scan.offset > 0 && copy.ino !== ino)) {
      copy = { entries: [], byUuid: new Map(), scan: lineScanStart(), ino };
      this.parsed.set(path, copy);
    }
    copy.ino = ino;
    return { copy, size };
  }

  stamp(sessionId: string, record: SessionSidecarRecord): Promise<void> {
    const path = this.sidecarPath(sessionId);
    const previous = this.tails.get(path) ?? Promise.resolve();
    const next = previous.then(async () => {
      mkdirSync(this.dir, { recursive: true });
      await appendFile(path, `${JSON.stringify(record)}\n`, "utf8");
    });
    // A failed write fails its own caller; the next one still runs.
    this.tails.set(
      path,
      next.catch(() => {}),
    );
    return next;
  }

  sidecar(sessionId: string): SessionSidecarRecord[] {
    const path = this.sidecarPath(sessionId);
    return existsSync(path) ? (readEntries(path) as unknown as SessionSidecarRecord[]) : [];
  }

  /** Resolves once every stamp and copy pass asked so far is done. */
  async flushed(): Promise<void> {
    await Promise.all([
      ...this.tails.values(),
      ...[...this.copies.values()].map((copy) => copy.done),
    ]);
  }
}

function checked(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error(`Not a session id: ${sessionId}`);
  return sessionId;
}

function heldOf(entry: SessionRecordEntry): SessionRecordEntry {
  const held: SessionRecordEntry = { type: entry.type };
  for (const field of HELD_FIELDS as readonly string[])
    if (field in entry) held[field] = entry[field];
  // A steer folded into a running turn is found by the uuid it was sent under.
  const source = (entry.attachment as { source_uuid?: unknown } | null | undefined)?.source_uuid;
  if (source !== undefined) held.attachment = { source_uuid: source };
  return held;
}

function withFile<T>(path: string, read: (fd: number) => T): T {
  const fd = openSync(path, "r");
  try {
    return read(fd);
  } finally {
    closeSync(fd);
  }
}

function readAt(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const read = readSync(fd, buffer, 0, length, position);
  return buffer.subarray(0, read);
}

/** `length` bytes of a file from `position`, read off the main thread. */
async function readRange(path: string, position: number, length: number): Promise<Buffer> {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Every complete JSON line of a file; a torn line (a crash mid-append) is skipped. */
function readEntries(path: string): SessionRecordEntry[] {
  return parseLines(readFileSync(path, "utf8"));
}

function parseLines(text: string): SessionRecordEntry[] {
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const parsed = JSON.parse(line) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? [parsed as SessionRecordEntry]
        : [];
    } catch {
      return [];
    }
  });
}
