import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { bytesBetween, leavePicturesInFile, withPictureOf } from "./savedPictures.ts";

/**
 * The one reader of a rolling session's record (W1 S11; the session
 * contract's step 6), whichever role it served. Every offline consumer - the
 * replay engine (the Firstmate's recording and each crewmate's), the
 * dispatch extractor (C5) and the corpus export over it, the kind-classifier
 * scorer and dev Observe's Firstmate pane - opens a session through here,
 * and so does a task record's Activity, which reads a crewmate's calls
 * (`sessionToolCalls`; docs/task-record.md, "A crewmate's actions"), and
 * so does the usage report's words for the person's own connection
 * (`sessionEntriesBetween`; docs/usage-report.md, "Prompts and replies"),
 * whichever backend served it:
 *
 * - **pi**: the Pi session JSONL (`firstmate/sessions/`,
 *   `crewmates/<task>/sessions/`), read exactly as it was written;
 * - **claude**: the app's copy of the Claude client's transcript
 *   (`SessionRecordStore`: the seat's under `firstmate/claude/`, a
 *   crewmate's beside a Pi crewmate's under `crewmates/<task>/sessions/`),
 *   joined to its served sidecar.
 *
 * The dialect is read from the file's own first line, never from its path.
 * A Claude session is mapped into the Pi dialect's entries - the one shape
 * every reader already walks - so a Claude-served turn reads as the same
 * turn a Pi-served one does:
 *
 * - a top-level `user` line with words is the served prompt, a
 *   `queued_command` attachment a steer the client folded into the running
 *   turn (Pi records both as a `user` message); the client's own queued
 *   notice - a background command of its own finishing - keeps the client's
 *   `commandMode` (`task-notification`) on that message, because nobody
 *   served it: the turn carried on by itself;
 * - an `assistant` line's `tool_use` blocks are `toolCall`s, their names
 *   without the app tool server's `mcp__infinitary__` prefix (or the older
 *   `mcp__firstmate__`), and the client's
 *   several lines of one message are one message;
 * - a `tool_result` block inside a `user` line is a `toolResult` message;
 * - the model rides each assistant message (the client writes no model
 *   entry of its own), labelled `anthropic-claude/<id>`; its usage keeps
 *   the latest reported counter per field across that message's blocks,
 *   never summing repeated usage or inventing a missing counter;
 * - the contract that served a turn, when its role stamps one, comes from
 *   the sidecar, as a Pi session's `fm-contract` custom entry. The client
 *   writes its transcript on its own schedule, so the join is by the uuid
 *   the session gave each message, kept in the sidecar's served stamps,
 *   never by a location the session read back at the turn's end; a turn no
 *   stamp names takes the contract stamped last before it.
 *
 * Everything else the client writes (its queue, its token reminders, its
 * sidechains, its own injected lines) is not the conversation and is left
 * out.
 *
 * No imports beyond Node's own and `savedPictures.ts`, which has none either:
 * the offline scripts load this file through Node's type stripping.
 */

type JsonRecord = Record<string, unknown>;

export type SessionDialect = "pi" | "claude";

export type SessionRead = {
  path: string;
  dialect: SessionDialect;
  sessionId: string | null;
  /** The session in the Pi dialect's entries: a Pi file's own lines, parsed. */
  entries: JsonRecord[];
  /** The same entries as JSONL: a Pi file's own text, byte for byte. */
  text: string;
};

/** The server the Claude seat serves the Firstmate's tools on. */
export const CLAUDE_SEAT_TOOL_SERVER = "infinitary";

export const CLAUDE_SEAT_TOOL_PREFIX = `mcp__${CLAUDE_SEAT_TOOL_SERVER}__`;

/**
 * Every prefix a Claude transcript names the app's tools by: Infinitary's,
 * and `mcp__firstmate__`, the server's name before the Infinitary rename,
 * which a conversation recorded or resumed from then still carries.
 */
const CLAUDE_SEAT_TOOL_PREFIXES = [CLAUDE_SEAT_TOOL_PREFIX, "mcp__firstmate__"] as const;

export function bareToolName(name: string): string {
  const prefix = CLAUDE_SEAT_TOOL_PREFIXES.find((candidate) => name.startsWith(candidate));
  return prefix ? name.slice(prefix.length) : name;
}

/**
 * The `commandMode` the client gives a notice it queued itself: one of its own
 * background commands finished. Every other queued command was served.
 */
export const CLIENT_NOTICE = "task-notification";

/**
 * The line the client writes as a user message when a turn is interrupted
 * (`[Request interrupted by user]`, and its `for tool use` form): the
 * client's own notice, not words anyone sent, as the client's own SDK
 * reads it. A reader that shows a conversation leaves it out.
 */
export const CLIENT_INTERRUPT_NOTICE = /^\[Request interrupted by user[^\]]*\]$/;

/** The provider a Claude-served turn's model is labelled under (`CLAUDE_PROVIDER_ID`). */
const CLAUDE_PROVIDER = "anthropic-claude";

/** How much of a session file a first-line read takes at a time. */
const FIRST_LINE_CHUNK = 64 * 1024;

/** The Pi session's contract stamp (`FIRSTMATE_CONTRACT_ENTRY`, src/core/pi/session.ts). */
const CONTRACT_ENTRY = "fm-contract";

/** How a served sidecar's name ends, beside its transcript copy's `<sessionId>.jsonl`. */
export const SIDECAR_SUFFIX = ".served.jsonl";

