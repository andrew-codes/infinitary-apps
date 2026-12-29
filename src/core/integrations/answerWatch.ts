import { createHash } from "node:crypto";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationEventFilter,
  type IntegrationEventItem,
  type IntegrationEventSpec,
  type IntegrationLook,
  PlaceError,
} from "./binding";

/**
 * A watch (docs/integrations.md, "A watch"): one more event, `answer_changed`,
 * on each integration with a read. The host makes the read a rule's filters
 * name on its own tick, never in a model turn, keeps a hash of each line of
 * the answer as the rule's cursor, and tells one run listing the lines a
 * later answer added and how many went. A binding declares the event with
 * `answerChangedEvent` and answers its looks with `lookAtAnswer`; the
 * integrations service checks the read's rule before each look, and the
 * Scheduler keeps the host's waits and the wait after a run.
 */

export const ANSWER_CHANGED = "answer_changed";

/** The most lines of an answer a cursor keeps a hash of; a line past it is never compared. */
export const WATCH_LINES_MAX = 500;

/**
 * The label a watch's lines are fenced under when their kind fences
 * nothing of its own (`@shared/outsideData`): a forge's answers, the
 * stand-in's. Never kept for days, so it notes no reader.
 */
export const WATCH_FENCE = "answer-data";

/**
 * Whether a look may make its read: `allowed` without asking, `asks` only
 * on the captain's Turn on, `off` never, with words saying why.
 */
export type WatchConsent = "allowed" | "asks" | { off: string };

/** The item counting the lines that went: the app's own words, never fenced. */
export function isGoneItem(id: string): boolean {
  return id.endsWith(".gone");
}

/** How many lines Settings' Preview of a watch shows. */
export const WATCH_PREVIEW_LINES = 10;

/** The most characters of one added line a run carries. */
const LINE_MAX = 500;

/**
 * How long a watch waits after a run before it looks again, under the
 * default `wait-15` (the captain's pick on the plan, INF-11295): a watch
 * whose answer keeps changing wakes the first mate at most once in this time.
 */
export const WATCH_REST_MS = 15 * 60 * 1000;

/** What a watch tells: any change, or only an answer that added lines. */
export const WATCH_TELLS = ["any", "new"] as const;
export type WatchTell = (typeof WATCH_TELLS)[number];

/** What a watch does after a run: wait 15 minutes before its next look, or look on. */
export const WATCH_BURSTS = ["wait-15", "every"] as const;
export type WatchBurst = (typeof WATCH_BURSTS)[number];

/** The filter fields every watch takes beside the ones naming its read. */
export const WATCH_TELL_FILTER: IntegrationEventFilter = {
  name: "tell",
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  label: "Tell",
  defaultValue: "any",
};
export const WATCH_BURST_FILTER: IntegrationEventFilter = {
  name: "burst",
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  label: "After a run",
  defaultValue: "wait-15",
};

/** One read a watch makes: an action of the connection with its input. */
export type WatchedRead = { action: string; input: unknown };

/**
 * What a host said about its limits beside an answer, each in epoch
 * milliseconds where it is a time (`HostReading` on `IntegrationLook`).
 * `remaining` and `limit` are the sign-in's calls left in its window and
 * the window's size; `resetAt` when the window starts again; `waitUntil` a
 * time it asked the app to wait for before reading again (GitHub's
 * `x-poll-interval`); `low` that the host itself says under a fifth of the
 * calls are left, where it names no count (Bitbucket Cloud's NearLimit).
 */
export type HostReading = {
  remaining?: number;
  limit?: number;
  low?: true;
  resetAt?: number;
  waitUntil?: number;
};

/**
 * The `answer_changed` event for one connection. `filters` name its read,
 * and `read` turns a rule's filter into that read, or words saying why it
 * cannot be read, which the Scheduler refuses at save (`checkFilter`).
 */
