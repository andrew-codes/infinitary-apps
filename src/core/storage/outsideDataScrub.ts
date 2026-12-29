import { fencedSpans, fenceReminder, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { EARLIER_DELETED_NOTES } from "@shared/savedOutsideData";
import { X_DATA_FENCE } from "@shared/x";

/**
 * Replacing the words from outside a saved record holds, once they are due
 * to go (INF-952; docs/task-retention.md, "Words from outside"). Each span
 * the integrations fenced (`@shared/outsideData`) carries its label and when
 * it was read, so a pass finds it wherever it was saved - a model's tool
 * result, the Claude client's copy of it, a rule's prompt - and puts a short
 * note in its place. Only the span goes: the line, the conversation and
 * every other word stay as they were.
 *
 * Words read before the fence existed carry no mark. A conversation still
 * shows the call that fetched them - the first mate's `use_integration`,
 * or a crewmate's `infinitary-integrations-axi call` - so the result of
 * such a call goes whole (`LegacyCalls`), dated by its own line. One an
 * earlier pass cleaned stays as it is (`JsonLineScrub.cleaned`).
 */

/**
 * Whether a label's words read at `at` are due to go; `words` are a fenced
 * span's own, or all that stands before a closing mark whose opening was cut
 * off. An answer with no marks (`LegacyCalls`) comes without them.
 */
export type DueSpan = (label: string, at: number, words?: string) => boolean;

export type ScrubRule = {
  due: DueSpan;
  /** What stands where a label's words were. */
  note: (label: string) => string;
  /**
   * Every label `due` can answer yes for, when the rule knows them. A saved
   * line holding none of their marks has nothing due, so a pass reads only
   * the lines that hold one rather than every line with a `[[` in it.
   */
  labels?: readonly string[];
  /**
   * Nothing writes these records any more, so nothing finishes a last line
   * with no newline and it is read too. Otherwise a writer may still be on
   * it, and it is left as it is.
   */
  noWriter?: boolean;
};

/**
 * What a saved line or text holding a due span must contain, written as it
 * is saved: a mark's characters are none JSON escapes. Any `[[` may open
 * one when the rule names no labels.
 */
export function fenceMarks(rule: ScrubRule): string[] {
  return rule.labels?.flatMap((label) => [`[[${label} fence=`, `[[/${label} fence=`]) ?? ["[["];
}

/**
 * The labels whose words leave once their days pass, by which the app's
 * database finds rows holding any: an integration that keeps words
 * (`keptOutsideKinds`) keeps them under one of these.
 */
export const KEPT_LABELS = [GOOGLE_DATA_FENCE, X_DATA_FENCE] as const;

/**
 * Whether a column's text may hold a mark, an opening or a closing one, of
 * a label whose words leave: the record also marks thousands of texts whose
 * words stay. A partial index repeats it as its filter, and SQLite uses such
 * an index only for a query holding that same term.
 */
export function outsideMarkIn(column: string): string {
  // i18n-exempt: SQL, never shown to a person
  return `(${KEPT_LABELS.map((label) => `instr(${column}, '${label} fence=') > 0`).join(" OR ")})`;
}

/**
 * The calls that fetched a label's words before they were fenced: any
 * integration name or id the label's integrations answered to, lowercased.
 */
export type LegacyCalls = { label: string; names: readonly string[] };

/** A closing mark, for an answer cut before its opening one (`tail`, a shell's truncation). */
const CLOSING = /\[\[\/([a-z][a-z0-9-]*) fence=([0-9a-f]{16})\]\]/g;

/**
 * Where a tool result names the call it answers - Pi's `toolCallId`, the
 * Claude client's `tool_use_id` - with the id as its JSON string.
 */
const ANSWERED_CALL = /"(?:toolCallId|tool_use_id)"\s*:\s*("(?:[^"\\]|\\.)*")/g;

/** The integrations command a crewmate calls an action through (`src/core/axi/integrationCommands.ts`). */
const COMMAND_CALL = /infinitary-integrations-axi\s+call\s+(?:'([^']*)'|"([^"]*)"|([^\s'"]+))/g;

