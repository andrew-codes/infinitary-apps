import { randomUUID } from "node:crypto";
import { taskEntriesPagePrintsWhole } from "../axi/appToolAnswers";
import { TASK_AXI_COMMAND } from "../axi/appToolRegistry";
import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import type { TaskQueryRow } from "../tasks/taskQuery";
import type { Parts } from "../turnParts";
import { listJson } from "./listJson";

/**
 * The by-key fields that hold a history, each a list saved oldest first.
 * Read with no offset they answer whole entries, newest first (INF-17261:
 * a read asking for 3 timeline entries got the oldest 50,000 characters);
 * an offset still pages the field's JSON from its first character.
 */
const ENTRY_FIELDS = new Set(["timeline", "reports"]);

/**
 * What a history read with no limit answers, its heading and next line included, both as the
 * typed tool gives it and as a shell prints it: the printed form is the longer one where a
 * page's entries carry different fields.
 */
export const TASK_ENTRIES_DEFAULT_CHARACTERS = 8_000;

export function isEntryField(field: string | undefined): boolean {
  return field !== undefined && ENTRY_FIELDS.has(field);
}

export type TaskEntriesPage = {
  field: string;
  /** 1-based positions, counted from the newest entry. */
  from: number;
  to: number;
  total: number;
  entries: unknown[];
  /** Continues with the entries older than these; absent on the last page. */
  next?: string;
};

const HEADING =
  /^field ([A-Za-z0-9_]+), entries (\d+) to (\d+) of (\d+), newest first, length \d+\n/;
const MORE = /\nMore: read with next "([^"]*)" for the older entries\.$/;

/** Both bands an answer is read whole through: the typed tool's, and the smaller one of a crewmate's shell. */
function fitsBands(text: string, most = ANSWER_WHOLE_MAX_CHARACTERS): boolean {
  return (
    text.length <= most &&
    Buffer.byteLength(text) <= ANSWER_WHOLE_MAX_CHARACTERS &&
    taskEntriesPagePrintsWhole(TASK_AXI_COMMAND, text, most)
  );
}

/**
 * An entry too long for a page of its own, less its longest parts, each named
 * with its length and the offset read that gives the entry whole.
 */
function* entryThatFits(
  entry: unknown,
  where: string,
  render: (entry: unknown) => string,
): Parts<{ entry: unknown; cut: boolean }> {
  if (fitsBands(render(entry)) || typeof entry !== "object" || entry === null)
    return { entry, cut: false };
  yield;
  const kept: Record<string, unknown> = { ...entry };
  const omitted: string[] = [];
  const sizes: { part: string; size: number }[] = [];
  for (const [part, value] of Object.entries(kept)) {
    sizes.push({ part, size: JSON.stringify(value)?.length ?? 0 });
    yield;
  }
  for (const { part, size } of sizes.sort((a, b) => b.size - a.size)) {
    // i18n-exempt: served to the first mate and crew in English
    omitted.push(`${part} (${size} characters): read ${where}`);
    delete kept[part];
    if (fitsBands(render({ ...kept, omitted }))) break;
    yield;
  }
  return { entry: { ...kept, omitted }, cut: true };
}

/**
 * One page of a history field, newest first, past the `skip` newest entries:
 * at most `limit` of them, or with no limit as many as fit
 * `TASK_ENTRIES_DEFAULT_CHARACTERS`. It always holds at least one, so a read
 * never answers nothing where the newest entry alone is longer. `next` names
 * the read that continues past a count of the newest entries. It rests as it
 * measures and fits them.
 */
export function* renderTaskEntries(input: {
  field: string;
  entries: readonly unknown[];
  skip: number;
  limit?: number;
  next: (skip: number) => string;
}): Parts<{ text: string; shown: number; cut: boolean }> {
  const { field, entries, skip, limit } = input;
  const total = entries.length;
  // i18n-exempt: served to the first mate and crew in English
  if (total === 0) return { text: `field ${field}, no entries`, shown: 0, cut: false };
  const { length, starts } = yield* listJson(entries);
  const draw = (page: readonly unknown[]) => {
    const to = skip + page.length;
    // i18n-exempt: served to the first mate and crew in English
    const heading = `field ${field}, entries ${skip + 1} to ${to} of ${total}, newest first, length ${length}\n`;
    const more =
      to < total
        ? // i18n-exempt: served to the first mate and crew in English
          `\nMore: read with next "${input.next(to)}" for the older entries.`
        : "";
    return heading + JSON.stringify(page) + more;
  };
  const left = total - skip;
  const page = entries.slice(limit === undefined ? 0 : Math.max(0, left - limit), left).reverse();
  // i18n-exempt: served to the first mate and crew in English
  const where = `this field with offset ${starts[left - 1]! + 1}`;
  const newest = yield* entryThatFits(page[0], where, (entry) => draw([entry]));
  page[0] = newest.entry;
  const most = limit === undefined ? TASK_ENTRIES_DEFAULT_CHARACTERS : undefined;
  const fits = (count: number) => fitsBands(draw(page.slice(0, count)), most);
  let count = 1;
  while (count < page.length && fits(count + 1)) {
    count++;
    yield;
  }
  return { text: draw(page.slice(0, count)), shown: count, cut: newest.cut };
}