/** The served sidecar beside a Claude transcript copy: `<sessionId>.served.jsonl`. */
export function sidecarPathOf(transcriptPath: string): string {
  return transcriptPath.replace(/\.jsonl$/, SIDECAR_SUFFIX);
}

/**
 * A session file last changed this long before a moment holds nothing
 * written after it: a file's change time and the times its lines carry are
 * different clocks' readings.
 */
export const FILE_TIME_SLACK_MS = 2_000;

/**
 * The dialect a session file is written in, from its first line: a Pi
 * session opens on its `session` header, and every line the Claude client
 * writes names its session. Anything else - a sidecar, a torn line - is
 * not a session's first line.
 */
export function sessionDialect(firstLine: string): SessionDialect | null {
  const entry = parseLine(firstLine);
  if (!entry) return null;
  if (entry.type === "session") return "pi";
  if (typeof entry.type === "string" && typeof entry.sessionId === "string") return "claude";
  return null;
}

export function sessionDialectOf(raw: string): SessionDialect | null {
  return sessionDialect(firstLineOf(raw));
}

/**
 * The dialect of a session file on disk, off its first line alone: a
 * rolling session is never read whole to learn who wrote it. Null when the
 * file cannot be read or its first line is not a session's.
 */
export function sessionDialectAt(path: string): SessionDialect | null {
  const line = firstLineAt(path);
  return line === null ? null : sessionDialect(line);
}

export function readSession(path: string): SessionRead {
  const raw = readFileSync(path, "utf8");
  if (sessionDialectOf(raw) !== "claude") {
    // A Pi session, or a file no reader recognizes: read as Pi always was.
    const entries = parseLines(raw);
    const header = entries.find((entry) => entry.type === "session");
    return {
      path,
      dialect: "pi",
      sessionId: typeof header?.id === "string" ? header.id : null,
      entries,
      text: raw,
    };
  }
  const sidecar = sidecarPathOf(path);
  const served =
    sidecar !== path && existsSync(sidecar) ? parseLines(readFileSync(sidecar, "utf8")) : [];
  // A session that goes on from a cut copy opens with the lines of the one it
  // was cut from, whose own record holds them (`SessionSidecarRecord`, `cut`).
  const carried = served.find((record) => record.kind === "cut")?.lines;
  const entries = claudeSessionEntries(
    parseLines(raw).slice(typeof carried === "number" ? carried : 0),
    served,
  );
  const header = entries[0];
  return {
    path,
    dialect: "claude",
    sessionId: typeof header?.id === "string" ? header.id : null,
    entries,
    text: entries.length > 0 ? `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n` : "",
  };
}

export type SessionToolCall = {
  at: number | null;
  /** The tool, as the Pi dialect's `toolCall` names it. */
  name: string;
  arguments: JsonRecord;
  /** The call's id, which its answer names, when the line gives one. */
  id?: string;
};

/** A line only an assistant's message can be, in each dialect; anything else holds no call. */
const ASSISTANT_LINE: Record<SessionDialect, RegExp> = {
  pi: /"role"\s*:\s*"assistant"/,
  claude: /"type"\s*:\s*"assistant"/,
};

/**
 * The tool calls a session's own conversation made, in file order, from the
 * whole lines of `text`: a Pi assistant message's `toolCall` parts, and a
 * Claude assistant line's `tool_use` blocks, named as `readSession` names
 * them. A sidechain's calls are its helper's, not the session's, and are
 * left out, as `readSession` leaves them out. Only a line that can be an
 * assistant's is parsed, so a long session's tool output costs a scan, not
 * a parse; a reader that follows a growing session passes only what was
 * appended since its last read.
 */
export function sessionToolCalls(text: string, dialect: SessionDialect): SessionToolCall[] {
  return sessionAssistantLines(text, dialect).flatMap((line) => line.calls);
}

export type SessionAssistantLine = {
  at: number | null;
  /** Its text parts, in order; never its thinking. */
  texts: string[];
  calls: SessionToolCall[];
};

/**
 * The assistant lines of a session's own conversation, in file order, read
 * as `sessionToolCalls` reads them, with the words each wrote beside its
 * calls (INF-557: a crewmate's Now line reads its last sentence).
 */
export function sessionAssistantLines(
  text: string,
  dialect: SessionDialect,
): SessionAssistantLine[] {
  const lines: SessionAssistantLine[] = [];
  for (const line of text.split("\n")) {
    if (!ASSISTANT_LINE[dialect].test(line)) continue;
    const entry = parseLine(line);
    if (!entry) continue;
    if (dialect === "pi") {
      const message = entry.message as JsonRecord | undefined;
      if (entry.type !== "message" || message?.role !== "assistant") continue;
      if (!Array.isArray(message.content)) continue;
      const read: SessionAssistantLine = {
        at: timeOf(entry) ?? timeOf(message),
        texts: [],
        calls: [],
      };
      for (const part of message.content as unknown[]) {
        if (!part || typeof part !== "object") continue;
        const typed = part as JsonRecord;
        if (typed.type === "text" && typeof typed.text === "string") {
          read.texts.push(typed.text);
          continue;
        }
        if (typed.type !== "toolCall" || typeof typed.name !== "string") continue;
        const args = typed.arguments;
        read.calls.push({
          at: read.at,
          name: typed.name,
          arguments: args && typeof args === "object" ? (args as JsonRecord) : {},
          ...(typeof typed.id === "string" && typed.id ? { id: typed.id } : {}),
        });
      }
      lines.push(read);
      continue;
    }
    if (entry.type !== "assistant" || entry.isSidechain === true) continue;
    const body = entry.message as JsonRecord | undefined;
    const read: SessionAssistantLine = { at: timeOf(entry), texts: [], calls: [] };
    for (const block of assistantBlocks(body?.content)) {
      if (block.type === "text") read.texts.push(String(block.text));
      if (block.type !== "toolCall") continue;
      read.calls.push({
        at: read.at,
        name: String(block.name),
        arguments: block.arguments as JsonRecord,
        ...(block.id ? { id: String(block.id) } : {}),
      });
    }
    lines.push(read);
  }
  return lines;
}