export function answerChangedEvent(options: {
  every: number;
  shared?: true;
  /** What the read's filters name, for the first mate. */
  reads: string;
  filters: readonly IntegrationEventFilter[];
  read: (filter: Record<string, string> | undefined) => WatchedRead | string;
}): IntegrationEventSpec {
  return {
    name: ANSWER_CHANGED,
    // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
    label: "Its answer changes",
    // i18n-exempt: served to the first mate in English
    description: `The app makes one read on its own tick and tells when its answer changes, listing the lines the answer added and how many went. ${options.reads} tell is any (the default) or new, which tells only an answer that added lines; burst is wait-15 (the default), which waits 15 minutes after a run before looking again, or every. The first look only finds its place. A read that would ask the captain saves as a draft for the captain to turn on; a read that is off is refused.`,
    every: options.every,
    ...(options.shared ? { shared: true as const } : {}),
    filters: [...options.filters, WATCH_TELL_FILTER, WATCH_BURST_FILTER],
    checkFilter: (filter) => {
      const tell = filter?.tell?.trim();
      if (tell && !WATCH_TELLS.includes(tell as WatchTell))
        // i18n-exempt: served to the first mate in English; Settings offers the two choices
        return `tell is any or new, not "${tell}".`;
      const burst = filter?.burst?.trim();
      if (burst && !WATCH_BURSTS.includes(burst as WatchBurst))
        // i18n-exempt: served to the first mate in English; Settings offers the two choices
        return `burst is wait-15 or every, not "${burst}".`;
      const read = options.read(filter);
      return typeof read === "string" ? read : undefined;
    },
    watches: (filter) => {
      const read = options.read(filter);
      return typeof read === "string" ? undefined : read;
    },
  };
}

/** The rule's wait after a run: `wait-15` unless it says `every`. */
export function watchBurst(filter: Record<string, string> | undefined): WatchBurst {
  return filter?.burst?.trim() === "every" ? "every" : "wait-15";
}

function watchTell(filter: Record<string, string> | undefined): WatchTell {
  return filter?.tell?.trim() === "new" ? "new" : "any";
}

/** A JSON object's input in a filter, or words saying why it is not one. */
export function inputFromFilter(text: string | undefined): Record<string, unknown> | string {
  const trimmed = text?.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // i18n-exempt: served to the first mate in English
    return "input is a JSON object, such as {}.";
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    // i18n-exempt: served to the first mate in English
    return "input is a JSON object, such as {}.";
  return parsed as Record<string, unknown>;
}

