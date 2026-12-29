// Outside issue #544: a pull request GitHub reads as conflicting with its
// base read passed, because GitHub started only its pull_request_target
// checks. The rule: a reading of a conflicting pull request never reads
// passed, whatever its checks read. A bounded check over every reading of up
// to two checks in every state, complete or not, readable or not, declared
// absent or not, all run on the real summary.
import { describe, expect, it } from "vitest";
import {
  CHECKS_CONFLICT_WORDS,
  type CheckSnapshot,
  checkSnapshotState,
  checkSnapshotSummary,
  checkStateSchema,
  currentCheckStatus,
} from "./checkSnapshot";

const STATES = checkStateSchema.options;

function* readings(): Generator<CheckSnapshot> {
  const lists: CheckSnapshot["items"][] = [[]];
  for (const one of STATES) {
    lists.push([{ name: "a", state: one }]);
    for (const two of STATES)
      lists.push([
        { name: "a", state: one },
        { name: "b", state: two },
      ]);
  }
  for (const items of lists)
    for (const complete of [undefined, true, false])
      for (const problem of [undefined, "GitHub refused the run list."])
        for (const absenceDeclared of [false, true])
          yield {
            headSha: "8dfa51b3d36a",
            items,
            absenceDeclared,
            conflict: true,
            ...(complete !== undefined ? { complete } : {}),
            ...(problem ? { problem } : {}),
          };
}

describe("a conflicting pull request's reading (#544)", () => {
  it("never reads passed, for every reading of up to two checks", () => {
    let cases = 0;
    for (const reading of readings()) {
      cases += 1;
      const summary = checkSnapshotSummary(reading);
      expect(summary.overall, JSON.stringify(reading)).not.toBe("green");
      expect(summary.overall, JSON.stringify(reading)).not.toBe("none");
      expect(summary.words.startsWith(CHECKS_CONFLICT_WORDS), JSON.stringify(reading)).toBe(true);
      expect(checkSnapshotState(reading), JSON.stringify(reading)).not.toBe("passed");
      expect(
        currentCheckStatus({ checks: reading, headSha: reading.headSha }),
        JSON.stringify(reading),
      ).not.toBe("green");
    }
    // 1 empty list, 11 of one check and 121 of two, each in 3 × 2 × 2 variants.
    expect(cases).toBe((1 + 11 + 121) * 12);
  });
});