/**
 * The session files in a directory, oldest name first: every
 * `.jsonl` file but a served sidecar, which is a Claude session's companion
 * rather than a session of its own.
 */
export function sessionFilesIn(dir: string): string[] {
  return jsonlFilesIn(dir).filter((file) => {
    const at = statSync(file);
    return at.isFile() && !opensAsSidecar(file, at.ino);
  });
}

/**
 * Every `.jsonl` name in a directory, served sidecars included, oldest name first, listed without
 * opening one; none when the directory is missing.
 */
export function jsonlFilesIn(dir: string): string[] {
  let names: string[];
  try {
    names = dir ? readdirSync(dir) : [];
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw caught;
  }
  return names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(dir, name))
    .sort();
}

/**
 * A Claude session's lines and its sidecar's records, as Pi-dialect
 * entries: a `session` header, then the conversation in file order.
 */
export function claudeSessionEntries(lines: JsonRecord[], sidecar: JsonRecord[]): JsonRecord[] {
  const mapper = new ClaudeSessionMapper(sidecar);
  for (const entry of lines) mapper.push(entry);
  return mapper.entries();
}

/**
 * The mapping `claudeSessionEntries` makes, one client line at a time, so a
 * reader that follows a growing session (`SessionFollower`) maps only what
 * was appended. A later line of a message the mapper already holds joins
 * that message's entry, as the client writes one line per content block.
 */
class ClaudeSessionMapper {
  private readonly contracts: ReturnType<typeof sidecarContracts>;
  private readonly out: JsonRecord[] = [];
  private readonly toolNames = new Map<string, string>();
  private readonly assistants = new Map<string, JsonRecord>();
  /** Which entry each message `take` gave out was, by the message's id; null until the first take. */
  private taken: Map<string, JsonRecord> | null = null;
  private sessionId: string | null = null;
  private startedAt: unknown;
  private stamped: string | null = null;
  private stamps = 0;

  constructor(sidecar: JsonRecord[]) {
    this.contracts = sidecarContracts(sidecar);
  }

  entries(): JsonRecord[] {
    if (this.sessionId === null) return this.out;
    return [
      {
        type: "session",
        id: this.sessionId,
        ...(this.startedAt !== undefined ? { timestamp: this.startedAt } : {}),
      },
      ...this.out,
    ];
  }

  /**
   * The entries mapped since the last take, which the mapper then lets go,
   * the header first. A later line of a message already taken still joins
   * it, so it gives that entry again, marked `joined`, under the same id and
   * time with only the line's own blocks, its usage dropped: a reader of
   * takes counts an entry once by passing the joined ones over. Nothing is
   * taken before a line has named the session's start, since every entry
   * reads after the header that carries it.
   */
  take(): JsonRecord[] {
    if (this.sessionId === null || this.startedAt === undefined) return [];
    const taken = this.taken ? this.out.slice() : this.entries();
    this.taken ??= new Map();
    for (const [id, { type, id: entryId, timestamp }] of this.assistants)
      this.taken.set(id, { type, id: entryId, timestamp });
    this.assistants.clear();
    this.out.length = 0;
    return taken;
  }

  private openTurn(entry: JsonRecord, servedUuid: unknown, content: unknown, commandMode?: string) {
    const contract =
      (typeof servedUuid === "string" ? this.contracts.byUuid.get(servedUuid) : undefined) ??
      this.contracts.before(timeOf(entry));
    if (contract) {
      const key = JSON.stringify(contract);
      if (key !== this.stamped) {
        // An entry id like every other, unique to the session, as Pi gives its stamp one.
        this.stamps += 1;
        const id = `${this.sessionId ?? ""}#${CONTRACT_ENTRY}-${this.stamps}`;
        this.out.push({ type: "custom", customType: CONTRACT_ENTRY, id, data: contract });
        this.stamped = key;
      }
    }
    this.out.push({
      ...message(entry, {
        role: "user",
        content: userContent(content),
        ...(commandMode === CLIENT_NOTICE ? { commandMode } : {}),
      }),
      // The uuid the session served it under, which its read names (`input_read`'s entry).
      ...(typeof servedUuid === "string" ? { served: servedUuid } : {}),
    });
  }

