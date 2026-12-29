import type { Parts } from "../turnParts";

/**
 * A list's own JSON, exactly as `JSON.stringify` writes it, read by its
 * length and by any stretch of it. A history's runs to megabytes, and a page
 * names its length and shows a few thousand characters of it, so the whole
 * text is never written: each entry is measured once and only a page's own
 * entries are written.
 */
export type ListJson = {
  length: number;
  /** How many characters stand before each entry. */
  starts: readonly number[];
};

/** Each list as measured, for as long as something keeps the list: every page of a kept copy asks again. */
const measured = new WeakMap<readonly unknown[], ListJson>();

/** An entry as its list's JSON holds it: null where JSON has no text for it. */
const entryJson = (entry: unknown): string => JSON.stringify(entry) ?? "null";

/** Measures a list, which must not change after, resting between its entries. */
export function* listJson(entries: readonly unknown[]): Parts<ListJson> {
  const held = measured.get(entries);
  if (held) return held;
  const starts: number[] = [];
  let length = 1;
  for (const entry of entries) {
    starts.push(length);
    // One more for the comma or the closing bracket after it.
    length += entryJson(entry).length + 1;
    yield;
  }
  const json = { length: entries.length === 0 ? "[]".length : length, starts };
  measured.set(entries, json);
  return json;
}

/** The list's JSON from character `from` up to `to`, resting between the entries it writes. */
export function* listJsonSlice(
  entries: readonly unknown[],
  from: number,
  to: number,
): Parts<string> {
  const { starts } = yield* listJson(entries);
  if (entries.length === 0) return "[]".slice(from, to);
  const after = starts.findIndex((start) => start > from);
  let index = after < 0 ? entries.length - 1 : Math.max(0, after - 1);
  const base = index === 0 ? 0 : starts[index]!;
  let text = index === 0 ? "[" : "";
  for (; index < entries.length && base + text.length < to; index++) {
    text += entryJson(entries[index]) + (index === entries.length - 1 ? "]" : ",");
    yield;
  }
  return text.slice(from - base, to - base);
}