/** JSON with every object's keys in order, so the same answer is the same text however a host orders them. */
function steady(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(steady).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${steady((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/**
 * An answer as the lines a watch compares, by one rule for every
 * integration: each item of a list is one line, and every other value is
 * one `path: value` line, at any depth, so a run names the item that came
 * or went and the field that changed. A list's items under a field carry
 * its path with `[]`; a top-level list's items stand alone. An empty list
 * or object under a field is its own line, so its coming or going counts.
 * Text that is not JSON is its own nonempty lines.
 */
export function answerLines(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== "");
  }
  const lines: string[] = [];
  valueLines(parsed, "", lines);
  return lines;
}

function valueLines(value: unknown, path: string, lines: string[]): void {
  if (Array.isArray(value)) {
    if (value.length === 0 && path) lines.push(`${path}: []`);
    for (const item of value) lines.push(path ? `${path}[]: ${steady(item)}` : steady(item));
    return;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    if (keys.length === 0 && path) lines.push(`${path}: {}`);
    for (const key of keys) valueLines(record[key], path ? `${path}.${key}` : key, lines);
    return;
  }
  lines.push(path ? `${path}: ${steady(value)}` : steady(value));
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** `n` counts the changes the rule told; `a` is the last answer's hash; `h` its lines' hashes. */
type WatchCursor = { v: 1; n: number; a: string; h: string[] };

function cursorText(cursor: WatchCursor): string {
  return JSON.stringify(cursor);
}

/** The place of an answer with no lines: a look from it hands back every line as added (Settings' Preview). */
export const NO_ANSWER_CURSOR = cursorText({ v: 1, n: 0, a: hashOf(""), h: [] });

function readCursor(text: string): WatchCursor | undefined {
  try {
    const cursor = JSON.parse(text) as Partial<WatchCursor>;
    if (
      cursor.v === 1 &&
      Number.isInteger(cursor.n) &&
      typeof cursor.a === "string" &&
      Array.isArray(cursor.h) &&
      cursor.h.every((hash) => typeof hash === "string")
    )
      return cursor as WatchCursor;
  } catch {}
  return undefined;
}

/**
 * One look at an answer from the cursor. With no cursor it only finds its
 * place. An answer whose lines are the lines the cursor holds, in any
 * order, tells nothing and keeps the cursor as it was. Otherwise each
 * added line is one item and the lines that went are counted in one more;
 * under `tell: new` an answer that only lost lines moves the cursor and
 * tells nothing. Each item's id names the change's number and the whole
 * answer's hash, so no two changes share an id and the Scheduler's carried
 * ids never hold back a line that comes back later.
 */
export function lookAtAnswer(
  text: string,
  cursor: string | null,
  filter: Record<string, string> | undefined,
): IntegrationLook {
  const lines = answerLines(text).slice(0, WATCH_LINES_MAX);
  const hashes = lines.map(hashOf);
  const answer = hashOf(hashes.join("\n"));
  const place = (n: number) => cursorText({ v: 1, n, a: answer, h: hashes });
  if (cursor === null) return { cursor: place(0), items: [] };
  const before = readCursor(cursor);
  if (!before) return { cursor: place(0), items: [], resynced: true };
  const left = new Map<string, number>();
  for (const hash of before.h) left.set(hash, (left.get(hash) ?? 0) + 1);
  const added: { line: string; hash: string }[] = [];
  for (const [index, hash] of hashes.entries()) {
    const count = left.get(hash) ?? 0;
    if (count > 0) left.set(hash, count - 1);
    else added.push({ line: lines[index] as string, hash });
  }
  const gone = [...left.values()].reduce((sum, count) => sum + count, 0);
  if (added.length === 0 && gone === 0) return { cursor, items: [] };
  if (added.length === 0 && watchTell(filter) === "new")
    return { cursor: place(before.n), items: [] };
  const n = before.n + 1;
  const items: IntegrationEventItem[] = added.map(({ line, hash }, index) => ({
    id: `${n}.${answer.slice(0, 8)}.${index}.${hash.slice(0, 8)}`,
    summary: line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line,
  }));
  if (gone > 0)
    items.push({
      id: `${n}.${answer.slice(0, 8)}.gone`,
      // i18n-exempt: served to the first mate in English
      summary: `${gone} ${gone === 1 ? "line" : "lines"} of the earlier answer went${added.length === 0 ? "; nothing was added" : ""}.`,
    });
  return { cursor: place(n), items };
}

/** The filters of a watch on one of a connection's read actions: its name and its JSON input. */
export const ACTION_WATCH_FILTERS: readonly IntegrationEventFilter[] = [
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  { name: "read", label: "Read", required: true },
  // i18n-exempt: the agents' English label; Settings shows the catalog's words for it
  { name: "input", label: "Input", defaultValue: "{}" },
];

/**
 * The `answer_changed` event on a connection's own read actions (an MCP
 * server's tools it marks read-only, Google's reads, the stand-in's
 * count): a rule names one by its action's name with its JSON input. An
 * action that changes or sends something, or delivers a file, is refused at
 * save with the reads it could name. Undefined for a connection with no read.
 */
export function actionWatchEvent(
  actions: readonly IntegrationActionSpec[],
  options: { every: number; shared?: true },
): IntegrationEventSpec | undefined {
  const reads = actions.filter(
    (action) => action.effect === "reads" && !action.delivers && !action.unavailable,
  );
  if (reads.length === 0) return undefined;
  const names = reads.map((action) => action.name);
  return answerChangedEvent({
    every: options.every,
    ...(options.shared ? { shared: true as const } : {}),
    // i18n-exempt: served to the first mate in English
    reads: `read names one of its reads by its action's name (${names.join(", ")}); input is that action's input as JSON, {} by default.`,
    filters: ACTION_WATCH_FILTERS,
    read: (filter) => actionWatchRead(reads, filter),
  });
}

function actionWatchRead(
  reads: readonly IntegrationActionSpec[],
  filter: Record<string, string> | undefined,
): WatchedRead | string {
  const name = filter?.read?.trim() ?? "";
  const names = reads.map((action) => action.name).join(", ");
  const spec = reads.find((action) => action.name === name);
  // i18n-exempt: served to the first mate in English
  if (!spec) return `A watch reads one of ${names}${name ? `, not "${name}"` : ""}.`;
  const input = inputFromFilter(filter?.input);
  if (typeof input === "string") return input;
  const parsed = spec.input.safeParse(input);
  // i18n-exempt: served to the first mate in English
  if (!parsed.success)
    return `That input does not fit ${spec.name}: ${parsed.error.issues[0]?.message ?? "it is not its shape"}.`;
  return { action: spec.name, input: parsed.data };
}

/**
 * One look of a watch on a connection's read action: the read through the
 * binding's own call, compared from the cursor (`lookAtAnswer`). A refusal
 * or a question the place asks is a failed look, so the rule keeps its place.
 */
export async function lookAtAction(
  event: IntegrationEventSpec | undefined,
  call: (action: string, input: unknown) => Promise<IntegrationAnswer>,
  cursor: string | null,
  filter: Record<string, string> | undefined,
): Promise<IntegrationLook> {
  const read = event?.watches?.(filter);
  if (!event || !read)
    throw new Error(event?.checkFilter?.(filter) ?? "This connection has no read to watch.");
  const answer = await call(read.action, read.input);
  if (answer.refused || answer.confirm || answer.asking)
    throw new PlaceError(
      answer.refused ? answer.text : "The place asked before reading, so nothing was read.",
      answer.said,
    );
  return lookAtAnswer(answer.text, cursor, filter);
}