/** What one rewrite did: the text after it, and how many spans and results it replaced. */
export type Scrubbed<T> = { value: T; replaced: number };

/** A saved row's value with what is due in it replaced, words whose opening mark was cut off dated `at`. */
export type RowScrub = <T>(value: T, at: number) => Scrubbed<T>;

/** How a store's rows are written again by `rule` (`scrubValue`). */
export function rowScrub(rule: ScrubRule): RowScrub {
  return <T>(value: T, at: number) => scrubValue(value, rule, at) as Scrubbed<T>;
}

/**
 * The text with every due span replaced by its label's note. A closing mark
 * whose opening the text does not hold - the answer was cut before it -
 * takes everything before it, read no later than `cutAt`.
 */
export function scrubText(text: string, rule: ScrubRule, cutAt: number): Scrubbed<string> {
  if (!text.includes("[[")) return { value: text, replaced: 0 };
  const spans = fencedSpans(text);
  let out = "";
  let from = 0;
  let replaced = 0;
  const firstOpening = spans[0]?.start ?? text.length;
  let cut: { label: string; value: string; end: number } | undefined;
  for (const found of text.slice(0, firstOpening).matchAll(CLOSING)) {
    const [mark, label = "", value = ""] = found;
    cut = { label, value, end: found.index + mark.length };
  }
  if (cut && rule.due(cut.label, cutAt, text.slice(0, cut.end))) {
    out = rule.note(cut.label);
    from = afterReminder(text, cut.end, cut.label, cut.value);
    replaced += 1;
  }
  for (const span of spans) {
    if (span.start < from || !rule.due(span.label, span.at, span.words)) continue;
    const start = beforeReminder(text, from, span.start, span.label, span.value);
    out += text.slice(from, start) + rule.note(span.label);
    from = span.closed ? afterReminder(text, span.end, span.label, span.value) : span.end;
    replaced += 1;
  }
  if (replaced === 0) return { value: text, replaced: 0 };
  return { value: out + text.slice(from), replaced };
}

/**
 * The text with every fenced span replaced, whatever its kind or age, for a
 * copy of a crewmate's steer that keeps none: its timeline line, and the
 * first mate's notice of news a parked task got (docs/automation.md, "A rule
 * that ends a hold"). The words stay only in the crewmate's conversation,
 * which the pass cleans.
 */
export function withoutOutsideWords(text: string, at: number): string {
  return scrubText(
    text,
    {
      due: () => true,
      note: (label) => `[${label} words from outside, kept only in the crewmate's conversation]`,
    },
    at,
  ).value;
}

/** Before the line that names a whole answer's fence, when it leads the opening mark. */
function beforeReminder(
  text: string,
  from: number,
  start: number,
  label: string,
  value: string,
): number {
  const reminder = `${fenceReminder(label, value)}\n`;
  const at = start - reminder.length;
  return at >= from && text.startsWith(reminder, at) ? at : start;
}

/** Past the line that names a whole answer's fence, when it follows the closing mark. */
function afterReminder(text: string, end: number, label: string, value: string): number {
  const reminder = `\n${fenceReminder(label, value)}`;
  return text.startsWith(reminder, end) ? end + reminder.length : end;
}

export function scrubValue(value: unknown, rule: ScrubRule, cutAt: number): Scrubbed<unknown> {
  if (typeof value === "string") return scrubText(value, rule, cutAt);
  if (Array.isArray(value)) {
    let replaced = 0;
    const next = value.map((item) => {
      const done = scrubValue(item, rule, cutAt);
      replaced += done.replaced;
      return done.value;
    });
    return replaced ? { value: next, replaced } : { value, replaced: 0 };
  }
  if (value && typeof value === "object") {
    let replaced = 0;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const done = scrubValue(item, rule, cutAt);
      replaced += done.replaced;
      next[key] = done.value;
    }
    return replaced ? { value: next, replaced } : { value, replaced: 0 };
  }
  return { value, replaced: 0 };
}

type Entry = Record<string, unknown>;

function record(value: unknown): Entry | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Entry) : undefined;
}