  push(entry: JsonRecord): void {
    if (this.sessionId === null && typeof entry.sessionId === "string") {
      this.sessionId = entry.sessionId;
    }
    if (this.startedAt === undefined && entry.timestamp !== undefined) {
      this.startedAt = entry.timestamp;
    }
    if (entry.isSidechain === true) return;
    const body = entry.message as JsonRecord | undefined;
    if (entry.type === "attachment") {
      const attachment = entry.attachment as JsonRecord | undefined;
      if (attachment?.type === "queued_command") {
        this.openTurn(
          entry,
          attachment.source_uuid,
          attachment.prompt,
          typeof attachment.commandMode === "string" ? attachment.commandMode : undefined,
        );
      }
      return;
    }
    if (!body || typeof body !== "object") return;
    if (entry.type === "user") {
      if (entry.isMeta === true) return;
      if (entry.isCompactSummary === true) {
        this.out.push({
          type: "compaction",
          ...ids(entry),
          summary: textOf(body.content),
        });
        return;
      }
      const results = toolResultsOf(body.content);
      if (results.length === 0) {
        this.openTurn(entry, entry.uuid, body.content);
        return;
      }
      results.forEach((result, index) => {
        this.out.push({
          type: "message",
          ...ids(entry),
          id: `${String(entry.uuid ?? "")}:${index}`,
          message: {
            role: "toolResult",
            toolCallId: result.toolUseId,
            toolName: this.toolNames.get(result.toolUseId) ?? "",
            content: result.content,
            isError: result.isError,
          },
        });
      });
      return;
    }
    if (entry.type !== "assistant") return;
    const blocks = assistantBlocks(body.content);
    for (const block of blocks) {
      if (block.type === "toolCall") this.toolNames.set(String(block.id), String(block.name));
    }
    const messageId = typeof body.id === "string" && body.id ? body.id : String(entry.uuid ?? "");
    const taken = this.taken?.get(messageId);
    if (taken) {
      this.out.push({
        ...taken,
        joined: true,
        message: {
          role: "assistant",
          content: blocks,
          ...(typeof body.stop_reason === "string"
            ? { stopReason: stopReasonOf(body.stop_reason) }
            : {}),
        },
      });
      return;
    }
    const failed = entry.isApiErrorMessage === true;
    const usage = failed ? undefined : claudeMessageUsage(body.usage);
    const existing = this.assistants.get(messageId);
    if (existing) {
      // The client writes one line per content block of the same message.
      const held = existing.message as JsonRecord;
      held.content = [...(held.content as JsonRecord[]), ...blocks];
      if (typeof body.stop_reason === "string") held.stopReason = stopReasonOf(body.stop_reason);
      if (usage) held.usage = { ...(held.usage as JsonRecord | undefined), ...usage };
      return;
    }
    const record = message(entry, {
      role: "assistant",
      content: blocks,
      ...(usage ? { usage } : {}),
      ...(!failed && typeof body.model === "string" && body.model
        ? { provider: CLAUDE_PROVIDER, model: body.model }
        : {}),
      ...(failed
        ? {
            stopReason: "error",
            errorMessage: textOf(body.content) || String(entry.error ?? "error"),
          }
        : typeof body.stop_reason === "string"
          ? { stopReason: stopReasonOf(body.stop_reason) }
          : {}),
    });
    this.assistants.set(messageId, record);
    this.out.push(record);
  }
}

/**
 * The newest generation any follower took. One count for every follower, so
 * two followers never answer the same generation for different entries: the
 * Claude client's own file and the app's copy of it share a name, and a
 * reader that reads one in the other's place (the Crewmate tab) would
 * otherwise take a moved session for the one it already holds.
 */
let lastGeneration = 0;

/**
 * What a follower's `read` answers: the entries, their generation, and the
 * file as that read found it on disk (null when it could not be read). The
 * follower takes in new lines only when the size grows and starts over only
 * on another inode or a shorter file, so a file whose inode and size still
 * match would read as the same entries.
 */
export type FollowerRead = {
  entries: readonly JsonRecord[];
  generation: number;
  file: { ino: number; size: number } | null;
};

/** The file as it stands now; null when it cannot be read. */
function fileLook(path: string): FollowerRead["file"] {
  try {
    const { ino, size } = statSync(path);
    return { ino, size };
  } catch {
    return null;
  }
}

/**
 * How far a growing session file has been read: its whole lines are taken
 * once each, in order. A file shorter than what was read, or one written
 * again whole (`SavedOutsideData`), reads from its start again.
 */
class SessionTail {
  dialect: SessionDialect | null = null;
  /** The byte just past the last whole line read. */
  offset = 0;
  ino = 0;
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  /** Follows the file at `ino` and `size`; true when it reads from its start again. */
  follow(ino: number, size: number): boolean {
    const restarted = size < this.offset || ino !== this.ino || this.dialect === null;
    if (restarted) {
      this.offset = 0;
      this.dialect = sessionDialectAt(this.path);
    }
    this.ino = ino;
    return restarted;
  }

  /**
   * The entries of the whole lines not yet taken before byte `size`, null
   * when there are none. At most `max` bytes of lines at a time, or one line
   * where a line is longer than that.
   */
  take(size: number, max = Number.POSITIVE_INFINITY): JsonRecord[] | null {
    for (let step = max; size > this.offset; step *= 2) {
      const to = Math.min(size, this.offset + step);
      const taken = this.takeOf(bytesBetween(this.path, this.offset, to));
      if (taken || to === size) return taken;
    }
    return null;
  }

  /**
   * The entries of the whole lines in `bytes`, read from `offset` on, their
   * pictures left in the file; null when there are none.
   */
  takeOf(bytes: Buffer): JsonRecord[] | null {
    const entries: JsonRecord[] = [];
    let start = 0;
    for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, start)) {
      const line = bytes.subarray(start, end);
      const entry = parseLine(line.toString("utf8"));
      if (entry) {
        leavePicturesInFile(entry, this.path, line, this.offset + start);
        entries.push(entry);
      }
      start = end + 1;
    }
    if (start === 0) return null;
    this.offset += start;
    return entries;
  }
}

