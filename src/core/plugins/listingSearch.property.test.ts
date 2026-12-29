import type { Listing } from "@shared/listings";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { searchListed } from "./listingSearch";

/**
 * INF-19239's approved plan for Find: "With no words the order is newest first by the day an item
 * was first listed, so a new version never moves an item up. With words, names holding them come
 * first, then lines, then authors; if nothing holds every word, the closest follow", and "a place
 * to continue from". Each case reads a generated list page by page while the list changes under it.
 */

const SEED = 19_742;
const CASES = 400;
const COMMIT = "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d";
/** Few enough words and days that names, lines, authors and days often tie. */
const WORDS = ["clock", "Tokyo", "receipt", "Émile", "日本", "notes"] as const;
const DAYS = ["2025-11-30", "2026-02-09", "2026-02-10", "2026-12-24"] as const;
const LOGINS = ["ana-r", "clock-maker", "Tokyo-Ana", "notes"] as const;

type Next = () => number;

function shuffled<T>(next: Next, items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, at: next() }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
}

function made(next: Next, id: string): Listing {
  const text = () =>
    Array.from({ length: 1 + Math.floor(next() * 2) }, () => pickFrom(next, WORDS)).join(" ");
  const author = pickFrom(next, LOGINS);
  return {
    id,
    kind: next() < 0.4 ? "panel" : "runbook",
    name: text(),
    description: text(),
    author,
    repository: `https://github.com/${author}/desk`,
    repositoryId: 123_456_789,
    license: "MIT",
    versions: [{ version: "1.0.0", commit: COMMIT, listedOn: pickFrom(next, DAYS) }],
    ...(next() < 0.1 ? { withdrawn: { reason: "author" as const } } : {}),
  };
}

const newVersion = (one: Listing): Listing => ({
  ...one,
  versions: [
    ...one.versions,
    { version: `1.${one.versions.length}.0`, commit: COMMIT, listedOn: "2026-12-26" },
  ],
});

/** The plan's order, worked out by picking one group after another rather than by comparing two items. */
function expected(all: readonly Listing[], words: readonly string[], kind?: string): string[] {
  const has = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());
  const offered = all.filter((one) => !one.withdrawn && (!kind || one.kind === kind));
  const holds = (texts: readonly string[]) =>
    words.filter((word) => texts.some((t) => has(t, word)));
  const texts = (one: Listing) => [one.name, one.description, one.author, one.id];
  const most = offered.some((one) => holds(texts(one)).length === words.length);
  const order: string[] = [];
  const take = (group: readonly Listing[]) => {
    const left = group.filter((one) => !order.includes(one.id));
    for (const day of [...DAYS].reverse())
      order.push(
        ...left
          .filter((one) => one.versions[0]?.listedOn === day)
          .map((one) => one.id)
          .sort(),
      );
  };
  if (words.length === 0) take(offered);
  for (let count = words.length; count > 0; count -= 1) {
    const group = offered.filter((one) => holds(texts(one)).length === count);
    take(group.filter((one) => holds([one.name]).length === count));
    take(group.filter((one) => holds([one.name, one.description]).length === count));
    take(group);
    if (most) break;
  }
  return order;
}

describe("the one search of the public list", () => {
  it("keeps the plan's order through every page, and loses or repeats nothing when the list changes between two", () => {
    const next = seededRandom(SEED);
    let pagesRead = 0;
    for (let at = 0; at < CASES; at += 1) {
      let ids = 0;
      const more = (count: number) =>
        Array.from({ length: count }, () => made(next, `item-${String(ids++).padStart(3, "0")}`));
      let list = more(Math.floor(next() * 90));
      const words = shuffled(next, WORDS).slice(0, Math.floor(next() * 4));
      const kind = pickFrom(next, [undefined, "panel", "runbook"] as const);
      const ask = { words: words.join("  "), ...(kind ? { kind } : {}) };
      const start = expected(list, words, kind);
      const moved = new Set<string>();
      const read: string[] = [];
      let after: string | undefined;
      do {
        const page = searchListed(list, { ...ask, ...(after ? { after } : {}) });
        expect(page.listings.length).toBeLessThanOrEqual(20);
        read.push(...page.listings.map((one) => one.id));
        after = page.next;
        pagesRead += 1;
        // Read again meanwhile: new items, new versions, withdrawals and renames, in another order.
        list = shuffled(next, list).map((one) => {
          const what = next();
          if (what < 0.1) return newVersion(one);
          if (what < 0.13) {
            moved.add(one.id);
            return { ...one, withdrawn: { reason: "gone" as const } };
          }
          if (what < 0.16) {
            moved.add(one.id);
            return { ...one, name: pickFrom(next, WORDS) };
          }
          return one;
        });
        const added = more(Math.floor(next() * 4));
        for (const one of added) moved.add(one.id);
        list = [...list, ...added];
      } while (after);
      const still = (order: readonly string[]) => order.filter((id) => !moved.has(id));
      expect(still(read), `case ${at}: ${JSON.stringify(ask)}`).toEqual(still(start));
    }
    expect(pagesRead).toBeGreaterThan(CASES * 1.3);
  });
});