/**
 * A cut line's own `timestamp`, when the cut left it. The same words inside a
 * saved text have their quotes escaped, so they never match.
 */
const SAVED_AT = /"timestamp"\s*:\s*"([^"]*)"/;

/** Each JSON string in a line, as it is saved; a cut line's last one has no closing quote. */
const SAVED_STRING = /"([^"\\]*(?:\\.[^"\\]*)*)"?/g;

/** A saved JSON string's own text, up to a character code it was cut in; empty when it is not one. */
function savedText(string: string): string {
  try {
    return JSON.parse(`"${string.replace(/\\u[0-9a-f]{0,3}$/i, "")}"`) as string;
  } catch {
    return "";
  }
}

/** When a saved line was written: Pi's and the Claude client's ISO `timestamp`. */
function lineTime(entry: Entry, fallback: number): number {
  const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
  return Number.isFinite(at) ? at : fallback;
}

/** The tool calls a line's assistant message made: Pi's `toolCall` and the Claude client's `tool_use`. */
function toolCalls(entry: Entry): { id: string; name: string; input: Entry | undefined }[] {
  const message = record(entry.message);
  if (message?.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content.flatMap((block) => {
    const call = record(block);
    if (!call || (call.type !== "toolCall" && call.type !== "tool_use")) return [];
    if (typeof call.id !== "string" || typeof call.name !== "string") return [];
    return [{ id: call.id, name: call.name, input: record(call.arguments ?? call.input) }];
  });
}

/** How many times a tool call asks an integration of these names; one shell command may ask several times. */
function timesAsked(
  call: { name: string; input: Entry | undefined },
  names: ReadonlySet<string>,
): number {
  if (call.name === "use_integration" || call.name.endsWith("__use_integration")) {
    return typeof call.input?.name === "string" && names.has(call.input.name.toLowerCase()) ? 1 : 0;
  }
  const command = call.input?.command;
  if (typeof command !== "string") return 0;
  let times = 0;
  for (const found of command.matchAll(COMMAND_CALL)) {
    const name = found[1] ?? found[2] ?? found[3] ?? "";
    if (names.has(name.toLowerCase())) times += 1;
  }
  return times;
}

/**
 * How many times the calls a saved line answers asked for one label's
 * words, read without parsing it: a result goes only when its call fetched
 * them, and most results in a conversation answer other calls.
 */
function timesAnswered(line: string, ids: ReadonlyMap<string, number>): number {
  let times = 0;
  for (const found of line.matchAll(ANSWERED_CALL)) {
    try {
      times += ids.get(JSON.parse(found[1] ?? "") as string) ?? 0;
    } catch {
      // An id cut or written in no way JSON reads names no call.
    }
  }
  return times;
}

/** Whether an answer's text holds nothing to replace, given how many times its call asked. */
type Cleaned = (text: string, asked: number) => boolean;

/** The words of a saved answer: a text, or text blocks; undefined when it holds anything else. */
function wordsOf(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  const texts = content.map((block) => record(block)?.text);
  return texts.every((text) => typeof text === "string") ? texts.join("\n") : undefined;
}

function replacedResult(
  entry: Entry,
  ids: ReadonlyMap<string, number>,
  note: string,
  cleaned: Cleaned,
): Entry | undefined {
  const message = record(entry.message);
  if (!message) return undefined;
  const clean = (words: string | undefined, asked: number) =>
    words !== undefined && cleaned(words, asked);
  // Pi: one message per result.
  if (message.role === "toolResult" && typeof message.toolCallId === "string") {
    const asked = ids.get(message.toolCallId);
    if (asked === undefined || clean(wordsOf(message.content), asked)) return undefined;
    return { ...entry, message: { ...message, content: [{ type: "text", text: note }] } };
  }
  // The Claude client: result blocks in a user line, and its own copy beside them.
  if (message.role !== "user" || !Array.isArray(message.content)) return undefined;
  let hit = false;
  let answered = 0;
  const content = message.content.map((block) => {
    const result = record(block);
    if (result?.type !== "tool_result" || typeof result.tool_use_id !== "string") return block;
    const asked = ids.get(result.tool_use_id);
    if (asked === undefined) return block;
    answered += asked;
    if (clean(wordsOf(result.content), asked)) return block;
    hit = true;
    return { ...result, content: note };
  });
  if (answered === 0) return undefined;
  const next: Entry = { ...entry, message: { ...message, content } };
  if ("toolUseResult" in entry && !clean(copyWords(entry.toolUseResult), answered)) {
    hit = true;
    next.toolUseResult = replacedCopy(entry.toolUseResult, note);
  }
  return hit ? next : undefined;
}

/** The fields of the Claude client's copy that hold an answer's words. */
const COPY_FIELDS = ["stdout", "stderr", "content", "text", "output"];

/** The words `replacedCopy` would replace in the Claude client's own copy of a result. */
function copyWords(copy: unknown): string | undefined {
  const fields = record(copy);
  if (!fields) return typeof copy === "string" || Array.isArray(copy) ? wordsOf(copy) : "";
  return COPY_FIELDS.map((key) => fields[key])
    .filter((words) => typeof words === "string")
    .join("\n");
}

/** The Claude client's own copy of a result: its output words replaced, its flags kept. */
function replacedCopy(copy: unknown, note: string): unknown {
  if (typeof copy === "string") return note;
  if (Array.isArray(copy)) return [{ type: "text", text: note }];
  const fields = record(copy);
  if (!fields) return copy;
  const next: Entry = { ...fields };
  for (const key of COPY_FIELDS)
    if (typeof next[key] === "string" && next[key] !== "") next[key] = key === "stdout" ? note : "";
  return next;
}

/** What ends each whole line of a saved JSONL record. */
export const NEWLINE = 0x0a;

/** What every call that fetched words before the fence names. */
const CALL_HINTS = ["use_integration", "infinitary-integrations-axi"];

/**
 * Bytes of a saved record and the text that takes their place: a changed
 * line without its newline, or a text file whole.
 */
export type SavedEdit = {
  from: number;
  to: number;
  text: string;
  /** How many spans and results it replaced. */
  replaced: number;
};

/**
 * Reading a saved JSONL record's whole lines in order, some at a time: a
 * call that fetched a label's words before the fence is remembered until
 * its result comes, however many lines are read between them.
 */
export class JsonLineScrub {
  private readonly legacy: {
    label: string;
    names: ReadonlySet<string>;
    /** What stands where this label's words were, an earlier version's note included. */
    notes: ReadonlySet<string>;
    /** Each call that asked for this label's words, and how many times it did. */
    ids: Map<string, number>;
  }[];
  private readonly marks: string[];
  private collected = false;

  constructor(
    private readonly rule: ScrubRule,
    private readonly at: number,
    legacy: readonly LegacyCalls[] = [],
  ) {
    this.legacy = legacy.map((calls) => ({
      label: calls.label,
      names: new Set(calls.names.map((name) => name.toLowerCase())),
      notes: new Set([rule.note(calls.label), ...(EARLIER_DELETED_NOTES[calls.label] ?? [])]),
      ids: new Map<string, number>(),
    }));
    this.marks = fenceMarks(rule);
  }

  /**
   * The next whole lines, which start at `start` in the record: an edit for
   * each with something due in it. Only a changed line's bytes are written
   * again: the app's copy of a Claude transcript is rewritten apart from the
   * client's and stays a byte prefix of it only while each line's bytes
   * depend on that line alone. Lines holding no mark, no call and no awaited
   * result are never decoded. The record's last line may come without its
   * newline (`ScrubRule.noWriter`).
   */
  edits(lines: Buffer, start: number): SavedEdit[] {
    const watchesCalls = this.legacy.length > 0 && CALL_HINTS.some((hint) => lines.includes(hint));
    if (!this.collected && !watchesCalls && !this.marks.some((mark) => lines.includes(mark)))
      return [];
    const edits: SavedEdit[] = [];
    for (let from = 0; from < lines.length; ) {
      const newline = lines.indexOf(NEWLINE, from);
      const to = newline === -1 ? lines.length : newline;
      const { value, replaced } = this.line(lines.toString("utf8", from, to), watchesCalls);
      if (replaced > 0) edits.push({ from: start + from, to: start + to, text: value, replaced });
      from = to + 1;
    }
    return edits;
  }

  /** One whole line, without its newline, with what is due in it replaced. */
  private line(line: string, watchesCalls: boolean): Scrubbed<string> {
    const unchanged = { value: line, replaced: 0 };
    const rule = this.rule;
    const legacy = this.legacy;
    const marked = this.marks.some((mark) => line.includes(mark));
    // A call that fetched a label's words names `use_integration` or the
    // integrations command; a result is read only once such a call was collected.
    const calling = watchesCalls && CALL_HINTS.some((hint) => line.includes(hint));
    const callish =
      calling ||
      (this.collected &&
        (line.includes("toolResult") || line.includes("tool_result")) &&
        legacy.some((calls) => timesAnswered(line, calls.ids) > 0));
    if (!marked && !callish) return unchanged;
    let entry: Entry | undefined;
    try {
      entry = record(JSON.parse(line));
    } catch {
      return this.cutLine(line);
    }
    if (!entry) return unchanged;
    const at = lineTime(entry, this.at);
    let next = entry;
    let count = 0;
    if (marked) {
      const done = scrubValue(entry, rule, at);
      next = done.value as Entry;
      count = done.replaced;
    }
    if (callish) {
      for (const calls of legacy) {
        for (const call of toolCalls(entry)) {
          const asked = timesAsked(call, calls.names);
          if (asked === 0) continue;
          calls.ids.set(call.id, asked);
          this.collected = true;
        }
        if (calls.ids.size === 0 || !rule.due(calls.label, at)) continue;
        const result = replacedResult(
          next,
          calls.ids,
          rule.note(calls.label),
          (text, asked) =>
            // A span left here is not due yet, and goes by its own mark.
            text.includes(`[[${calls.label} fence=`) ||
            text.includes(`[[/${calls.label} fence=`) ||
            this.cleaned(calls.notes, text.split("\n"), asked),
        );
        if (result) {
          next = result;
          count += 1;
        }
      }
    }
    return count === 0 ? unchanged : { value: JSON.stringify(next), replaced: count };
  }

  /**
   * Whether an answer with these lines holds none of a label's words: it is
   * empty or a note and nothing else, or a note stands alone on a line for
   * each time its call asked, so every answer in it was fenced and what is
   * left is the command's own. A note anywhere else proves nothing, since a
   * message can quote one, and nor does one note for two asks, since a
   * command can strip the marks from an answer it filters.
   */
  private cleaned(notes: ReadonlySet<string>, lines: readonly string[], asked: number): boolean {
    const held = lines.map((line) => line.trim()).filter((line) => line !== "");
    const [only] = held;
    if (only === undefined) return true;
    if (held.length === 1 && this.legacy.some((calls) => calls.notes.has(only))) return true;
    return held.filter((line) => notes.has(line)).length >= asked;
  }

  /**
   * A line cut inside its JSON, by its text. Pi ends one with a newline when
   * it opens the conversation again and writes on after it, so it can stand
   * anywhere in a record. Words from before the fence have no mark to find
   * them by, so a cut result that holds some goes whole.
   */
  private cutLine(line: string): Scrubbed<string> {
    const at = lineTime({ timestamp: SAVED_AT.exec(line)?.[1] }, this.at);
    const marked = scrubText(line, this.rule, at);
    // The answer, and the Claude client's own copy of it.
    const texts = [...marked.value.matchAll(SAVED_STRING)].map(([, text = ""]) =>
      savedText(text).split("\n"),
    );
    for (const calls of this.legacy) {
      const asked = timesAnswered(line, calls.ids);
      if (asked === 0 || !this.rule.due(calls.label, at)) continue;
      const noted = texts.filter((lines) => lines.some((words) => calls.notes.has(words.trim())));
      if (noted.length === 0 || !noted.every((lines) => this.cleaned(calls.notes, lines, asked)))
        return { value: this.rule.note(calls.label), replaced: marked.replaced + 1 };
    }
    return marked;
  }
}