/**
 * How many bytes of a session a read ahead takes in at a time: a few
 * milliseconds of parsing. A line longer than this is read whole, in one
 * larger slice.
 */
const AHEAD_SLICE = 512 * 1024;

/** How much a read takes in at a time: a long session's bytes make no one string or buffer. */
const READ_SLICE = 8 * 1024 * 1024;

/**
 * A session followed as it grows, whichever backend writes it: each `read`
 * parses only the whole lines appended since the last, and answers the
 * session's entries in the Pi dialect as `readSession` maps them (a Claude
 * session's several lines of one message are one entry), leaving out the
 * served sidecar's contract stamps, which say nothing about the
 * conversation. The task card's Crewmate tab reads a crewmate's sessions through
 * this (docs/task-card-tabs.md, "The Crewmate tab").
 */
export class SessionFollower {
  private readonly tail: SessionTail;
  private pi: JsonRecord[] = [];
  private claude: ClaudeSessionMapper | null = null;
  /**
   * Taken anew whenever a read took in new lines, from the count every
   * follower shares (`lastGeneration`), so a reader can tell a session moved
   * even when it reads another file of the same name in its place.
   */
  private generation = 0;

  readonly path: string;

  // A field and an assignment, not a parameter property: the offline scripts
  // load this file through Node's type stripping, which has none.
  constructor(path: string) {
    this.path = path;
    this.tail = new SessionTail(path);
  }

  /**
   * The session's entries so far, and a number that moves each time they
   * change, which no other follower's entries ever carry.
   */
  read(): FollowerRead {
    const look = fileLook(this.path);
    if (!look) return { entries: this.entries(), generation: this.generation, file: null };
    this.follow(look.ino, look.size);
    if (this.tail.dialect === null) return { entries: [], generation: this.generation, file: null };
    for (;;) {
      const taken = this.tail.take(look.size, READ_SLICE);
      if (!taken) break;
      this.push(taken);
    }
    return {
      entries: this.entries(),
      generation: this.generation,
      file: look,
    };
  }

  /**
   * Takes in what `read` would, a slice at a time, so the next `read` parses
   * only what was written since. The event loop turns between slices, since
   * each waits for its bytes off the thread, and a `read` made meanwhile
   * answers as it always does. A file that cannot be read is left to `read`.
   */
  async readAhead(slice = AHEAD_SLICE): Promise<void> {
    let file: FileHandle;
    try {
      file = await open(this.path, "r");
    } catch {
      return;
    }
    try {
      const { ino, size } = await file.stat();
      this.follow(ino, size);
      if (this.tail.dialect === null) return;
      let span = slice;
      while (this.tail.offset < size) {
        const { generation } = this;
        const { offset } = this.tail;
        const buffer = Buffer.alloc(Math.min(span, size - offset));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        // A `read` during the wait may have followed another file in this
        // one's place, or taken these same lines in.
        if (this.tail.ino !== ino) return;
        if (this.generation !== generation) continue;
        const appended = this.tail.takeOf(buffer.subarray(0, bytesRead));
        if (appended) {
          this.push(appended);
          span = slice;
        } else if (offset + span >= size) return;
        else span *= 2;
      }
    } catch {
      return;
    } finally {
      await file.close().catch(() => {});
    }
  }

  /** Follows the file at `ino` and `size`, dropping the entries held when it reads from its start again. */
  private follow(ino: number, size: number): void {
    const held = this.tail.offset > 0;
    if (!this.tail.follow(ino, size)) return;
    if (held) this.generation = ++lastGeneration;
    this.pi = [];
    this.claude = this.tail.dialect === "claude" ? new ClaudeSessionMapper([]) : null;
  }

  private push(appended: readonly JsonRecord[] | null): void {
    if (!appended) return;
    this.generation = ++lastGeneration;
    for (const entry of appended) {
      if (this.claude) this.claude.push(entry);
      else this.pi.push(entry);
    }
  }

  private entries(): readonly JsonRecord[] {
    return this.claude ? this.claude.entries() : this.pi;
  }
}

/** One step of a session read a part at a time (`SessionStepper`). */
export type SessionStep = {
  /** The session reads from its start again, so what earlier steps gave no longer stands. */
  restarted: boolean;
  /** The entries this step gives, in order, each given once but for its `joined` lines (`ClaudeSessionMapper.take`). */
  entries: readonly JsonRecord[];
  /** Whether lines this look found are still to be taken. */
  more: boolean;
  /** The file as this step found it, null when it could not be read. */
  file: FollowerRead["file"];
};

/**
 * A growing session's entries as `SessionFollower` maps them, a bounded
 * step at a time and none of them kept, for a reader that needs only who
 * wrote each and when (`ClaudeSessionMapper.take`). A long session costs
 * the memory of one step, and one that grew costs only its new lines.
 */
export class SessionStepper {
  private readonly tail: SessionTail;
  private claude: ClaudeSessionMapper | null = null;
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
    this.tail = new SessionTail(path);
  }

  /** The next `max` bytes of whole lines, or one line where a line is longer than that. */
  next(max: number): SessionStep {
    const look = fileLook(this.path);
    if (!look) return { restarted: false, entries: [], more: false, file: null };
    const restarted = this.tail.follow(look.ino, look.size);
    if (restarted)
      this.claude = this.tail.dialect === "claude" ? new ClaudeSessionMapper([]) : null;
    if (this.tail.dialect === null)
      return { restarted: true, entries: [], more: false, file: null };
    const lines = this.tail.take(look.size, max);
    for (const line of lines ?? []) this.claude?.push(line);
    return {
      restarted,
      entries: this.claude ? this.claude.take() : (lines ?? []),
      more: lines !== null && this.tail.offset < look.size,
      file: look,
    };
  }
}

