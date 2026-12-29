import { statSync } from "node:fs";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { TaskTimeSpan } from "@shared/taskTime";
import type { FollowerRead } from "../storage/sessionReader";
import { type SessionTurnsRead, SessionTurnsReader, turnSpansOf } from "../storage/sessionTurns";
import type { TaskRecord } from "../storage/taskRecords";
import type { FollowedSession } from "./crewTranscript";

/**
 * How many session files' turns are kept at once, the least recently read let
 * go first. Far more than the transcript reader's followers: a file's turns
 * are a few numbers each, while its follower holds every entry, and a file
 * whose turns were let go is parsed whole again at its next read.
 */
const SPANS_KEPT_MAX = 2048;

/**
 * How much of a session file the core reads between two turns of its event
 * loop where no record process reads for it: about 15 ms of parsing.
 */
const OWN_STEP_BYTES = 4 * 1024 * 1024;

/**
 * Every turn a task's crewmate took, across its kept sessions, oldest first.
 * Only each file's turns are kept, with the inode and size they were read
 * at, and a file still at that inode and size is not read again. One that
 * moved is read again by whichever way asked:
 *
 * - `of` reads on this thread, through the transcript reader's followers
 *   (`CrewTranscripts.sessions`), so no second copy of their entries is
 *   held. A follower let go under the followers' cap parses its whole file
 *   again. `readAhead` takes the same lines in a slice at a time first, for
 *   a close, whose own write reads through `of`.
 * - `ahead` reads in the record process a step at a time (`turnsOf`), where
 *   each file keeps its place, so a crewmate's session never parses here.
 */
export class CrewTurnSpans {
  private readonly kept = new Map<string, KeptSpans>();
  private readonly own = new SessionTurnsReader(OWN_STEP_BYTES);
  /** The `ahead` read under way, which the next one follows: one file at a time. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sessions: (task: TaskRecord) => readonly FollowedSession[],
    /** One step of a file's turns off this thread; absent on a host with no record process. */
    private readonly turnsOf?: (path: string) => Promise<SessionTurnsRead>,
  ) {}

  of(task: TaskRecord): TaskTimeSpan[] {
    return oldestFirst(this.sessions(task).map((session) => this.read(session)));
  }

  /**
   * The same turns, read ahead of the row that shows them. A file is
   * answered as it stood when its read ended, and one whose record process
   * failed is read here instead, in steps that let the event loop run.
   */
  async ahead(task: TaskRecord): Promise<TaskTimeSpan[]> {
    const spans: TaskTimeSpan[][] = [];
    for (const { path } of this.sessions(task)) {
      spans.push(this.unmoved(path) ?? (await this.inLine(() => this.readOff(path))));
    }
    return oldestFirst(spans);
  }

  private inLine<T>(run: () => Promise<T>): Promise<T> {
    const answer = this.line.then(run);
    this.line = answer.catch(() => undefined);
    return answer;
  }

  private async readOff(path: string): Promise<TaskTimeSpan[]> {
    // Another read ahead in the line may have read it since.
    const held = this.unmoved(path);
    if (held) return held;
    const turnsOf = this.turnsOf;
    const read =
      (turnsOf && (await whole(() => turnsOf(path)).catch(() => undefined))) ??
      (await whole(async () => {
        await nextTurn();
        return this.own.read(path);
      }));
    this.keep(path, { generation: null, file: read.file, spans: read.turns });
    return read.turns;
  }

  /** The file's kept turns while it stands as they were read, now its most recently read. */
  private unmoved(path: string): TaskTimeSpan[] | undefined {
    const kept = this.kept.get(path);
    if (!kept || !sameFile(kept.file, fileAt(path))) return undefined;
    this.keep(path, kept);
    return kept.spans;
  }

  /**
   * Reads what `of` would read of the task's sessions, a slice at a time, so
   * the next `of` parses only the lines written since; undefined when every
   * file is as it was last read, so a caller need not wait.
   */
  readAhead(task: TaskRecord): Promise<void> | undefined {
    const moved = this.sessions(task).filter((session) => !this.unmoved(session.path));
    if (moved.length === 0) return undefined;
    return (async () => {
      for (const session of moved) this.keepRead(session.path, await session.readAhead());
    })();
  }

  private read(session: FollowedSession): TaskTimeSpan[] {
    return this.unmoved(session.path) ?? this.keepRead(session.path, session.read());
  }

  private keepRead(path: string, { entries, generation, file }: FollowerRead): TaskTimeSpan[] {
    const kept = this.kept.get(path);
    const spans = kept?.generation === generation ? kept.spans : turnSpansOf(entries);
    this.keep(path, { generation, file, spans });
    return spans;
  }

  private keep(path: string, kept: KeptSpans): void {
    this.kept.delete(path);
    this.kept.set(path, kept);
    if (this.kept.size > SPANS_KEPT_MAX) {
      const oldest = this.kept.keys().next().value;
      if (oldest !== undefined) this.kept.delete(oldest);
    }
  }
}

type FileAt = FollowerRead["file"];

/** `generation` is the follower's the turns were worked out from; null when no follower read them. */
type KeptSpans = { generation: number | null; file: FileAt; spans: TaskTimeSpan[] };

/** A file's turns once its last step answers them. */
async function whole(
  step: () => Promise<SessionTurnsRead>,
): Promise<Extract<SessionTurnsRead, { more: false }>> {
  for (;;) {
    const read = await step();
    if (!read.more) return read;
  }
}

function oldestFirst(files: readonly TaskTimeSpan[][]): TaskTimeSpan[] {
  return files.flat().sort((a, b) => a.from - b.from);
}

function fileAt(path: string): FileAt {
  try {
    const { ino, size } = statSync(path);
    return { ino, size };
  } catch {
    return null;
  }
}

/** A file that could not be read is never the same, so its next read asks its follower again. */
function sameFile(a: FileAt, b: FileAt): boolean {
  return a !== null && b !== null && a.ino === b.ino && a.size === b.size;
}
