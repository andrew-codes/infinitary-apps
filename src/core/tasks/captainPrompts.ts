import { userTextOf } from "@shared/servedFrame";
import { SessionPlaces } from "../storage/sessionPlaces";
import { CLIENT_INTERRUPT_NOTICE, CLIENT_NOTICE } from "../storage/sessionReader";

type JsonRecord = Record<string, unknown>;

/** What the captain's lines of a transcript are read from in one session (`CaptainPromptsFold`). */
export type SessionPrompts = {
  /**
   * Entries `transcriptLines` gives the same captain's lines from, in the
   * same order, as from the whole session.
   */
  entries: JsonRecord[];
  /** The first time the session gives, which orders it among the task's others. */
  start: number | null;
  /** The most lines the transcript shows for the entries that are no prompt. */
  otherLines: number;
};

/**
 * The entries between two prompts, as the newest time one the transcript
 * shows was written at; null while it shows none. A line placed by its time
 * goes before the first line later than it, so this time alone says whether
 * it goes before the next prompt.
 */
type Stretch = { shown: number | null };

/**
 * A session's prompts, whole, and between them only times and a count,
 * worked out from its entries as they are given, in any pieces.
 */
export class CaptainPromptsFold {
  private readonly kept: ({ entry: JsonRecord } | Stretch)[] = [];
  private stretch: Stretch = { shown: null };
  /** The messages no line is shown for yet, by id: a later block of one may show it where it stands. */
  private readonly unshown = new Map<string, Stretch>();
  private start: number | null = null;
  private otherLines = 0;
  private untimed = false;

  constructor() {
    this.kept.push(this.stretch);
  }

  add(entries: readonly JsonRecord[]): this {
    for (const entry of entries) this.push(entry);
    return this;
  }

  /**
   * The prompts so far; null when an entry the transcript shows has no time
   * of its own, since it takes one from the lines and sessions before it,
   * which are not kept.
   */
  prompts(): SessionPrompts | null {
    if (this.untimed) return null;
    return {
      entries: this.kept.flatMap((item) => ("entry" in item ? [item.entry] : stretchEntries(item))),
      start: this.start,
      otherLines: this.otherLines,
    };
  }

  private push(entry: JsonRecord): void {
    const at = entryTimeOf(entry);
    this.start ??= at;
    if (entry.type === "session") {
      this.kept.push({ entry: { type: "session", id: entry.id } });
      return;
    }
    const id = typeof entry.id === "string" ? entry.id : "";
    const text = promptOf(entry);
    if (text !== null) {
      this.untimed ||= at === null;
      this.stretch = { shown: null };
      this.kept.push(
        {
          entry: {
            type: "message",
            id: entry.id,
            served: entry.served,
            timestamp: at,
            message: { role: "user", content: text },
          },
        },
        this.stretch,
      );
      return;
    }
    const lines = otherLinesOf(entry);
    const stretch = entry.joined === true ? this.unshown.get(id) : this.stretch;
    this.otherLines += lines;
    if (lines === 0) {
      if (entry.joined !== true && isAssistant(entry)) this.unshown.set(id, this.stretch);
      return;
    }
    this.untimed ||= at === null;
    if (stretch && at !== null) stretch.shown = Math.max(stretch.shown ?? at, at);
    this.unshown.delete(id);
  }
}

function stretchEntries({ shown }: Stretch): JsonRecord[] {
  if (shown === null) return [];
  const content = [{ type: "text", text: "-" }];
  return [{ type: "message", timestamp: shown, message: { role: "assistant", content } }];
}

function isAssistant(entry: JsonRecord): boolean {
  return (
    entry.type === "message" && (entry.message as JsonRecord | undefined)?.role === "assistant"
  );
}

/** The words of a prompt the transcript shows; null for the client's own notices and every other entry. */
function promptOf(entry: JsonRecord): string | null {
  const message = entry.message as JsonRecord | undefined;
  if (entry.type !== "message" || message?.role !== "user") return null;
  if (message.commandMode === CLIENT_NOTICE) return null;
  const text = userTextOf(message.content).trim();
  return !text || CLIENT_INTERRUPT_NOTICE.test(text) ? null : text;
}

/** The most lines the transcript shows for an entry that is no prompt; 0 only when it shows none. */
function otherLinesOf(entry: JsonRecord): number {
  if (entry.type === "compaction") return 1;
  if (!isAssistant(entry)) return 0;
  const message = entry.message as JsonRecord;
  const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
  const shown = content.filter(
    (part) =>
      (part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") ||
      (part.type === "toolCall" && typeof part.name === "string"),
  );
  return shown.length + (message.stopReason === "error" ? 1 : 0);
}

/** When a session entry was written: its own time, else its message's. */
export function entryTimeOf(entry: JsonRecord): number | null {
  const value = entry.timestamp ?? (entry.message as JsonRecord | undefined)?.timestamp;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** How many session files' prompts are kept, the least recently read let go first. */
const PROMPTS_KEPT_MAX = 512;

/** How much of a session file is held in memory at once while it is read. */
const STEP_BYTES = 4 * 1024 * 1024;

/**
 * Session files read for their prompts alone. A place holds words and a few
 * times, never a session's other entries, so far more are kept than the
 * transcript reader's followers, and a session that grew costs its new lines
 * however many others were read since.
 */
export class CaptainPrompts {
  private readonly places = new SessionPlaces(() => new CaptainPromptsFold(), PROMPTS_KEPT_MAX);

  /** The file's prompts; null when it cannot be read or its prompts alone do not say enough. */
  read(path: string): SessionPrompts | null {
    for (;;) {
      const { fold, more, file } = this.places.step(path, STEP_BYTES);
      if (!more) return file && fold.prompts();
    }
  }
}