type WholeLines = { text: string; bytes: number };

const NO_LINES: WholeLines = { text: "", bytes: 0 };

/** The whole lines `bytes` holds; a torn last line waits for the next read. */
function wholeLinesOf(bytes: Buffer): WholeLines {
  const end = bytes.lastIndexOf(0x0a) + 1;
  return end === 0 ? NO_LINES : { text: bytes.toString("utf8", 0, end), bytes: end };
}

/**
 * The next whole lines of a session read up to `from`, `AHEAD_SLICE` of it at
 * a time, for a reader that keeps its own place in the file and rests between
 * them (`CrewActions`); none when no whole line is left before `size`.
 */
export function nextLines(path: string, from: number, size: number): WholeLines {
  for (let span = AHEAD_SLICE; from < size; span *= 2) {
    const to = Math.min(size, from + span);
    const lines = wholeLinesBetween(path, from, to);
    if (lines.bytes > 0 || to === size) return lines;
  }
  return NO_LINES;
}

/** The whole lines between byte `from` and `to`. */
function wholeLinesBetween(path: string, from: number, to: number): WholeLines {
  try {
    return wholeLinesOf(bytesBetween(path, from, to));
  } catch {
    // More lines than one string can hold.
    return NO_LINES;
  }
}

/** How much of a session's tail a read back from its end takes at a time. */
const TAIL_CHUNK = 256 * 1024;

/**
 * Where a session's lines written after `since` begin: the byte just past
 * the last whole line, read back from the file's end, whose own time is at
 * or before `since`, so a long session costs only its tail; 0 when no line
 * is that old. A line with no time of its own, or one that does not parse,
 * is passed over, and a torn last line is not a line yet.
 */
export function sessionOffsetAfter(path: string, since: number): number {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return 0;
  }
  try {
    /** The file's bytes from `bufStart`, read back so far. */
    let bufStart = fstatSync(fd).size;
    let buf = Buffer.alloc(0);
    const more = (): boolean => {
      if (bufStart === 0) return false;
      const from = Math.max(0, bufStart - TAIL_CHUNK);
      const chunk = Buffer.alloc(bufStart - from);
      const read = readSync(fd, chunk, 0, chunk.length, from);
      buf = Buffer.concat([chunk.subarray(0, read), buf]);
      bufStart = from;
      return true;
    };
    /** The byte just past the newline that closes the line being looked at. */
    let lineEnd: number;
    for (;;) {
      const last = buf.lastIndexOf(0x0a);
      if (last >= 0) {
        lineEnd = bufStart + last + 1;
        break;
      }
      if (!more()) return 0;
    }
    for (;;) {
      let previous: number;
      for (;;) {
        const close = lineEnd - 1 - bufStart;
        // A negative start would count from the buffer's end.
        previous = close > 0 ? buf.lastIndexOf(0x0a, close - 1) : -1;
        if (previous >= 0 || !more()) break;
      }
      const lineStart = previous >= 0 ? bufStart + previous + 1 : 0;
      const entry = parseLine(buf.toString("utf8", lineStart - bufStart, lineEnd - 1 - bufStart));
      const at = entry ? timeOf(entry) : null;
      if (at !== null && at <= since) return lineEnd;
      if (lineStart === 0) return 0;
      lineEnd = lineStart;
      buf = buf.subarray(0, lineEnd - bufStart);
    }
  } catch {
    return 0;
  } finally {
    closeSync(fd);
  }
}

/**
 * A session's whole lines from byte `from` whose own time is after `since`
 * and at or before `until`, as Pi-dialect entries (a Claude session's
 * mapped as `readSession` maps them, without its sidecar's contract
 * stamps), and `offset`, the byte past the last line at or before `until`,
 * where a read of the next stretch starts. The first line later than
 * `until` and every line after it wait for that read. A line with no time
 * of its own, or one that does not parse, is passed over.
 */
export function sessionEntriesBetween(
  path: string,
  from: number,
  since: number,
  until: number,
): { dialect: SessionDialect | null; entries: JsonRecord[]; offset: number } {
  const dialect = sessionDialectAt(path);
  const none = { dialect, entries: [], offset: from };
  if (dialect === null) return none;
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return none;
  }
  const lines: JsonRecord[] = [];
  let offset = from;
  try {
    const size = fstatSync(fd).size;
    if (size <= from) return none;
    const buffer = Buffer.alloc(size - from);
    const read = readSync(fd, buffer, 0, buffer.length, from);
    for (let start = 0; start < read; ) {
      const close = buffer.indexOf(0x0a, start);
      if (close < 0 || close >= read) break;
      const entry = parseLine(buffer.toString("utf8", start, close));
      const at = entry ? timeOf(entry) : null;
      if (at !== null && at > until) break;
      if (entry && at !== null && at > since) lines.push(entry);
      offset = from + close + 1;
      start = close + 1;
    }
  } catch {
    return none;
  } finally {
    closeSync(fd);
  }
  const entries =
    dialect === "claude"
      ? claudeSessionEntries(lines, []).filter((entry) => entry.type !== "session")
      : lines;
  return { dialect, entries, offset };
}

/** Only a line that can carry a Claude call or its result is parsed. */
const CLAUDE_CALL_LINE = /"type"\s*:\s*"tool_(use|result)"/;

