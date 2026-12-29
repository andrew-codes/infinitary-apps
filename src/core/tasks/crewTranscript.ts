import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { sentFilesOf, sentPicturesOf, wordsWithFiles } from "@shared/attachments";
import {
  CREW_CALL_TEXT_MAX,
  CREW_DIFF_LINES_MAX,
  CREW_RESULT_TEXT_MAX,
  CREW_TEXT_MAX,
  CREW_TRANSCRIPT_LINES_MAX,
  type CrewDiff,
  type CrewDiffLine,
  type CrewLine,
  type CrewLineHidden,
  type CrewLive,
  type CrewPicture,
  type CrewPictureRef,
  type CrewResult,
  type CrewResultText,
  type CrewSender,
  type CrewTranscript,
  type CrewTranscriptTail,
} from "@shared/crewTranscript";
import type { FmEvent } from "@shared/events";
import type { SecretAsk, SecretMark, ShownSecret } from "@shared/hiddenSecrets";
import { userTextOf, withoutWordsMarks } from "@shared/servedFrame";
import { planItemStateSchema } from "@shared/taskPlan";
import { cutText, cutTextEnd } from "@shared/textCut";
import { z } from "zod";
import { bridgedToolFromShellCommand } from "../axi/appToolRegistry";
import { lineCalls } from "../axi/lineCalls";
import { APP_COMMAND_TOOL_NAME, runsTaskCommand, taskCommandShown } from "../axi/names";
import {
  clipHidden,
  firstLineHidden,
  type HiddenText,
  linesHidden,
  plainText,
  sliceHidden,
  trimHidden,
} from "../observe/hiddenText";
import { hideObserveText, redactObserveText } from "../observe/redact";
import { CAPTAIN_MESSAGE_OPENINGS, CAPTAIN_WORDS_HEAD } from "../orchestrator/captainWakes";
import { shortCallId } from "../session/shortCallId";
import { withoutOutsideWords } from "../storage/outsideDataScrub";
import { holdsPicture } from "../storage/savedPictures";
import { spanWords, steerFiles, steerTyped } from "../storage/sentFiles";
import { steerPictures } from "../storage/sentPictureRead";
import {
  CLIENT_INTERRUPT_NOTICE,
  CLIENT_NOTICE,
  type FollowerRead,
  jsonlFilesIn,
  SessionFollower,
  sessionFilesIn,
} from "../storage/sessionReader";
import type { TaskEvent, TranscriptMarks } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { CaptainPrompts, entryTimeOf } from "./captainPrompts";
import { actionRead } from "./crewActions";
import { TranscriptTails } from "./crewTranscriptTails";
import {
  type MarkedText,
  type MarksOf,
  marksFrom,
  ReportSecrets,
  SECRET_REFS_MARK,
  secretMarks,
  seekSecret,
} from "./hiddenSecrets";

type JsonRecord = Record<string, unknown>;

/**
 * The app's own tools whose calls the Crewmate tab draws as blocks rather
 * than as calls (docs/task-card-tabs.md, "The Crewmate tab"): the plan a
 * progress note carries, a report, a card, the pull request. Named as the
 * tools name themselves (`crewTranscript.test.ts` holds them to the tools).
 */
export const CREW_BLOCK_TOOLS = {
  plan: "note_progress",
  report: "report",
  card: "emit_card",
  change: "open_change",
} as const;

export type CrewTranscriptsOptions = {
  /** Where the app keeps a task's sessions (`crewmates/<task>/sessions/`). */
  recordDirOf: (taskId: string) => string;
  /**
   * The file holding the session the crewmate runs now, when it is not the
   * copy in its record dir: a Claude client's own file while it holds a
   * turn's tail the copy has not caught up with yet.
   */
  currentSession?: (task: TaskRecord) => string | null;
  /**
   * The file where the reader keeps a task's captain's words (`captainSent`) with the revision
   * they were read at, in the folder that holds its record dir, so the first read after a start
   * takes them without reading a session that has not moved since. Absent, they are kept in
   * memory only.
   */
  keptWordsOf?: (taskId: string) => string;
  /** The most lines one transcript carries; `CREW_TRANSCRIPT_LINES_MAX` when absent. */
  linesMax?: number;
};

/**
 * The record's events a transcript reads beside its sessions: its steers, its stopped turns and
 * its brief's receipt. A reader that needs no other may pass only these (`TaskService.eventsOfKinds`).
 */
export const TRANSCRIPT_EVENT_KINDS = [
  "steered",
  "interrupted",
  "briefed",
] as const satisfies readonly TaskEvent["kind"][];

/**
 * What `captainSent` reads of a task's record: the marks of its `TRANSCRIPT_EVENT_KINDS`
 * (`TaskService.transcriptMarks`), and the events themselves, read only when the words must be
 * read again. A steer's or brief's words can run to many pages, which SQLite reads from the file
 * around its cache, so a read whose marks have not moved leaves them unread.
 */
export type TranscriptRecord = {
  marks: TranscriptMarks;
  events(): readonly TaskEvent[];
};

/** A record whose events are already read, its marks taken from them. */
export function heldTranscriptRecord(events: readonly TaskEvent[]): TranscriptRecord {
  return { marks: transcriptMarksOf(events), events: () => events };
}

/**
 * A session file of a task, and a read of it through this reader's follower,
 * taken only when called, so a reader that already holds what it needs from
 * an unchanged file neither parses it nor moves the followers' order.
 */
export type FollowedSession = {
  path: string;
  read: () => FollowerRead;
  /** The same read, its lines taken in a slice at a time first (`SessionFollower.readAhead`). */
  readAhead: () => Promise<FollowerRead>;
};

/** How many session files the reader follows at once, the least recently read let go first. */
const FOLLOWED_MAX = 16;
/**
 * How many tasks' captain's lines the reader keeps (`captainSent`), the least recently read let go
 * first: words alone, never a session's entries, so many more than the transcripts it keeps.
 */
const CAPTAIN_SENT_MAX = 256;

/**
 * A crewmate's sessions read as its Crewmate tab's transcript, at each read
 * and never stored (docs/task-card-tabs.md, "The Crewmate tab"). Each
 * session is followed as it grows through the one session reader
 * (`SessionFollower`), so a long session costs one parse; a transcript
 * whose sessions and record have not moved since the last read is the same
 * one. A session's generation is its follower's, which no other follower
 * shares, so the Claude client's own file standing in for the app's copy of
 * it, or the copy taking its place again, moves the transcript too.
 */
export class CrewTranscripts {
  private readonly followed = new Map<string, SessionFollower>();
  private readonly built = new Map<string, CrewTranscript>();
  private readonly captain = new Map<string, { revision: string; sent: readonly string[] }>();
  private readonly tails = new TranscriptTails();
  private readonly entryLines = new EntryLines();
  private readonly prompts = new CaptainPrompts();
  private keeping: Promise<void> = Promise.resolve();

  private readonly linesMax: number;

  constructor(private readonly options: CrewTranscriptsOptions) {
    this.linesMax = options.linesMax ?? CREW_TRANSCRIPT_LINES_MAX;
  }

  /** Resolves once every captain's words this reader read so far are kept (`keptWordsOf`). */
  kept(): Promise<void> {
    return this.keeping;
  }

