import { expect, it } from "vitest";
import { atOnce } from "../turnParts";
import { listJson, listJsonSlice } from "./listJson";

// Intent: INF-17524's goal, that an agent's read of a long timeline no longer holds the main thread
// "with the same answer". The rule: a list's length, the place of each entry and any stretch of it
// are those of the text JSON.stringify writes for the whole list.
// Bounded check: every list of up to 4 entries of 6 kinds, and every stretch of each up to 3.

const ENTRIES: unknown[] = [
  { id: 1, text: "The axis labels fit." },
  { text: 'Said "no",\n[then] left', data: null },
  // Written as escapes, as one character of two units, and as half of one.
  { text: "\u0001 é 📈 \ud83d" },
  [],
  "a line",
  // JSON has no text for it, and its list writes null.
  undefined,
];

function lists(longest: number): unknown[][] {
  let grown: unknown[][] = [[]];
  const all = [...grown];
  for (let length = 1; length <= longest; length++) {
    grown = grown.flatMap((list) => ENTRIES.map((entry) => [...list, entry]));
    all.push(...grown);
  }
  return all;
}

it("measures a list as JSON writes it whole", () => {
  for (const list of lists(4)) {
    const { length, starts } = atOnce(listJson(list));
    expect(length).toBe(JSON.stringify(list).length);
    expect(starts).toEqual(
      list.map((_, index) => (index === 0 ? 1 : JSON.stringify(list.slice(0, index)).length)),
    );
  }
});

it("gives every stretch of a list as JSON writes it whole", () => {
  const wrong: string[] = [];
  for (const list of lists(3)) {
    const whole = JSON.stringify(list);
    for (let from = 0; from <= whole.length + 1; from++)
      for (const to of [from, from + 1, from + 7, from + 40, whole.length, whole.length + 9])
        if (to >= from && atOnce(listJsonSlice(list, from, to)) !== whole.slice(from, to))
          wrong.push(`${whole} from ${from} to ${to}`);
  }
  expect(wrong).toEqual([]);
});

it("rests after each entry it measures, and writes no entry outside the stretch asked for", () => {
  let written = 0;
  const list = Array.from({ length: 100 }, (_, id) => ({
    toJSON: () => {
      written++;
      return { id };
    },
  }));
  let rests = 0;
  for (const parts = listJson(list); !parts.next().done; ) rests++;
  expect([rests, written]).toEqual([100, 100]);
  written = 0;
  const { starts } = atOnce(listJson(list));
  expect(atOnce(listJsonSlice(list, starts[40]!, starts[42]!))).toBe('{"id":40},{"id":41},');
  expect(written).toBe(2);
});
