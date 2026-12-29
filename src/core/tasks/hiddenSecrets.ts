import { createHmac, randomBytes } from "node:crypto";
import type {
  ReportSecretMark,
  ReportSecretPlace,
  SecretMark,
  ShownSecret,
} from "@shared/hiddenSecrets";
import { type HiddenKind, type HiddenText, sliceHidden } from "../observe/hiddenText";
import { hideObserveText, marksIn } from "../observe/redact";
import { withoutReaderMarks } from "../orchestrator/readerData";
import type { TaskEvent } from "../storage/taskEventStore";

/** A redacted text with its marks, each with the value under it where that is known. */
export type MarkedText = {
  text: string;
  hidden: readonly { start: number; end: number; kind: HiddenKind; value?: string }[];
};

/** Fresh at each start and never written down, so a mark's name says nothing about its value outside this process. */
const KEY = randomBytes(32);

/** Part of a transcript's revision: its marks' names stand only while this process runs. */
export const SECRET_REFS_MARK = randomBytes(6).toString("hex");

export function secretRef(value: string): string {
  return createHmac("sha256", KEY).update(value).digest("base64url").slice(0, 24);
}

/** What a reader of a crewmate's words does with the marks of each text it builds. */
export type MarksOf = (read: MarkedText) => SecretMark[] | undefined;

/** The marks a window gets: places and names, never a value. */
export const secretMarks: MarksOf = ({ hidden }) =>
  hidden.length === 0
    ? undefined
    : hidden.map(({ start, end, kind, value }) => ({
        start,
        end,
        kind,
        ...(value === undefined ? {} : { ref: secretRef(value) }),
      }));

/** Looks for the value `ref` names in each text a reader builds again, and keeps that one alone. */
export function seekSecret(ref: string): { marks: MarksOf; found: () => string | undefined } {
  let found: string | undefined;
  return {
    marks: ({ hidden }) => {
      for (const { value } of hidden)
        if (found === undefined && value !== undefined && secretRef(value) === ref) found = value;
      return undefined;
    },
    found: () => found,
  };
}

/**
 * The marks of `text`, words the record keeps already redacted, with the values the `source` it was sent in holds at
 * the same place. A value is known only when every place the words stand in holds the same one.
 */
export function marksFrom(text: string, source: HiddenText | undefined): MarkedText {
  const marks = marksIn(text);
  if (marks.length === 0) return { text, hidden: [] };
  const lead = text.length - text.trimStart().length;
  const words = text.trim();
  const starts: number[] = [];
  if (source)
    for (let at = source.text.indexOf(words); at >= 0; at = source.text.indexOf(words, at + 1))
      starts.push(at - lead);
  if (!source || starts.length === 0) return { text, hidden: marks };
  return {
    text,
    hidden: marks.flatMap((mark) => {
      const pieces = starts.map((start) =>
        source.hidden.find((piece) => piece.start === start + mark.start),
      );
      // The words themselves say `[redacted credential]`: nothing was hidden there.
      if (pieces.every((piece) => !piece)) return [];
      return [{ ...mark, ...oneValue(pieces.map((piece) => piece?.value)) }];
    }),
  };
}

function oneValue(values: readonly (string | undefined)[]): { value?: string } {
  const value = values[0];
  return value !== undefined && values.every((each) => each === value) ? { value } : {};
}

type JsonRecord = Record<string, unknown>;

/** The texts one assistant message part gave: each string a call carries, or what the crewmate said. */
type Written = readonly string[];

/** Stands between a saved report's own words and the file its long recovery note went to. */
// i18n-exempt: part of a stored report, which the first mate reads.
export const RECOVERY_DETAILS = "\n\nFull recovery details: ";

type SavedReport = Pick<TaskEvent, "kind" | "text" | "data">;

/** A saved report's words as the task record draws them, where a mark's place is counted. */
const reportWords = ({ text, data }: SavedReport) => ({
  text: withoutReaderMarks(text),
  summary: typeof data?.summary === "string" ? withoutReaderMarks(data.summary) : "",
});

/** Where a task's saved reports hold a mark. The record keeps them redacted, so only a place is known here. */
export function reportSecretMarks(
  events: readonly (SavedReport & { id: number })[],
): ReportSecretMark[] {
  return events.flatMap((event) => {
    if (event.kind !== "report") return [];
    const { text, summary } = reportWords(event);
    return [
      ...marksIn(text).map((mark) => ({ event: event.id, field: "text" as const, ...mark })),
      ...marksIn(summary).map((mark) => ({ event: event.id, field: "summary" as const, ...mark })),
    ];
  });
}

/**
 * The values under the marks of a task's saved reports, found in its crewmate's sessions. A report was saved from
 * words the session holds whole, so a text of the session counts only when, redacted, it is the whole saved report;
 * the marks of one report have values only when every such text agrees. Built for one press and let go after it.
 */