  /**
   * The transcript of the task's crewmate: its sessions, oldest first, with
   * the lines it was sent told apart by the record's own `steered` events,
   * and the ones the captain sent that its session does not hold yet at the
   * end, queued. `events` is the task's timeline, or only its `TRANSCRIPT_EVENT_KINDS`; `servedBrief` reads its `briefed` receipt
   * back whole (`TaskService.servedBrief`), only when the transcript is read again.
   */
  of(
    task: TaskRecord,
    events: readonly TaskEvent[],
    closed: boolean,
    servedBrief: (receipt: TaskEvent) => string = (receipt) => receipt.text,
  ): CrewTranscript {
    const sessions = this.files(task).map((path) => ({ path, ...this.follower(path).read() }));
    const revision = [
      ...sessions.map((session) => `${basename(session.path)}:${session.generation}`),
      // A call names its file by its place in the working copy, which a move between computers
      // changes. A digest, since the revision reaches the captain's other devices.
      `w${createHash("sha1").update(task.worktreeDir).digest("base64url").slice(0, 8)}`,
      ...recordMarks(transcriptMarksOf(events), closed),
      SECRET_REFS_MARK,
    ].join("|");
    const held = this.built.get(task.id);
    if (held?.revision === revision) return held;
    const lines = this.linesOf(
      sessions.map((session) => ({ ...session, start: startOf(session.entries) })),
      task,
      events,
      closed,
      servedBrief,
      this.entryLines,
    );
    const earlier = Math.max(0, lines.length - this.linesMax);
    const transcript: CrewTranscript = {
      taskId: task.id,
      earlier,
      lines: earlier > 0 ? lines.slice(earlier) : lines,
      revision,
    };
    this.built.delete(task.id);
    this.built.set(task.id, transcript);
    this.tails.note(transcript);
    if (this.built.size > FOLLOWED_MAX) {
      const oldest = this.built.keys().next().value;
      if (oldest !== undefined) {
        this.built.delete(oldest);
        this.tails.forget(oldest);
      }
    }
    return transcript;
  }

  /**
   * The words of each line the captain sent in the transcript `of` reads, oldest first, kept per
   * task against each session file as it stands on disk and the record's own marks, never against
   * a follower, in memory and in the task's kept words file (`keptWordsOf`). Once one moved, only
   * its new lines are read, for its prompts alone (`captainLines`). A reader that needs
   * only these - the merge question's current answer, read for every approved change on each pass
   * over a project's batch - then reads and redacts no session, and none of the record's events,
   * while none moved, however many other tasks' transcripts pushed this one out of the followers
   * and transcripts this reader keeps, and after a start.
   */
  captainSent(task: TaskRecord, record: TranscriptRecord, closed: boolean): readonly string[] {
    const recorded = jsonlFilesIn(this.options.recordDirOf(task.id));
    const current = this.options.currentSession?.(task) ?? null;
    // More than `files` reads, sidecars and the copy the current session stands in for included,
    // so any session `of` reads that moves moves these marks, and no file is opened for them.
    const files = current && !recorded.includes(current) ? [...recorded, current] : recorded;
    const marks = files.map(fileMark);
    const held = this.captain.get(task.id);
    this.captain.delete(task.id);
    // A file gone from under its name reads as whatever its follower still holds, which no mark
    // can name: `of` answers for it each time.
    if (marks.some((mark) => mark === undefined))
      return captainSentWords(this.of(task, record.events(), closed).lines);
    const revision = [...marks, ...recordMarks(record.marks, closed)].join("|");
    // Only a task whose record dir holds a session keeps its words, so no read makes a task's folder.
    const keptAt = recorded.length > 0 ? this.options.keptWordsOf?.(task.id) : undefined;
    let sent =
      held?.revision === revision
        ? held.sent
        : keptAt === undefined
          ? undefined
          : keptWordsAt(keptAt, revision);
    if (!sent) {
      const events = record.events();
      const read = captainSentWords(
        this.captainLines(task, events, closed) ?? this.of(task, events, closed).lines,
      );
      sent = read;
      // Off the main thread, one at a time, so a later write never lands under an earlier one
      // and no two share the temporary file.
      if (keptAt !== undefined)
        this.keeping = this.keeping.then(() => keepWords(keptAt, revision, read));
    }
    this.captain.set(task.id, { revision, sent });
    if (this.captain.size > CAPTAIN_SENT_MAX) {
      const oldest = this.captain.keys().next().value;
      if (oldest !== undefined) this.captain.delete(oldest);
    }
    return sent;
  }

  /**
   * What `captainSent` opens for a task whose words are kept, read off the main thread: how each
   * session file in its record dir stands, and the kept words. It answers nothing: the reads leave
   * them in the system's file cache, so the first `captainSent` after a start waits on no disk,
   * and one that fails here is left to that read.
   */
  async readAhead(taskId: string): Promise<void> {
    const dir = this.options.recordDirOf(taskId);
    const keptAt = this.options.keptWordsOf?.(taskId);
    const names = await readdir(dir).catch(() => []);
    await Promise.allSettled([
      ...names.filter((name) => name.endsWith(".jsonl")).map((name) => stat(join(dir, name))),
      ...(keptAt === undefined ? [] : [readFile(keptAt)]),
    ]);
  }

  /**
   * Lines with the captain's the same as the transcript `of` reads, from its sessions' prompts;
   * null when only the whole transcript says: a session's prompts alone do not say enough, or the
   * transcript may pass the bound past which it leaves out its earliest lines.
   */
  private captainLines(
    task: TaskRecord,
    events: readonly TaskEvent[],
    closed: boolean,
  ): readonly CrewLine[] | null {
    const sessions: OrderedSession[] = [];
    let others = 0;
    for (const path of this.files(task)) {
      const prompts = this.prompts.read(path);
      if (!prompts) return null;
      others += prompts.otherLines;
      sessions.push({ path, entries: prompts.entries, start: prompts.start });
    }
    const lines = this.linesOf(sessions, task, events, closed);
    return lines.length + others > this.linesMax ? null : lines;
  }

  private linesOf(
    sessions: readonly OrderedSession[],
    task: TaskRecord,
    events: readonly TaskEvent[],
    closed: boolean,
    servedBrief: (receipt: TaskEvent) => string = (receipt) => receipt.text,
    kept?: EntryLines,
    marks: MarksOf = secretMarks,
  ): CrewLine[] {
    const { steers, stops } = recordParts(events);
    const ordered = [...sessions].sort(
      (a, b) =>
        (a.start ?? Number.POSITIVE_INFINITY) - (b.start ?? Number.POSITIVE_INFINITY) ||
        a.path.localeCompare(b.path),
    );
    return transcriptLines(
      ordered.map(({ path, entries }) => ({ file: basename(path), entries })),
      task.worktreeDir,
      steers,
      stops,
      closed,
      briefOf(
        events.find((event) => event.kind === "briefed"),
        servedBrief,
      ),
      kept,
      marks,
    );
  }

  /**
   * The transcript `of` just answered, as the lines from the first one that
   * moved since `base`, one of its task's latest few; null when `base` is
   * not among them (`TranscriptTails`).
   */
  tail(transcript: CrewTranscript, base: string): CrewTranscriptTail | null {
    return this.tails.tail(transcript, base);
  }

  /**
   * The one value a press asks for (docs/private-details.md, "Hidden secrets"), read again from the
   * task's sessions and kept nowhere; null when they no longer hold it, or do not say for sure which
   * value it is. `writing` is what the crewmate writes in a turn its session does not hold yet.
   */
  secret(
    task: TaskRecord,
    events: readonly TaskEvent[],
    closed: boolean,
    servedBrief: (receipt: TaskEvent) => string,
    ask: SecretAsk,
    writing: HiddenText,
  ): ShownSecret | null {
    const reports = new ReportSecrets(events, () =>
      this.files(task).map((path) => this.follower(path).read().entries),
    );
    if (!("ref" in ask)) {
      const value = reports.value(ask);
      return value === undefined ? null : reports.shown(value);
    }
    const { marks, found } = seekSecret(ask.ref);
    marks(writing);
    if (found() === undefined && ask.result !== undefined) this.result(task, ask.result, marks);
    if (found() === undefined)
      this.linesOf(
        this.files(task).map((path) => {
          const { entries } = this.follower(path).read();
          return { path, entries, start: startOf(entries) };
        }),
        task,
        events,
        closed,
        servedBrief,
        // Kept lines were built with a window's marks, and would never show the seeker a value.
        undefined,
        marks,
      );
    const value = found();
    return value === undefined ? null : reports.shown(value);
  }

