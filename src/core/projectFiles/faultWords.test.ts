/**
 * The words a rule file's name fault gets (docs/project-files.md, "Faults"):
 * a name of lowercase words joined by hyphens that is only too long names
 * the 64-character limit and says a shorter name passes, and a name that is
 * not lowercase words keeps the words that say so.
 */

import { projectFaultWords } from "@core/projectFiles/faultWords";
import { type ProjectFileBlob, parseProjectFolder } from "@shared/projectFiles";
import { describe, expect, it } from "vitest";

const LONG = `weekly-${"summary-".repeat(8)}of-pull-requests`;
const FITS = `weekly-${"summary-".repeat(7)}of-pull-requests`.slice(0, 64);

function faultsOf(names: string[]) {
  const files = new Map<string, ProjectFileBlob>();
  for (const name of names) {
    files.set(`.infinitary/rules/${name}.json`, { text: "{}" });
    files.set(`.infinitary/rules/${name}.md`, { text: "Summarize." });
  }
  return parseProjectFolder(files, { zone: "America/Los_Angeles" });
}

describe("a rule file's name fault", () => {
  it("names the limit for a well-formed name longer than 64 characters", () => {
    expect(LONG.length).toBeGreaterThan(64);
    const words = faultsOf([LONG]).faults.map(projectFaultWords);
    expect(words).toEqual([
      `.infinitary/rules/${LONG}.json has a name longer than 64 characters; a shorter name passes.`,
      `.infinitary/rules/${LONG}.md has a name longer than 64 characters; a shorter name passes.`,
    ]);
  });

  it("reads a well-formed name of 64 characters as a rule", () => {
    const fits = FITS;
    expect(fits).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(fits).toHaveLength(64);
    const parsed = faultsOf([fits]);
    expect(parsed.faults).toEqual([]);
    expect(parsed.rules.has(fits)).toBe(true);
  });

  it("keeps the lowercase-words words for a malformed name, however long", () => {
    const shortBad = "Bad_Key";
    const longBad = `${LONG}_X`;
    const words = faultsOf([shortBad, longBad])
      .faults.filter((fault) => fault.path.endsWith(".json"))
      .map(projectFaultWords)
      .sort();
    expect(words).toEqual(
      [
        `.infinitary/rules/${shortBad}.json has a name that is not lowercase words joined by hyphens.`,
        `.infinitary/rules/${longBad}.json has a name that is not lowercase words joined by hyphens.`,
      ].sort(),
    );
  });
});