/**
 * The calls a Claude transcript records between byte `from` and `to`, by
 * the client's call id: those its assistant lines make (`tool_use`) and
 * those its user lines answer (`tool_result`). Only whole lines are read;
 * `bytes` is how far they reach, so a torn last line waits for the next read.
 */
export function claudeCallsBetween(
  path: string,
  from: number,
  to: number,
): { bytes: number; calls: string[]; results: string[] } {
  const { text, bytes } = wholeLinesBetween(path, from, to);
  const calls: string[] = [];
  const results: string[] = [];
  for (const line of text.split("\n")) {
    if (!CLAUDE_CALL_LINE.test(line)) continue;
    const entry = parseLine(line);
    if (entry?.type !== "assistant" && entry?.type !== "user") continue;
    const content = (entry.message as JsonRecord | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content as unknown[]) {
      if (!part || typeof part !== "object") continue;
      const typed = part as JsonRecord;
      if (typed.type === "tool_use" && typeof typed.id === "string") calls.push(typed.id);
      else if (typed.type === "tool_result" && typeof typed.tool_use_id === "string")
        results.push(typed.tool_use_id);
    }
  }
  return { bytes, calls, results };
}

/** A message's counters, not a turn total: later content blocks may finish its usage. */
function claudeMessageUsage(value: unknown): JsonRecord | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as JsonRecord;
  const usage: JsonRecord = {};
  for (const [from, to] of [
    ["input_tokens", "input"],
    ["output_tokens", "output"],
    ["cache_read_input_tokens", "cacheRead"],
    ["cache_creation_input_tokens", "cacheWrite"],
  ] as const) {
    const count = raw[from];
    if (typeof count === "number" && Number.isFinite(count) && count >= 0) usage[to] = count;
  }
  return Object.keys(usage).length ? usage : undefined;
}

/** The contract each served message was served under, from the sidecar's own order. */
function sidecarContracts(records: JsonRecord[]): {
  byUuid: Map<string, JsonRecord>;
  before: (at: number | null) => JsonRecord | undefined;
} {
  const byUuid = new Map<string, JsonRecord>();
  const stamps: { at: number; contract: JsonRecord }[] = [];
  let current: JsonRecord | undefined;
  for (const record of records) {
    if (record.kind === "contract") {
      if (typeof record.version !== "string" || typeof record.prompt_sha !== "string") continue;
      const { kind: _kind, at, ...contract } = record;
      current = contract;
      if (typeof at === "number") stamps.push({ at, contract });
      continue;
    }
    if (record.kind !== "served" || !current) continue;
    const prompt = record.prompt as JsonRecord | null | undefined;
    if (typeof prompt?.uuid === "string") byUuid.set(prompt.uuid, current);
    for (const steer of Array.isArray(record.steers) ? (record.steers as JsonRecord[]) : []) {
      if (typeof steer?.uuid === "string") byUuid.set(steer.uuid, current);
    }
  }
  return {
    byUuid,
    before: (at) =>
      at === null ? undefined : stamps.findLast((stamp) => stamp.at <= at)?.contract,
  };
}

function message(entry: JsonRecord, body: JsonRecord): JsonRecord {
  return { type: "message", ...ids(entry), message: body };
}

function ids(entry: JsonRecord): JsonRecord {
  return {
    ...(typeof entry.uuid === "string" ? { id: entry.uuid } : {}),
    ...(typeof entry.parentUuid === "string" ? { parentId: entry.parentUuid } : {}),
    ...(entry.timestamp !== undefined ? { timestamp: entry.timestamp } : {}),
  };
}

/** A prompt's words, as Pi's content parts; a bare string stays a string. */
function userContent(content: unknown): unknown {
  if (!Array.isArray(content)) return typeof content === "string" ? content : "";
  return content.flatMap((part): JsonRecord[] => {
    if (!part || typeof part !== "object") return [];
    const typed = part as JsonRecord;
    if (typed.type === "text" && typeof typed.text === "string") {
      return [{ type: "text", text: typed.text }];
    }
    if (typed.type === "image") {
      const source = typed.source as JsonRecord | undefined;
      return [
        withPictureOf(source, { type: "image", data: "", mimeType: source?.media_type ?? "" }),
      ];
    }
    return [];
  });
}

function assistantBlocks(content: unknown): JsonRecord[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.flatMap((part): JsonRecord[] => {
    if (!part || typeof part !== "object") return [];
    const typed = part as JsonRecord;
    if (typed.type === "text" && typeof typed.text === "string") {
      return [{ type: "text", text: typed.text }];
    }
    if (typed.type === "thinking" && typeof typed.thinking === "string") {
      return [{ type: "thinking", thinking: typed.thinking }];
    }
    if (typed.type === "tool_use" && typeof typed.name === "string") {
      const name = bareToolName(typed.name);
      const input = typed.input && typeof typed.input === "object" ? typed.input : {};
      return [
        {
          type: "toolCall",
          id: typeof typed.id === "string" ? typed.id : "",
          name,
          arguments: input,
        },
      ];
    }
    return [];
  });
}

function toolResultsOf(
  content: unknown,
): { toolUseId: string; content: JsonRecord[]; isError: boolean }[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    if (!part || typeof part !== "object") return [];
    const typed = part as JsonRecord;
    if (typed.type !== "tool_result") return [];
    const inner = typed.content;
    return [
      {
        toolUseId: typeof typed.tool_use_id === "string" ? typed.tool_use_id : "",
        content:
          typeof inner === "string"
            ? [{ type: "text", text: inner }]
            : (userContent(inner) as JsonRecord[]),
        isError: typed.is_error === true,
      },
    ];
  });
}

