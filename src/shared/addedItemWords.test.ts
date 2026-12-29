import { expect, it } from "vitest";
import { addedFromLine } from "./addedItemWords";

/** Outside issue #2052: a panel from a person's own folder may name no maker or version, and no word stands in for either. */
it.each([
  ["Ana Ruiz", "1.0.0", "By Ana Ruiz · /Users/ana/clock · version 1.0.0"],
  ["Ana Ruiz", "", "By Ana Ruiz · /Users/ana/clock"],
  ["", "1.0.0", "/Users/ana/clock · version 1.0.0"],
  ["", "", "/Users/ana/clock"],
])("an added row by %j at version %j reads %j", (author, version, line) => {
  expect(addedFromLine({ id: "clock", author, source: "/Users/ana/clock", version })).toBe(line);
});