/** A history page as its reader sees it, or undefined when the text is another read. */
export function parseTaskEntries(text: string): TaskEntriesPage | undefined {
  const heading = HEADING.exec(text);
  if (!heading) return undefined;
  const more = MORE.exec(text);
  const body = text.slice(heading[0].length, more ? more.index : undefined);
  return {
    field: heading[1]!,
    from: Number(heading[2]),
    to: Number(heading[3]),
    total: Number(heading[4]),
    entries: JSON.parse(body) as unknown[],
    ...(more?.[1] ? { next: more[1] } : {}),
  };
}

/**
 * A list's or a history's `next`: which kept cut it continues and where. A cut's id is
 * random, so a `next` kept in a resumed conversation never matches a cut a
 * rebuilt tool took later.
 */
export function listNext(cut: string, skip: number): string {
  return Buffer.from(JSON.stringify({ cut, skip })).toString("base64url");
}

export function listCursor(next: string): { cut: string; skip: number } | undefined {
  try {
    const at = JSON.parse(Buffer.from(next, "base64url").toString()) as unknown;
    if (
      typeof at === "object" &&
      at !== null &&
      typeof (at as { cut?: unknown }).cut === "string" &&
      Number.isInteger((at as { skip?: unknown }).skip) &&
      (at as { skip: number }).skip >= 0
    )
      return at as { cut: string; skip: number };
  } catch {}
  return undefined;
}

/** Cuts of histories kept to continue, the newest: a first mate reads several tasks in one line. */
const KEPT_CUTS = 4;

/** A page and the copy it was drawn from, whose offsets a cut entry names. */
export type EntryRead = { text: string; cut: boolean; field: string; row: TaskQueryRow };

type EntryCut = {
  row: TaskQueryRow;
  field: string;
  entries: readonly unknown[];
  limit?: number;
};

/**
 * One tool's history reads. The first page keeps the copy it was drawn from
 * while older entries remain, and its `next` reads that copy: an entry that
 * arrives between pages must neither skip another nor show one twice.
 */
export function taskEntryReads() {
  const cuts = new Map<string, EntryCut>();
  function* page(id: string, cut: EntryCut, skip: number, limit = cut.limit) {
    const drawn = yield* renderTaskEntries({
      field: cut.field,
      entries: cut.entries,
      skip,
      ...(limit !== undefined ? { limit } : {}),
      next: (after) => listNext(id, after),
    });
    return { row: cut.row, ...drawn, field: cut.field };
  }
  return {
    /** The newest entries of a history field; undefined for any other field. */
    *first(row: TaskQueryRow, field: string, limit?: number): Parts<EntryRead | undefined> {
      const entries = isEntryField(field) ? row[field as keyof TaskQueryRow] : undefined;
      if (!Array.isArray(entries)) return undefined;
      const id = randomUUID();
      const cut: EntryCut = {
        row,
        field,
        entries,
        ...(limit !== undefined ? { limit } : {}),
      };
      const read = yield* page(id, cut, 0);
      if (read.shown < entries.length) {
        cuts.set(id, cut);
        for (const old of [...cuts.keys()].slice(0, -KEPT_CUTS)) cuts.delete(old);
      }
      return read;
    },
    /** The entries a `next` continues with; undefined when it names no kept history. */
    *next(
      next: string,
      asked: { key?: string; field?: string; offset?: number; limit?: number },
    ): Parts<EntryRead | { text: string } | undefined> {
      const at = listCursor(next);
      const cut = at && cuts.get(at.cut);
      if (!at || !cut || at.skip >= cut.entries.length) return undefined;
      const same =
        (asked.key === undefined ||
          asked.key === cut.row.task_id ||
          asked.key.toUpperCase() === cut.row.key) &&
        (asked.field === undefined || asked.field === cut.field) &&
        asked.offset === undefined;
      if (!same)
        // i18n-exempt: served to the first mate and crew in English
        return { text: `This next continues ${cut.row.key}'s ${cut.field}; give it alone.` };
      return yield* page(at.cut, cut, at.skip, asked.limit);
    },
  };
}