  /** A call's whole result, by the ref its line carries, cut at its bound; null when it is gone. */
  result(task: TaskRecord, ref: string, marks: MarksOf = secretMarks): CrewResultText | null {
    const entry = this.entryAt(task, ref);
    const message = entry?.message as JsonRecord | undefined;
    if (message?.role !== "toolResult") return null;
    const read = hideObserveText(textOf(message.content));
    const length = read.text.trimEnd().length;
    const text = cutText(read.text.slice(0, length), CREW_RESULT_TEXT_MAX);
    return {
      text,
      cut: Math.max(0, length - CREW_RESULT_TEXT_MAX),
      ...marksField(marks(sliceHidden(read, 0, text.length))),
    };
  }

  /** A picture a call's result holds, by the ref its line carries; null when it is gone. */
  picture(task: TaskRecord, ref: string): CrewPicture | null {
    const last = ref.lastIndexOf("#");
    if (last <= 0) return null;
    const content = (this.entryAt(task, ref.slice(0, last))?.message as JsonRecord | undefined)
      ?.content;
    const image = Array.isArray(content)
      ? (content[Number(ref.slice(last + 1))] as JsonRecord | undefined)
      : undefined;
    if (image?.type !== "image" || !holdsPicture(image)) return null;
    try {
      return {
        mimeType: typeof image.mimeType === "string" ? image.mimeType : "image/png",
        data: String(image.data),
      };
    } catch {
      // Its file was written again or removed since it was read.
      return null;
    }
  }

  /** The entry a `<file>#<entry id>` ref names in the task's sessions; the file never holds a `#`. */
  private entryAt(task: TaskRecord, ref: string): JsonRecord | undefined {
    const split = ref.indexOf("#");
    if (split <= 0) return undefined;
    const file = ref.slice(0, split);
    const entryId = ref.slice(split + 1);
    const path = this.files(task).find((candidate) => basename(candidate) === file);
    if (!path) return undefined;
    const { entries } = this.follower(path).read();
    return entries.find((candidate, index) => entryIdOf(candidate, index) === entryId);
  }

  /**
   * The task's session files, each read on call through this reader's
   * followers under their cap, for another reading of the same entries
   * (`CrewTurnSpans`) that keeps none of them.
   */
  sessions(task: TaskRecord): FollowedSession[] {
    return this.files(task).map((path) => ({
      path,
      read: () => this.follower(path).read(),
      readAhead: async () => {
        // One follower for both, so letting it go under the cap meanwhile loses nothing it took in.
        const follower = this.follower(path);
        await follower.readAhead();
        return follower.read();
      },
    }));
  }

  private files(task: TaskRecord): string[] {
    return crewSessionFiles(
      this.options.recordDirOf(task.id),
      this.options.currentSession?.(task) ?? null,
    );
  }

  private follower(path: string): SessionFollower {
    let follower = this.followed.get(path);
    if (follower) this.followed.delete(path);
    else follower = new SessionFollower(path);
    this.followed.set(path, follower);
    if (this.followed.size > FOLLOWED_MAX) {
      const oldest = this.followed.keys().next().value;
      if (oldest !== undefined) this.followed.delete(oldest);
    }
    return follower;
  }
}

/** The words of each line the captain sent, oldest first. */
export function captainSentWords(lines: readonly CrewLine[]): string[] {
  return lines.flatMap((line) =>
    line.kind === "sent" && line.from === "captain" ? [line.text] : [],
  );
}

/** What a transcript reads of the record beside its sessions: its steers and its stopped turns. */
function recordParts(events: readonly TaskEvent[]) {
  return {
    steers: events.filter((event) => event.kind === "steered"),
    stops: events.filter(
      (event) => event.kind === "interrupted" && event.data?.effect === "aborted-turn",
    ),
  };
}

/** `TaskService.transcriptMarks` of a task whose events these are, worked out from the events. */
export function transcriptMarksOf(events: readonly TaskEvent[]): TranscriptMarks {
  const { steers, stops } = recordParts(events);
  return {
    steers: steers.length,
    lastSteer: steers.at(-1)?.id ?? 0,
    reads: steers.reduce((count, steer) => count + (readsOf(steer)?.length ?? 0), 0),
    stops: stops.length,
  };
}

/** The part of a transcript's revision its record gives, the same text a kept words file holds. */
function recordMarks(marks: TranscriptMarks, closed: boolean): string[] {
  return [
    `s${marks.steers}:${marks.lastSteer}`,
    // A read noted on a steer already recorded changes where it reads, though no event was added.
    `r${marks.reads}`,
    `i${marks.stops}`,
    closed ? "closed" : "open",
  ];
}

/**
 * A session file as it stands on disk, read without opening it: which file it is, how long and
 * when it was last written, so any line added or another file in its place moves it; undefined
 * when it cannot be read.
 */
function fileMark(path: string): string | undefined {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return `${path}:${ino}:${size}:${mtimeMs}`;
  } catch {
    return undefined;
  }
}

/**
 * The kept words' format. Their revision names the files and record marks they were read from,
 * never how they were read, so a change to which lines `transcriptLines` and `captainSentWords`
 * take as the captain's moves this number, and words an earlier version kept are read again.
 */
const KEPT_WORDS_FORMAT = 1;

const keptWordsSchema = z.object({
  format: z.literal(KEPT_WORDS_FORMAT),
  revision: z.string(),
  sent: z.array(z.string()),
});

