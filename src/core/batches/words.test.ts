import { englishOf } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import real from "../../../tests/fixtures/batches/batch-checks-3211.json";
import { BATCH_WORDS } from "./words";

/**
 * Intent: the approved plan for the captain's ask about a held batch's wall of 63 check names: the
 * Activity line names the check that failed first and how many more failed, or only how many did
 * not pass where nothing says which was first, and never lists the names. The names are batch
 * #3211's real ones, 2 failed and 61 cancelled.
 */
describe("the Activity line of a batch whose checks did not pass", () => {
  const checks = [...real.failed, ...real.cancelled];
  const [first = "", second = ""] = real.failed;
  const held = (more: Parameters<typeof BATCH_WORDS.held>[2]) =>
    englishOf(BATCH_WORDS.held("meter", "#3211", more));
  const ran = (more: Parameters<typeof BATCH_WORDS.trialFailed>[2]) =>
    englishOf(BATCH_WORDS.trialFailed("meter", "#3211", more));

  it("names the check that failed first, by its short name, and counts only the failed after it", () => {
    const named = { checks, notRun: real.cancelled, firstFailed: first };
    expect(held(named)).toBe(
      "meter: #3211 is held: Code checks and build (Linux) failed first, and 1 more after it. Changes approved meanwhile wait for it.",
    );
    expect(ran(named)).toBe(
      "meter: #3211 stays held: with its declared fix, Code checks and build (Linux) failed first, and 1 more after it. The fix's crewmate repairs it in a new version.",
    );
  });

  it("says a lone failed check failed, whatever was cancelled beside it", () => {
    const lone = { checks: [first, ...real.cancelled], notRun: [...real.cancelled, second] };
    expect(held(lone)).toBe(
      "meter: #3211 is held because Code checks and build (Linux) failed. Changes approved meanwhile wait for it.",
    );
  });

  it("says only how many did not pass where no first failure is known", () => {
    for (const unnamed of [{ checks, notRun: real.cancelled }, { checks }]) {
      expect(held(unnamed)).toBe(
        "meter: #3211 is held because 63 checks did not pass. Changes approved meanwhile wait for it.",
      );
      expect(ran(unnamed)).toBe(
        "meter: #3211 stays held because 63 checks did not pass with its declared fix. The fix's crewmate repairs it in a new version.",
      );
    }
  });
});
