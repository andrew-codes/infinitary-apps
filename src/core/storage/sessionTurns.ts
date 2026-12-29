import { userTextOf } from "@shared/servedFrame";
import type { TaskTimeSpan } from "@shared/taskTime";
import { SessionPlaces } from "./sessionPlaces";
import { CLIENT_INTERRUPT_NOTICE, type FollowerRead, timeOf } from "./sessionReader";

type JsonRecord = Record<string, unknown>;

/**
 * A session's turns, worked out from its entries as they are given, in
 * order and in any pieces (docs/task-record.md, "Where a task's time
 * went"): each runs from a message the crewmate was sent to the last line of
 * the conversation before the next one. The client's interrupt notice is
 * nobody's message, so it starts no turn. A line with no time of its own
 * takes the newest time read before it. No entry is kept.
 */
export class SessionTurnFold {
  private readonly ended: TaskTimeSpan[] = [];
  private open: TaskTimeSpan | null = null;
  private clock = 0;

  add(entries: readonly JsonRecord[]): this {
    for (const entry of entries) this.push(entry);
    return this;
  }

  private push(entry: JsonRecord): void {
    // A message counts once, at its first line.
    if (entry.joined === true) return;
    const at = timeOf(entry) ?? this.clock;
    this.clock = Math.max(this.clock, at);
    if (entry.type === "compaction") {
      this.reach(at);
      return;
    }
    if (entry.type !== "message") return;
    const message = entry.message as JsonRecord | undefined;
    if (!message) return;
    if (message.role === "user") {
      if (!CLIENT_INTERRUPT_NOTICE.test(userTextOf(message.content).trim())) {
        if (this.open) this.ended.push(this.open);
        this.open = { from: at, to: at };
        return;
      }
    }
    this.reach(at);
  }

  private reach(at: number): void {
    if (this.open) this.open.to = Math.max(this.open.to, at);
  }

  /** The turns so far, the last one still open to later entries. */
  turns(): TaskTimeSpan[] {
    return [...this.ended, ...(this.open ? [{ ...this.open }] : [])].filter(
      (span) => span.from > 0,
    );
  }
}

/** The turns of a session whose entries are held whole. */
export function turnSpansOf(entries: readonly JsonRecord[]): TaskTimeSpan[] {
  return new SessionTurnFold().add(entries).turns();
}

/**
 * One step of a session file's turns: more of the file is left to read, or
 * its turns with the file they were read from (null when it could not be
 * read).
 */
export type SessionTurnsRead =
  | { more: true }
  | { more: false; file: FollowerRead["file"]; turns: TaskTimeSpan[] };

/**
 * How many session files keep their place, the least recently read let go
 * first. A place is the turns and the message ids read so far, never an
 * entry; a file whose place was let go reads from its start again.
 */
const PLACES_MAX = 64;

/**
 * Reads session files' turns a bounded step at a time, keeping each file's
 * place, so a file that grew costs only its new lines. The record process
 * reads with one off the main thread (`../recordReads/`), and the core with
 * another where it has no such process (`CrewTurnSpans.ahead`).
 */
export class SessionTurnsReader {
  private readonly places = new SessionPlaces(() => new SessionTurnFold(), PLACES_MAX);

  constructor(private readonly stepBytes: number) {}

  /** The file's next step; ask again while it answers `more`. */
  read(path: string): SessionTurnsRead {
    const { fold, more, file } = this.places.step(path, this.stepBytes);
    return more ? { more } : { more, file, turns: fold.turns() };
  }
}
