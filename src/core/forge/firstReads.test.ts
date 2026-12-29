import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FirstReads } from "./firstReads";

// Intent: INF-20653's finding for the builder, "Keep durably when the app first read the version,
// since GitHub gives no push time". The wait it bounds is `checkReads.awaitedRuns.bounded.test.ts`'s.

const VERSION = "github.com/repos/octo/meter#1825 8dfa51b3d36a02be894955b0a33b802474155655";
const FIRST = Date.parse("2026-12-16T22:13:00Z");

describe("when the app first read a pull request version", () => {
  it("is the first reading's time after the app starts again", async () => {
    const file = join(scratchDir("fm-first-reads-"), "forges", "first-reads.json");
    expect(await new FirstReads(file).of(VERSION, FIRST)).toBe(FIRST);
    expect(await new FirstReads(file).of(VERSION, FIRST + 600_000)).toBe(FIRST);
  });

  it("starts again from now when the computer's clock was set back past it", async () => {
    const reads = new FirstReads();
    await reads.of(VERSION, FIRST);
    expect(await reads.of(VERSION, FIRST - 86_400_000)).toBe(FIRST - 86_400_000);
    expect(await reads.of(VERSION, FIRST)).toBe(FIRST - 86_400_000);
  });

  it("keeps every version read at the same moment", async () => {
    const file = join(scratchDir("fm-first-reads-"), "first-reads.json");
    const reads = new FirstReads(file);
    const versions = ["#1825 8dfa51b", "#1826 60d9c1e", "#1827 2f4c77a"];
    await Promise.all(versions.map((version) => reads.of(version, FIRST)));
    const later = new FirstReads(file);
    for (const version of versions) expect(await later.of(version, FIRST + 60_000)).toBe(FIRST);
  });

  it("is kept anew over a file cut short", async () => {
    const file = join(scratchDir("fm-first-reads-"), "first-reads.json");
    writeFileSync(file, `{"${VERSION}":17`);
    expect(await new FirstReads(file).of(VERSION, FIRST)).toBe(FIRST);
    expect(await new FirstReads(file).of(VERSION, FIRST + 1)).toBe(FIRST);
  });
});