export class ReportSecrets {
  private readonly read = new Map<number, Map<string, string | undefined>>();
  private written: readonly Written[] | undefined;

  constructor(
    private readonly events: readonly TaskEvent[],
    private readonly sessions: () => Iterable<readonly JsonRecord[]>,
  ) {}

  value({ event: id, field, start }: ReportSecretPlace): string | undefined {
    const event = this.events.find((each) => each.id === id && each.kind === "report");
    if (!event) return undefined;
    let values = this.read.get(id);
    if (!values) {
      values = this.valuesOf(event);
      this.read.set(id, values);
    }
    return values.get(`${field}:${start}`);
  }

  /** `value` with its name and every place in the saved reports that holds it. */
  shown(value: string): ShownSecret {
    return {
      ref: secretRef(value),
      value,
      places: reportSecretMarks(this.events)
        .filter((mark) => this.value(mark) === value)
        .map(({ event, field, start }) => ({ event, field, start })),
    };
  }

  private valuesOf(event: TaskEvent): Map<string, string | undefined> {
    const values = new Map<string, string | undefined>();
    const note = (field: string, start: number, value: string) => {
      const key = `${field}:${start}`;
      values.set(key, values.has(key) && values.get(key) !== value ? undefined : value);
    };
    const { text: whole, summary } = reportWords(event);
    const saved = (whole.split(RECOVERY_DETAILS)[0] ?? "").trim();
    const lead = whole.length - whole.trimStart().length;
    if (!saved || (marksIn(saved).length === 0 && marksIn(summary).length === 0)) return values;
    this.written ??= Array.from(this.sessions(), writtenIn).flat();
    for (const texts of this.written) {
      const matches = texts.flatMap((text) => sameWords(text, saved) ?? []);
      for (const read of matches)
        for (const piece of read.hidden) note("text", piece.start + lead, piece.value);
      if (!summary || matches.length === 0) continue;
      const given = texts.flatMap((text) => sameWords(text, summary) ?? []);
      // A report sent with no headline of its own is saved with words of its text as one.
      const headlines =
        given.length > 0
          ? given
          : matches.flatMap((read) => {
              const at = read.text.indexOf(summary);
              return at < 0 ? [] : [sliceHidden(read, at, at + summary.length)];
            });
      for (const read of headlines)
        for (const piece of read.hidden) note("summary", piece.start, piece.value);
    }
    return values;
  }
}

/** `text` redacted, when that is exactly `saved`. */
function sameWords(text: string, saved: string): HiddenText | undefined {
  let at = 0;
  let plain = 0;
  // The words between the marks stand in the text as they were, so most texts are left out without redacting them.
  for (const mark of [...marksIn(saved), { start: saved.length, end: saved.length }]) {
    const words = saved.slice(plain, mark.start);
    const found = text.indexOf(words, at);
    if (found < 0) return undefined;
    at = found + words.length;
    plain = mark.end;
  }
  const read = hideObserveText(text.trim());
  return read.text === saved ? read : undefined;
}

function writtenIn(entries: readonly JsonRecord[]): Written[] {
  return entries.flatMap((entry) => {
    const message =
      entry.type === "message" ? (entry.message as JsonRecord | undefined) : undefined;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return [];
    const parts = message.content as JsonRecord[];
    const said = parts.flatMap((part) =>
      part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    );
    return [
      ...(said.length > 0 ? [[...said, said.join("\n\n"), said.join("")]] : []),
      ...parts.flatMap((part) => (part.type === "toolCall" ? [stringsIn(part.arguments)] : [])),
    ];
  });
}

/** Every string a call carries, with each text a shell command or a JSON text among them quotes. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value, ...quotedIn(value), ...jsonIn(value)];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringsIn);
  return [];
}

function jsonIn(text: string): string[] {
  if (!/^\s*[[{]/.test(text)) return [];
  try {
    return stringsIn(JSON.parse(text));
  } catch {
    return [];
  }
}

/** The texts a shell command quotes, as the shell hands them on: in quotes, and in a here-document. */
function quotedIn(command: string): string[] {
  const quoted = Array.from(
    command.matchAll(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"/g),
    ([, single, double]) =>
      single ??
      (double ?? "").replace(/\\(["\\$`\n])/g, (_, kept: string) => (kept === "\n" ? "" : kept)),
  );
  const documents = Array.from(
    command.matchAll(/<<-?\s*(["']?)([A-Za-z_][\w-]*)\1[^\n]*\n([\s\S]*?)\n[\t ]*\2(?=\s|$)/g),
    ([, , , body]) => body ?? "",
  );
  const texts = [...quoted, ...documents];
  return [...texts, ...texts.flatMap(jsonIn)];
}