/** The words kept at `path` when they were read at `revision`; a missing or unreadable file keeps none. */
function keptWordsAt(path: string, revision: string): readonly string[] | undefined {
  try {
    const kept = keptWordsSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return kept.success && kept.data.revision === revision ? kept.data.sent : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the words at `path` whole: a read finds the file it replaces until the rename. */
async function keepWords(path: string, revision: string, sent: readonly string[]): Promise<void> {
  const next = `${path}.next`;
  try {
    await writeFile(next, `${JSON.stringify({ format: KEPT_WORDS_FORMAT, revision, sent })}\n`, {
      mode: 0o600,
    });
    await rename(next, path);
  } catch (caught) {
    // The file only spares a later start reading the sessions: one not kept reads them again
    // then, and the words this read answered stand.
    console.warn("[crew] the captain's words could not be kept:", caught);
  }
}

/**
 * A crewmate's session files: those its record dir holds, with the file
 * holding the session it runs now (`currentSession`) in place of the copy
 * of it by the same name.
 */
export function crewSessionFiles(recordDir: string, current: string | null): string[] {
  const files = sessionFilesIn(recordDir);
  if (!current || files.includes(current)) return files;
  // The same session, further along: it stands in for the copy of it.
  return [...files.filter((file) => basename(file) !== basename(current)), current];
}

const LIVE_TEXT_MAX = 16_000;

/**
 * What each crewmate is writing in its running turn, before its session
 * holds it: the text since its last call, cleared at each call and at the
 * turn's end, when the session has it. Fed from the one event seam.
 */
export class CrewLiveText {
  private readonly text = new Map<string, string>();

  apply(event: FmEvent): void {
    switch (event.type) {
      case "assistant_delta": {
        const current = this.text.get(event.taskId) ?? "";
        this.text.set(event.taskId, cutTextEnd(current + event.text, LIVE_TEXT_MAX));
        return;
      }
      case "tool_start":
      case "tool_end":
      case "turn_end":
      case "turn_failed":
      case "task_finished":
        this.text.delete(event.taskId);
        return;
      default:
        return;
    }
  }

  read(taskId: string, since: number | null): CrewLive {
    const read = this.writing(taskId);
    return { taskId, text: read.text, since, ...marksField(secretMarks(read)) };
  }

  /** What the crewmate is writing now, with the secrets hidden in it. */
  writing(taskId: string): HiddenText {
    return hideObserveText(this.text.get(taskId) ?? "");
  }
}

/** A line's texts, each under its field, and the marks the ones that hide a secret carry. */
function marked<F extends keyof CrewLineHidden>(
  marks: MarksOf,
  texts: Record<F, MarkedText>,
): Record<F, string> & { hidden?: CrewLineHidden } {
  const fields = Object.entries(texts) as [F, MarkedText][];
  const hidden = fields.flatMap(([field, read]) => {
    const found = marks(read);
    return found ? [[field, found] as const] : [];
  });
  return {
    ...(Object.fromEntries(fields.map(([field, { text }]) => [field, text])) as Record<F, string>),
    ...(hidden.length > 0 ? { hidden: Object.fromEntries(hidden) } : {}),
  };
}

const marksField = (hidden: SecretMark[] | undefined) => (hidden ? { hidden } : {});

type SessionEntries = { file: string; entries: readonly JsonRecord[] };

/** A session file's entries, with the first time it gives, which orders it among its task's. */
type OrderedSession = { path: string; start: number | null; entries: readonly JsonRecord[] };

type Call = Extract<CrewLine, { kind: "tool" }>;

/** The steers the prompts read so far showed, as `sentLines` reads and adds to them. */
type Delivered = { add(steer: number): void; has(steer: number): boolean };

/**
 * The lines each session entry built, kept beside the entry the session
 * follower holds, so a read of a grown session builds and redacts only the
 * entries it has not built before (`CrewTranscripts`). Keyed by the entry
 * object itself, so what it keeps goes when the follower lets the entries
 * go and stays at one entry's lines for each entry followed. An assistant
 * entry is built again when its content array or ending is replaced, as the
 * Claude mapper does when a later line of the same message arrives, or when
 * where it stands (its id, time or working copy) differs. A prompt is built
 * again when what it reads of the record differs: the steers a read noted
 * at it, or for one no read was noted at, the steers recorded before reads
 * were noted and which of them earlier prompts carried; the brief reads
 * the whole record.
 * Every reader of one `EntryLines` hands in the same `MarksOf`, since a kept
 * line holds the marks it was built with: a press seeking a value reads with
 * its own. Lines kept here are never changed: a call's result is set on a copy,
 * itself kept for that call and result, so an unchanged line is the same
 * object read after read and `TranscriptTails` prints it once.
 */
export class EntryLines {
  private readonly said = new WeakMap<
    JsonRecord,
    {
      content: unknown;
      stopReason: unknown;
      errorMessage: unknown;
      id: string;
      at: number;
      worktree: string;
      lines: readonly CrewLine[];
    }
  >();
  private readonly sent = new WeakMap<
    JsonRecord,
    {
      id: string;
      at: number;
      context: string;
      lines: readonly CrewLine[];
      delivered: readonly number[];
    }
  >();
  private readonly prompts = new WeakMap<
    JsonRecord,
    { session: unknown; prompt: { text: string; held: string[]; notes: string[] } | null }
  >();
  private readonly results = new WeakMap<JsonRecord, { ref: string; result: CrewResult }>();
  private readonly answered = new WeakMap<Call, { result: CrewResult; line: Call }>();

  /** An assistant entry's lines. */
  assistant(
    message: JsonRecord,
    id: string,
    at: number,
    worktree: string,
    build: () => CrewLine[],
  ): readonly CrewLine[] {
    const held = this.said.get(message);
    if (
      held &&
      held.content === message.content &&
      held.stopReason === message.stopReason &&
      held.errorMessage === message.errorMessage &&
      held.id === id &&
      held.at === at &&
      held.worktree === worktree
    ) {
      return held.lines;
    }
    const lines = build();
    this.said.set(message, {
      content: message.content,
      stopReason: message.stopReason,
      errorMessage: message.errorMessage,
      id,
      at,
      worktree,
      lines,
    });
    return lines;
  }

  /**
   * A user entry's prompt: its words, where the session's read of it names
   * it and how a read there is noted; null for one that is nobody's words.
   */
  prompt(
    entry: JsonRecord,
    session: unknown,
    build: () => { text: string; held: string[]; notes: string[] } | null,
  ): { text: string; held: string[]; notes: string[] } | null {
    const held = this.prompts.get(entry);
    if (held && held.session === session) return held.prompt;
    const prompt = build();
    this.prompts.set(entry, { session, prompt });
    return prompt;
  }

  /**
   * A prompt's lines, built again when `context` differs: what of the record
   * (its steers and brief) and of the prompts before it the lines read. The
   * steers it shows join `delivered`, kept or built.
   */
  user(
    entry: JsonRecord,
    id: string,
    at: number,
    context: string,
    delivered: Set<number>,
    build: (shown: Delivered) => CrewLine[],
  ): readonly CrewLine[] {
    const held = this.sent.get(entry);
    if (held && held.id === id && held.at === at && held.context === context) {
      for (const steer of held.delivered) delivered.add(steer);
      return held.lines;
    }
    // Every steer the prompt shows is kept, one an earlier prompt showed too: the retry's lines
    // stay warm when that earlier prompt goes, and then it is the one that delivers the steer.
    const shown: number[] = [];
    const lines = build({
      add: (steer) => {
        shown.push(steer);
        delivered.add(steer);
      },
      has: (steer) => delivered.has(steer),
    });
    this.sent.set(entry, { id, at, context, lines, delivered: shown });
    return lines;
  }

  /** A tool result entry's result, by the ref its call's line carries. */
  result(message: JsonRecord, ref: string, build: (ref: string) => CrewResult): CrewResult {
    const held = this.results.get(message);
    if (held?.ref === ref) return held.result;
    const result = build(ref);
    this.results.set(message, { ref, result });
    return result;
  }

  /** A call's line with its result. */
  withResult(call: Call, result: CrewResult): Call {
    const held = this.answered.get(call);
    if (held?.result === result) return held.line;
    const line = { ...call, result };
    this.answered.set(call, { result, line });
    return line;
  }
}

/**
 * The brief a first prompt served, whole, and for each prompt that served it, by `promptDigest`,
 * how long the context it added after the lane's messages was and which lane rows it carried
 * (`TaskTurns.notePromptContext`).
 */
type ServedBrief = { text: string; contexts: Readonly<Record<string, unknown>> };

/** A prompt as its session holds it, ends trimmed, named by its text alone. */
export function promptDigest(prompt: string): string {
  return createHash("sha256").update(withoutWordsMarks(prompt).trim()).digest("hex").slice(0, 32);
}

function briefOf(
  receipt: TaskEvent | undefined,
  served: (receipt: TaskEvent) => string,
): ServedBrief | undefined {
  if (!receipt) return undefined;
  const contexts = receipt.data?.contexts;
  return {
    text: served(receipt),
    contexts: contexts && typeof contexts === "object" ? (contexts as Record<string, unknown>) : {},
  };
}

/** The lines of a crewmate's sessions, oldest first, with what its record says about them. */
export function transcriptLines(
  sessions: readonly SessionEntries[],
  worktree: string,
  steers: readonly TaskEvent[],
  stops: readonly TaskEvent[],
  closed: boolean,
  servedBrief?: ServedBrief,
  kept: EntryLines = new EntryLines(),
  marks: MarksOf = secretMarks,
): CrewLine[] {
  const lines: CrewLine[] = [];
  /** Where in `lines` each call stands, by its id, until its result arrives. */
  const calls = new Map<string, number>();
  const delivered = new Set<number>();
  /** The newest time a prompt reached the crewmate: a later steer is still on its way. */
  let lastPrompt = Number.NEGATIVE_INFINITY;
  let briefed = false;
  // The first prompt is the brief; its receipt, when kept, is the brief it served.
  const receipt = servedBrief ?? null;
  // What each prompt's lines read from the record, gathered once for the whole read, so a prompt is
  // built again only when what it reads moved (`EntryLines.user`).
  const recorded = new Map(
    steers.map((steer) => [
      steer,
      JSON.stringify([steer.id, steer.actor, steer.at, steer.text, steer.data]),
    ]),
  );
  const digest = (parts: readonly unknown[]) =>
    createHash("sha1").update(JSON.stringify(parts)).digest("base64");
  const notedAt = new Map<string, TaskEvent[]>();
  for (const steer of steers) {
    for (const note of readsOf(steer) ?? [])
      notedAt.set(note, [...(notedAt.get(note) ?? []), steer]);
  }
  const position = new Map(steers.map((steer, index) => [steer, index]));
  const older = steers.filter(unnoted);
  const olderKey = digest(older.map((steer) => recorded.get(steer)));
  const wholeKey = digest([receipt, ...recorded.values()]);
  /**
   * What `sentLines` reads for one prompt: for the brief, the record whole; for a prompt a read was
   * noted at, the steers noted there; for any other, the steers recorded before reads were noted
   * and which of them the prompts before it carried.
   */
  const contextOf = (noted: readonly TaskEvent[]): string => {
    if (!briefed) return `brief|${wholeKey}`;
    if (noted.length > 0) return `noted|${digest(noted.map((steer) => recorded.get(steer)))}`;
    return `older|${olderKey}|${older.flatMap((steer) => (delivered.has(steer.id) ? [steer.id] : [])).join(",")}`;
  };
  let clock = 0;
  for (const { file, entries } of sessions) {
    // An entry id Pi or Antigravity gives is unique only within its session, which its read names.
    const session = entries.find((entry) => entry.type === "session")?.id;
    entries.forEach((entry, index) => {
      const at = entryTimeOf(entry) ?? clock;
      clock = Math.max(clock, at);
      const id = `${file}#${entryIdOf(entry, index)}`;
      if (entry.type === "compaction") {
        lines.push({ kind: "compacted", id, at });
        return;
      }
      if (entry.type !== "message") return;
      const message = entry.message as JsonRecord | undefined;
      if (!message) return;
      if (message.role === "user") {
        // The client's own notices - one of its background commands finished,
        // a turn was interrupted - are nobody's words: the record says the rest.
        if (message.commandMode === CLIENT_NOTICE) return;
        const prompt = kept.prompt(entry, session, () => {
          const text = userTextOf(message.content).trim();
          if (!text || CLIENT_INTERRUPT_NOTICE.test(text)) return null;
          // Where the session's read of an input names it (`input_read`'s entry).
          const served = [entry.served, entry.id].find((at) => typeof at === "string");
          const held = [
            ...(served ? [`id:${served}`] : []),
            ...(typeof session === "string" && typeof entry.id === "string"
              ? [`id:${session}/${entry.id}`]
              : []),
          ];
          return { text, held, notes: notesOf(text, held) };
        });
        if (!prompt) return;
        const noted = [...new Set(prompt.notes.flatMap((note) => notedAt.get(note) ?? []))].sort(
          (a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0),
        );
        const sent = kept.user(entry, id, at, contextOf(noted), delivered, (shown) =>
          sentLines(
            { marks, id, at, text: prompt.text, steers, delivered: shown },
            briefed ? undefined : receipt,
            false,
            noted,
          ),
        );
        lastPrompt = Math.max(lastPrompt, at);
        lines.push(...sent);
        briefed = true;
        return;
      }
      if (message.role === "assistant") {
        for (const line of kept.assistant(message, id, at, worktree, () =>
          assistantLines(marks, message, id, at, worktree),
        )) {
          // A call's line is named by its call's id, cut short.
          if (line.kind === "tool") calls.set(line.id, lines.length);
          lines.push(line);
        }
        return;
      }
      if (message.role === "toolResult") {
        const callId = typeof message.toolCallId === "string" ? message.toolCallId : "";
        const place = calls.get(shortCallId(callId));
        if (place === undefined) return;
        const call = lines[place];
        if (call?.kind !== "tool") return;
        lines[place] = kept.withResult(
          call,
          kept.result(message, `${file}#${entryIdOf(entry, index)}`, (ref) =>
            resultOf(marks, message, ref),
          ),
        );
      }
    });
  }
  for (const stop of stops) {
    placeByTime(lines, {
      kind: "stopped",
      id: `stop#${stop.id}`,
      at: stop.at,
      by: senderOf(stop),
    });
  }
  // A line the captain sent that the session does not hold: on its way while
  // no prompt reached the crewmate after it, or no input its session read
  // carried it, else it went out in other words. One kept on the lane for a
  // later turn, or never read, before the task closed never reached it, and
  // says so.
  for (const steer of steers) {
    if (delivered.has(steer.id) || steer.actor !== "captain") continue;
    const line = steerLine(marks, steer, `steer#${steer.id}`, steer.at, false);
    // One its session read reads as sent even where no entry is known; only an older one goes by clock.
    const waiting = neverRead(steer) || (unnoted(steer) && steer.at >= lastPrompt);
    if (waiting && !closed) lines.push({ ...line, queued: true });
    else if (waiting && (keptForLaterTurn(steer) || neverRead(steer)))
      lines.push({ ...line, queued: true, undelivered: true });
    else placeByTime(lines, line);
  }
  return lines;
}

/** The lines one assistant entry reads as. */
function assistantLines(
  marks: MarksOf,
  message: JsonRecord,
  id: string,
  at: number,
  worktree: string,
): CrewLine[] {
  const lines: CrewLine[] = [];
  const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
  let words = "";
  const flush = (part: number) => {
    const said = words.trim();
    words = "";
    if (said) {
      lines.push({
        kind: "said",
        id: `${id}#${part}`,
        at,
        ...marked(marks, { text: bounded(hideObserveText(said)) }),
      });
    }
  };
  content.forEach((part, partIndex) => {
    if (part.type === "text" && typeof part.text === "string") {
      words += `${words ? "\n\n" : ""}${part.text}`;
      return;
    }
    if (part.type !== "toolCall" || typeof part.name !== "string") return;
    flush(partIndex);
    const callId = typeof part.id === "string" && part.id ? part.id : `${id}#${partIndex}`;
    const args = (
      part.arguments && typeof part.arguments === "object" ? part.arguments : {}
    ) as JsonRecord;
    const { blocks, others } = blocksOf(marks, part.name, args, `${id}#${partIndex}`, at);
    lines.push(...blocks);
    if (blocks.length > 0 && !others) return;
    lines.push(callLine(marks, part.name, args, shortCallId(callId), at, worktree));
  });
  flush(content.length);
  if (message.stopReason === "error") {
    const error =
      typeof message.errorMessage === "string" ? message.errorMessage : "The turn failed.";
    lines.push({
      kind: "failed",
      id: `${id}#error`,
      at,
      ...marked(marks, { text: hideObserveText(error) }),
    });
  }
  return lines;
}

/**
 * The lines one prompt the crewmate was sent reads as: each steer the
 * record holds whose words it carries, by who sent it, or one line from the
 * app when no steer names it (a wake the host sent itself). The record's
 * steer is the steer's whole text, so this is a match on exact words the
 * host wrote, never a reading of them. The first prompt is the brief: the
 * part before the first steer it carries, which a stop before the first turn
 * can send together with a steer.
 */
function sentLines(
  {
    marks,
    id,
    at,
    text,
    steers,
    delivered,
  }: {
    marks: MarksOf;
    id: string;
    at: number;
    text: string;
    steers: readonly TaskEvent[];
    delivered: Delivered;
  },
  brief?: ServedBrief | null,
  carriedKnown = false,
  // The steers the session's read of this very entry noted as carried, in record order.
  noted: readonly TaskEvent[] = [],
): CrewLine[] {
  const briefLines = (shown: HiddenText): CrewLine[] =>
    shown.text ? [{ kind: "brief", id, at, ...marked(marks, { text: bounded(shown) }) }] : [];
  if (brief) {
    // The brief the receipt served, whole, ends where it ends in the prompt. The lane's messages
    // that rode with it follow it, and the context its turn added follows them, as the receipt kept
    // for this very prompt says: only the steers of the rows it carried are matched between, and
    // the context reads with the brief. A prompt the receipt kept nothing for - one sent before
    // receipts kept it - has no known boundary: it reads whole only when no captain's message, the
    // one kind that carries files, opens after the brief, else as the served brief alone. Its
    // steers read as their own lines where their records place them, none claimed as delivered.
    const start = text.indexOf(brief.text);
    if (start >= 0) {
      const end = start + brief.text.length;
      const kept = brief.contexts[promptDigest(text)];
      const length = (kept as { length?: unknown } | undefined)?.length;
      const rows = (kept as { rows?: unknown } | undefined)?.rows;
      if (typeof length !== "number" || !Array.isArray(rows)) {
        const opens = CAPTAIN_MESSAGE_OPENINGS.some((opening) => text.includes(opening, end));
        return briefLines(trimHidden(hideObserveText(opens ? text.slice(0, end) : text)));
      }
      // The rows the turn handed, those its session read here or recorded before reads were noted.
      const carried = steers.filter(
        (steer) => rows.includes(steer.data?.inboxId) && (unnoted(steer) || noted.includes(steer)),
      );
      const context = Math.max(end, text.length - length);
      const lane = text.slice(end, context);
      const shown = trimHidden(
        hideObserveText(
          lane.trim()
            ? [text.slice(0, end), text.slice(context)].map((part) => part.trim()).join("\n\n")
            : text,
        ),
      );
      return [
        ...briefLines(shown),
        ...(lane.trim()
          ? sentLines(
              { marks, id: `${id}#sent`, at, text: lane, steers: carried, delivered },
              undefined,
              true,
            )
          : []),
      ];
    }
  }
  // The record keeps a steer's text as `TaskTurns.recordSteer` wrote it - outside words noted,
  // then redacted - so it is found in the prompt written the same way.
  const read = hideObserveText(withoutOutsideWords(text, at));
  const prompt = read.text;
  // Where in the prompt a steer stands, each place read once, so two steers with the same words
  // (two lines of pictures or files alone) are two places, never one place twice.
  const taken = new Set<number>();
  // The rows noted with the session's read of this entry are what it carried. A prompt with none
  // is matched by words, only to steers recorded before reads were noted: one recorded since is
  // placed by its reads alone.
  const known = carriedKnown || noted.length > 0;
  const candidates = carriedKnown ? steers : known ? noted : steers.filter(unnoted);
  // Every row a read confirms here is shown here, one it confirmed at an earlier entry too: a
  // retry carried it again. Only a match by words leaves out a steer already shown.
  const fresh = known
    ? candidates
    : matched(
        prompt,
        candidates.filter((steer) => !delivered.has(steer.id)),
        taken,
      );
  if (known) for (const steer of fresh) placeOf(prompt, steer, taken);
  if (brief !== undefined) {
    // The brief reads as it was sent, outside words included, up to the first message after it: a
    // steer it carries, or any captain's message, matched or not, whose files follow its opening.
    const whole = hideObserveText(text);
    const sent = whole.text;
    const cuts = [
      ...fresh
        .map(steerHead)
        .filter(Boolean)
        .map((head) => sent.indexOf(head)),
      ...CAPTAIN_MESSAGE_OPENINGS.map((opening) => sent.indexOf(opening)),
    ].filter((start) => start >= 0);
    const briefText =
      cuts.length > 0 || fresh.length === 0
        ? sliceHidden(whole, 0, cuts.length > 0 ? Math.min(...cuts) : sent.length)
        : sliceHidden(read, 0, Math.min(...taken));
    return [
      ...briefLines(trimHidden(briefText)),
      ...fresh.map((steer, index) => {
        delivered.add(steer.id);
        return steerLine(marks, steer, `${id}#${index}`, at, false, read);
      }),
    ];
  }
  // A steer the crewmate was sent again - a turn's end took it back and sent it
  // as the next turn - reads as its sender's line again, never as the app's.
  const carried = fresh.length > 0 || known ? fresh : matched(prompt, candidates, new Set());
  if (carried.length === 0) {
    // A captain's message no steer was matched to stops at its lead: what follows is theirs and
    // its files, which the app's own line never shows.
    const shown = sliceHidden(read, 0, (captainLead(prompt) ?? prompt).length);
    return [
      {
        kind: "sent",
        id,
        at,
        from: "app",
        ...marked(marks, { text: bounded(shown) }),
        queued: false,
      },
    ];
  }
  return carried.map((steer, index) => {
    delivered.add(steer.id);
    return steerLine(marks, steer, carried.length === 1 ? id : `${id}#${index}`, at, false, read);
  });
}

/** How a read of a prompt held at `held` would be noted on a steer it carried (`inputNote`, `entryNote`). */
function notesOf(text: string, held: readonly string[]): string[] {
  return held.flatMap((at) => [inputNote(text, at), entryNote(at)]);
}

/**
 * How a read of an input is noted on the steers it carried (`TaskEventStore.notePromptRows`): its
 * words' digest and the session record's entry that holds it, `?` where its session named none.
 */
export function inputNote(text: string, entry: string | undefined): string {
  return `${promptDigest(text)}@${entry ?? "?"}`;
}

/**
 * How a read is noted when only the entry that holds the input is known, not its words: a prompt an
 * earlier run of the app handed (`CrewSteer.adoptPrompt`). The entry names one saved input.
 */
export function entryNote(entry: string): string {
  return `*@${entry}`;
}

/** The reads noted on a steer recorded since reads were noted; none on an older one. */
function readsOf(steer: TaskEvent): string[] | undefined {
  const prompts = steer.data?.prompts;
  return Array.isArray(prompts) ? prompts.filter((note) => typeof note === "string") : undefined;
}

/** A steer recorded before the record noted the inputs that carried its row. */
function unnoted(steer: TaskEvent): boolean {
  return readsOf(steer) === undefined;
}

/** A steer recorded since rows were noted that no input its session read has carried yet. */
function neverRead(steer: TaskEvent): boolean {
  return readsOf(steer)?.length === 0;
}

/** Where a steer's recorded text stands in a prompt from `from`, its files left out between. */
function placeOf(
  prompt: string,
  steer: TaskEvent,
  taken: Set<number>,
  from = 0,
  allowed: (start: number) => boolean = () => true,
): { start: number; files?: [number, number] } | undefined {
  const at = steer.data?.filesAt;
  const split = typeof at === "number" && at >= 0 && at <= steer.text.length;
  // The record left the files block out at `filesAt`; the prompt holds both sides around it.
  const head = steerHead(steer);
  const tail = split ? withoutWordsMarks(steer.text.slice(at)).trim() : "";
  if (!head && !tail) return undefined;
  for (
    let start = prompt.indexOf(head, from);
    start >= 0;
    start = prompt.indexOf(head, start + 1)
  ) {
    if (taken.has(start) || !allowed(start)) continue;
    const end = tail ? prompt.indexOf(tail, start + head.length) : start + head.length;
    if (end < 0) return undefined;
    // A tail found twice may be quoted in the files before it: where they end is not known.
    const ends = tail && prompt.includes(tail, end + 1) ? prompt.length : end;
    taken.add(start);
    return {
      start,
      ...(split ? { files: [start + head.length, tail ? ends : prompt.length] } : {}),
    };
  }
  return undefined;
}

/**
 * The steers a prompt no turn noted rows for carries, by their words, read in order through it: a
 * captain's message at a time, the next one found after the last; the span where a matched one's
 * files stood, and all of the prompt from a captain's message no steer matches, may hold file text
 * that repeats any message's words, so nothing is read as sent there.
 */
function matched(prompt: string, steers: readonly TaskEvent[], taken: Set<number>): TaskEvent[] {
  const found = new Set<TaskEvent>();
  const skipped: [number, number][] = [];
  let open = prompt.length;
  const allowed = (start: number) =>
    start < open && !skipped.some(([from, to]) => start >= from && start < to);
  const openings = CAPTAIN_MESSAGE_OPENINGS.flatMap((opening) => {
    const all: number[] = [];
    for (let at = prompt.indexOf(opening); at >= 0; at = prompt.indexOf(opening, at + 1))
      all.push(at);
    return all;
  }).sort((a, b) => a - b);
  let cursor = 0;
  for (;;) {
    let next: { steer: TaskEvent; start: number; files?: [number, number] } | undefined;
    for (const steer of steers) {
      if (steer.actor !== "captain" || found.has(steer)) continue;
      const place = placeOf(prompt, steer, new Set(taken), cursor, allowed);
      if (place && (!next || place.start < next.start)) next = { steer, ...place };
    }
    const unmatched = openings.find((at) => at >= cursor && allowed(at));
    if (unmatched !== undefined && (!next || unmatched < next.start)) {
      open = Math.min(open, unmatched);
      break;
    }
    if (!next) break;
    found.add(next.steer);
    taken.add(next.start);
    cursor = next.files ? next.files[1] : next.start + steerHead(next.steer).length;
    if (next.files) skipped.push(next.files);
  }
  for (const steer of steers)
    if (steer.actor !== "captain" && placeOf(prompt, steer, taken, 0, allowed)) found.add(steer);
  return steers.filter((steer) => found.has(steer));
}

/** A steer's recorded words before where its files stood, or all of them. */
function steerHead(steer: TaskEvent): string {
  const at = steer.data?.filesAt;
  const split = typeof at === "number" && at >= 0 && at <= steer.text.length;
  // A prompt is read without its words marks (`userTextOf`), so the record's text is matched without them.
  return withoutWordsMarks(split ? steer.text.slice(0, at) : steer.text).trim();
}

/** The host's lead of a captain's message, before their words; undefined for any other prompt. */
function captainLead(prompt: string): string | undefined {
  const head = prompt.indexOf(CAPTAIN_WORDS_HEAD);
  return head < 0 ? undefined : prompt.slice(0, head).trimEnd();
}

/** `prompt` is the input that carried the steer, the one place its hidden values still stand: the record has none. */
function steerLine(
  marks: MarksOf,
  steer: TaskEvent,
  id: string,
  at: number,
  queued: boolean,
  prompt?: HiddenText,
): Extract<CrewLine, { kind: "sent" }> {
  const from = senderOf(steer);
  const via = steer.data?.via;
  const sent =
    from === "captain"
      ? sentPicturesOf({ kind: "steer", id: steer.id }, steerPictures(steer))
      : undefined;
  // A line that sent files shows the captain's words and a row for each,
  // never their previews; one whose words cannot be found shows its whole text.
  const typed = steerTyped(steer);
  const files = typed !== undefined ? sentFilesOf(steerFiles(steer)) : undefined;
  const kept = (words: string) =>
    marksFrom(bounded(plainText(redactObserveText(words))).text, prompt);
  const text = kept(
    typed !== undefined && files
      ? wordsWithFiles(typed, files, sent?.pictures)
      : (captainWords(steer) ?? steer.text),
  );
  return {
    kind: "sent",
    id,
    at,
    from,
    ...(files && typed !== undefined
      ? { files, ...marked(marks, { text, words: kept(typed) }) }
      : marked(marks, { text })),
    queued,
    ...(from === "captain"
      ? { via: via === "crewmate-tab" ? "crewmate-tab" : via === "thread" ? "thread" : "other" }
      : {}),
    ...(sent ? { sent } : {}),
  };
}

/** A steer its lane kept for a later turn rather than handing it to the running one. */
function keptForLaterTurn(steer: TaskEvent): boolean {
  const outcome = steer.data?.outcome;
  return (
    outcome === "queued-next-turn" || outcome === "recorded-held" || outcome === "recorded-queued"
  );
}

function senderOf(event: TaskEvent): CrewSender {
  return event.actor === "captain" ? "captain" : event.actor === "firstmate" ? "firstmate" : "app";
}

/**
 * The captain's own words in a steer that carries them (`SteerEventData.words`): empty for a line
 * of pictures or files alone, whose steer text is only the host's lead.
 */
function captainWords(steer: TaskEvent): string | undefined {
  return spanWords(steer);
}

/** A line placed among the others by its time, after every line at or before it. */
function placeByTime(lines: CrewLine[], line: CrewLine): void {
  const at = lines.findIndex((other) => other.at > line.at);
  if (at < 0) lines.push(line);
  else lines.splice(at, 0, line);
}

/**
 * The blocks a call reads as, and whether it did anything else, which the call's own line then
 * shows. A crewmate runs the app's tools as commands, several to a line; a session from before
 * holds them as calls of the tools themselves.
 */
function blocksOf(
  marks: MarksOf,
  name: string,
  args: JsonRecord,
  id: string,
  at: number,
): { blocks: CrewLine[]; others: boolean } {
  const line =
    carriesCommand(name) && typeof args.command === "string"
      ? lineCalls(args.command)
      : { calls: [{ tool: name, args }], others: false };
  const blocks = line.calls.flatMap(({ tool, args: fields }, index) => {
    const block = blockLine(marks, tool, fields, index === 0 ? id : `${id}.${index}`, at);
    return block ? [block] : [];
  });
  return { blocks, others: line.others || blocks.length < line.calls.length };
}

/** A call to one of the app's own tools that reads as a block, or null for an ordinary call. */
function blockLine(
  marks: MarksOf,
  name: string,
  args: JsonRecord,
  id: string,
  at: number,
): CrewLine | null {
  if (name === CREW_BLOCK_TOOLS.plan) {
    const items = Array.isArray(args.plan)
      ? (args.plan as JsonRecord[]).flatMap((item) => {
          const state = planItemStateSchema.safeParse(item?.state);
          if (typeof item?.label !== "string" || !state.success) return [];
          const label = hideObserveText(item.label);
          return [{ label: label.text, state: state.data, ...marksField(marks(label)) }];
        })
      : [];
    const text = hideObserveText(stringOf(args.text));
    return { kind: "plan", id, at, ...marked(marks, { text }), items };
  }
  if (name === CREW_BLOCK_TOOLS.report) {
    const text = bounded(hideObserveText(stringOf(args.text)));
    const given = hideObserveText(firstLine(args.summary));
    const summary = given.text ? given : firstLineHidden(text);
    return { kind: "report", id, at, ...marked(marks, { summary, text }) };
  }
  if (name === CREW_BLOCK_TOOLS.card) {
    return {
      kind: "card",
      id,
      at,
      ...marked(marks, { title: hideObserveText(firstLine(args.title)) }),
      cardId: typeof args.id === "string" && args.id ? args.id : null,
    };
  }
  if (name === CREW_BLOCK_TOOLS.change) {
    const title = hideObserveText(firstLine(args.title));
    return { kind: "change", id, at, ...marked(marks, { title }) };
  }
  return null;
}

function callLine(
  marks: MarksOf,
  name: string,
  args: JsonRecord,
  id: string,
  at: number,
  worktree: string,
): Extract<CrewLine, { kind: "tool" }> {
  const bridged =
    carriesCommand(name) && typeof args.command === "string"
      ? bridgedToolFromShellCommand(args.command)
      : undefined;
  const shownName = bridged?.tool ?? name;
  const target = bridged?.verb
    ? plainText(`${bridged.command} ${bridged.verb}`)
    : clip(hideObserveText(targetOf(name, args, worktree)));
  const described = firstLine(args.description);
  const reading = described
    ? clip(hideObserveText(described))
    : target.text
      ? plainText("")
      : actionRead({ at, name: shownName, arguments: args }, worktree);
  const diff = diffOf(shownName, args, marks);
  return {
    kind: "tool",
    id,
    at,
    name: shownName,
    ...marked(marks, { target, reading }),
    result: null,
    ...(diff ? { diff } : {}),
  };
}

/** A call whose `command` is a shell line: the shell's, or the app's command tool's (`crewCommandTool.ts`). */
function carriesCommand(name: string): boolean {
  return name.toLowerCase() === "bash" || name === APP_COMMAND_TOOL_NAME;
}

/** The one argument a call is about, in one line, a path in the working copy relative to it. */
function targetOf(name: string, args: JsonRecord, worktree: string): string {
  const path = (value: unknown): string => {
    const raw = firstLine(value);
    if (!raw || !worktree) return raw;
    if (raw === worktree) return ".";
    return raw.startsWith(`${worktree}/`) ? raw.slice(worktree.length + 1) : raw;
  };
  const file = path(args.file_path ?? args.path ?? args.notebook_path);
  const pattern = firstLine(args.pattern);
  if (carriesCommand(name)) {
    // The app's own task command reads as what it was asked to do, never
    // what a crewmate typed into a page with it (docs/axi-commands.md).
    const command = firstLine(args.command);
    return runsTaskCommand(command) ? taskCommandShown(command) : command;
  }
  switch (name.toLowerCase()) {
    case "grep":
      return pattern ? `"${pattern}"${file ? ` in ${file}` : ""}` : file;
    case "glob":
    case "find":
      return pattern || file;
    case "webfetch":
    case "browser_navigate":
      return firstLine(args.url);
    case "websearch":
    case "web_search":
      return firstLine(args.query);
    case "browser_act":
      return [firstLine(args.action), firstLine(args.ref)].filter(Boolean).join(" ");
    case "browser_capture":
      return firstLine(args.name);
    case "github_read":
    case "github_write":
      return [firstLine(args.method), firstLine(args.path)].filter(Boolean).join(" ");
    case "tasks":
      return firstLine(args.key ?? args.text ?? args.project);
    case "knowledge":
      return firstLine(args.query ?? args.id);
    case "reply":
    case "close_card":
      return firstLine(args.card_id);
    case "file_followup":
    case "record_knowledge":
      return firstLine(args.title);
    default:
      return file;
  }
}

/** What a call's result answered: its line count, its first line, and its pictures by ref. */
function resultOf(marks: MarksOf, message: JsonRecord, entryRef: string): CrewResult {
  const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
  const text = textOf(content).trimEnd();
  const pictures: CrewPictureRef[] = [];
  content.forEach((part, index) => {
    if (part?.type === "image" && holdsPicture(part)) {
      pictures.push({
        ref: `${entryRef}#${index}`,
        mimeType: typeof part.mimeType === "string" && part.mimeType ? part.mimeType : "image/png",
      });
    }
  });
  const preview = clip(hideObserveText(firstLine(text)));
  return {
    ref: entryRef,
    lines: text ? text.split("\n").length : 0,
    preview: preview.text,
    ...marksField(marks(preview)),
    error: message.isError === true,
    pictures,
  };
}

/**
 * What an edit or a write changed, from the call's own arguments: each
 * replacement as the lines it took out and put in, with up to two lines of
 * what it kept on either side, and a whole new file as its lines. Redacted
 * before it is split, so a secret over several lines goes whole.
 */
export function diffOf(
  name: string,
  args: JsonRecord,
  marks: MarksOf = secretMarks,
): CrewDiff | undefined {
  const pairs: { before: string; after: string }[] = [];
  const tool = name.toLowerCase();
  if (tool === "edit" || tool === "multiedit") {
    const edits = Array.isArray(args.edits) ? (args.edits as JsonRecord[]) : [args];
    for (const edit of edits) {
      const before = edit?.old_string ?? edit?.oldText;
      const after = edit?.new_string ?? edit?.newText;
      if (typeof before === "string" && typeof after === "string") pairs.push({ before, after });
    }
  } else if (tool === "write" && typeof args.content === "string") {
    pairs.push({ before: "", after: args.content });
  } else {
    return undefined;
  }
  if (pairs.length === 0) return undefined;
  const lines: CrewDiffLine[] = [];
  let added = 0;
  let removed = 0;
  pairs.forEach((pair, index) => {
    if (index > 0) lines.push({ kind: "gap", text: "" });
    const hunk = hunkOf(marks, hideObserveText(pair.before), hideObserveText(pair.after));
    for (const line of hunk) {
      if (line.kind === "added") added += 1;
      if (line.kind === "removed") removed += 1;
      lines.push(line);
    }
  });
  return {
    added,
    removed,
    lines: lines.slice(0, CREW_DIFF_LINES_MAX),
    more: Math.max(0, lines.length - CREW_DIFF_LINES_MAX),
  };
}

/** How many unchanged lines a hunk keeps on either side of what changed. */
const CONTEXT_LINES = 2;

function hunkOf(marks: MarksOf, before: HiddenText, after: HiddenText): CrewDiffLine[] {
  const linesOf = (read: HiddenText) =>
    read.text ? linesHidden(sliceHidden(read, 0, read.text.replace(/\n$/, "").length)) : [];
  const old = linesOf(before);
  const next = linesOf(after);
  let head = 0;
  while (head < old.length && head < next.length && old[head]?.text === next[head]?.text) head += 1;
  let tail = 0;
  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail]?.text === next[next.length - 1 - tail]?.text
  ) {
    tail += 1;
  }
  const drawn = (kind: CrewDiffLine["kind"]) => (read: MarkedText) => ({
    kind,
    text: read.text,
    ...marksField(marks(read)),
  });
  // A line whose only change is a hidden value reads as kept, so its mark names a value only when both sides hold it.
  const kept = (from: number, to: number, shift: number) =>
    old.slice(from, to).map((read, index) => {
      const other = next[from + index + shift];
      return drawn("context")({
        text: read.text,
        hidden: read.hidden.map(({ value, ...mark }, piece) =>
          other?.hidden[piece]?.value === value ? { ...mark, value } : mark,
        ),
      });
    });
  const tailAt = old.length - tail;
  return [
    ...kept(Math.max(0, head - CONTEXT_LINES), head, 0),
    ...old.slice(head, tailAt).map(drawn("removed")),
    ...next.slice(head, next.length - tail).map(drawn("added")),
    ...kept(tailAt, tailAt + CONTEXT_LINES, next.length - old.length),
  ];
}

function startOf(entries: readonly JsonRecord[]): number | null {
  for (const entry of entries) {
    const at = entryTimeOf(entry);
    if (at !== null) return at;
  }
  return null;
}

function entryIdOf(entry: JsonRecord, index: number): string {
  return typeof entry.id === "string" && entry.id ? entry.id : `@${index}`;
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

function stringOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstLine(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const end = trimmed.indexOf("\n");
  return (end < 0 ? trimmed : trimmed.slice(0, end)).trim();
}

/** A call's target or reading in one line, ending in an ellipsis past its bound. */
function clip(read: HiddenText): HiddenText {
  return clipHidden(read, CREW_CALL_TEXT_MAX);
}

function bounded(read: HiddenText): HiddenText {
  return clipHidden(read, CREW_TEXT_MAX);
}