/** The client's stop reasons in the Pi dialect's words; an unknown one passes through. */
function stopReasonOf(reason: string): string {
  if (reason === "end_turn") return "stop";
  if (reason === "tool_use") return "toolUse";
  if (reason === "max_tokens") return "length";
  return reason;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && (part as JsonRecord).type === "text"
        ? String((part as JsonRecord).text ?? "")
        : "",
    )
    .filter(Boolean)
    .join("\n");
}

export function timeOf(entry: JsonRecord): number | null {
  const value = entry.timestamp;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** How many files' openings are remembered, the one remembered longest let go first. */
const OPENINGS_MAX = 4096;

/** Whether each file read opened as a sidecar, by its path, at the inode it was read at. */
const openings = new Map<string, { ino: number; sidecar: boolean }>();

/**
 * Whether a file is a served sidecar, which opens on one of its own records,
 * never on a conversation line. A file only grows, so its first line is read
 * once it is whole and remembered after that: a folder is listed at every
 * read of its task, and each opening read again is a wait for the disk.
 */
function opensAsSidecar(path: string, ino: number): boolean {
  const known = openings.get(path);
  if (known?.ino === ino) return known.sidecar;
  const first = parseLine(firstLineAt(path) ?? "");
  if (!first) return false;
  const sidecar = first.kind === "contract" || first.kind === "served";
  openings.set(path, { ino, sidecar });
  if (openings.size > OPENINGS_MAX) {
    const oldest = openings.keys().next().value;
    if (oldest !== undefined) openings.delete(oldest);
  }
  return sidecar;
}

/** A file's first non-blank line, read only as far as it goes; null when unreadable. */
function firstLineAt(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  try {
    let head = Buffer.alloc(0);
    for (let position = 0; ; ) {
      const chunk = Buffer.alloc(FIRST_LINE_CHUNK);
      const read = readSync(fd, chunk, 0, chunk.length, position);
      position += read;
      head = Buffer.concat([head, chunk.subarray(0, read)]);
      const text = head.toString("utf8");
      const line = firstLineOf(text);
      // The first line is whole once a newline follows it, or the file ends.
      if (read === 0 || (line && text.indexOf("\n", text.indexOf(line)) >= 0)) return line;
    }
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function firstLineOf(raw: string): string {
  for (const line of raw.split("\n", 64)) {
    if (line.trim()) return line;
  }
  return "";
}

function parseLine(line: string): JsonRecord | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonRecord)
      : null;
  } catch {
    return null;
  }
}

/** Every complete JSON line; a torn line (a crash mid-append) is skipped. */
function parseLines(raw: string): JsonRecord[] {
  return raw.split("\n").flatMap((line) => {
    const entry = parseLine(line);
    return entry ? [entry] : [];
  });
}

/**
 * What a look at a source found: its inode and size, and the bytes the look
 * asked for, from where it asked.
 */
export type SessionFileRead = { ino: number; size: number; bytes: Uint8Array };

/**
 * A look at the file at `path`: at most `max` of its bytes from `from`, read
 * where the caller's disk waits hold no one up (the completion journal's
 * database thread); undefined when the file does not exist.
 */
export type SessionFileLook = (
  path: string,
  from: number,
  max: number,
) => Promise<SessionFileRead | undefined>;

/**
 * How far a source has been read: up to `offset`, ending in `pieces`, the
 * incomplete line the next bytes complete. Unlike SessionFollower this
 * cursor path never retains or returns accumulated conversation history.
 */
export type SessionDeltaTail = { offset: number; pieces: Buffer[] };

/**
 * Visit the whole source lines `bytes` completes, where `bytes` continues
 * the source from `tail.offset`, and answer how many there were. The
 * callback commits its end offset with the observations it derives.
 */
export function visitSessionDelta(
  bytes: Uint8Array,
  tail: SessionDeltaTail,
  visit: (entry: JsonRecord, end: number) => void,
): number {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = 0;
  let lines = 0;
  for (let index = buffer.indexOf(10); index >= 0; index = buffer.indexOf(10, start)) {
    tail.pieces.push(buffer.subarray(start, index));
    const text = Buffer.concat(tail.pieces).toString("utf8");
    tail.pieces.length = 0;
    const entry: unknown = text.trim() ? JSON.parse(text) : {};
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      throw new Error("The observed conversation contains an invalid source line");
    visit(entry as JsonRecord, tail.offset + index + 1);
    lines += 1;
    start = index + 1;
  }
  // A copy, so the incomplete line kept for the next read holds none of
  // this read's other bytes.
  if (start < buffer.length) tail.pieces.push(Buffer.from(buffer.subarray(start)));
  tail.offset += buffer.length;
  return lines;
}

/** First activation skips completed history, but never starts inside a partial source line. */
export async function sessionCompleteOffset(look: SessionFileLook, path: string): Promise<number> {
  let end = (await look(path, 0, 0))?.size ?? 0;
  while (end > 0) {
    const start = Math.max(0, end - 64 * 1024);
    const read = await look(path, start, end - start);
    if (!read) return 0;
    const newline = Buffer.from(
      read.bytes.buffer,
      read.bytes.byteOffset,
      read.bytes.byteLength,
    ).lastIndexOf(10);
    if (newline >= 0) return start + newline + 1;
    end = start;
  }
  return 0;
}
