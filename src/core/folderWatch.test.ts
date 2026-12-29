import { chmodSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { FolderWatchProgram, zeroEndedRecords } from "./folderWatch";

/**
 * INF-18705: a restart of a Mac's file change service froze the app for 58
 * seconds, so a Mac's folder watches go through a program of the app's own.
 * What only a Mac can show is in folderWatch.integration.test.ts.
 */

describe("what the folder watch program says", () => {
  // The rule: however the pipe cuts what the program wrote, each record is heard once, whole and in order.
  it("is heard the same at every way to cut it into chunks", () => {
    // A name with a two-byte letter, one with a line break and a space, and an empty record.
    const said = ["s1", "c1 é", "", "c2 a\n b"];
    const bytes = Buffer.from(said.map((record) => `${record}\0`).join(""), "utf8");
    expect(bytes).toHaveLength(18);
    let ways = 0;
    // Bit n of `cuts` ends a chunk after byte n + 1.
    for (let cuts = 0; cuts < 2 ** (bytes.length - 1); cuts++) {
      const heard: string[] = [];
      const read = zeroEndedRecords((record) => heard.push(record));
      let from = 0;
      for (let at = 1; at <= bytes.length; at++) {
        if (at < bytes.length && !(cuts & (1 << (at - 1)))) continue;
        read(bytes.subarray(from, at));
        from = at;
      }
      if (heard.length !== said.length || heard.some((record, n) => record !== said[n]))
        expect(heard, `cut as ${cuts.toString(2)}`).toEqual(said);
      ways++;
    }
    expect(ways).toBe(131_072);
  });
});

describe("a build without the folder watch program", () => {
  it("goes on hearing its folders, once told that any name may have changed", async () => {
    const dir = scratchDir("infinitary-folder-watch-");
    const program = new FolderWatchProgram(join(dir, "not-there"));
    const heard: (string | null)[] = [];
    const watcher = program.watch(dir, {}, (_event, name) => heard.push(name));
    try {
      await expect.poll(() => heard).toEqual([null]);
      expect(program.givenUp).toBe(true);
      // A new watch on a Mac hears nothing for its first moment.
      await expect
        .poll(() => {
          if (!heard.includes("one")) writeFileSync(join(dir, "one"), `${performance.now()}`);
          return heard;
        })
        .toContain("one");
    } finally {
      watcher.close();
    }
  });

  it("tells no change of its folder itself, as the program does, but a name inside it like the folder's own", async () => {
    const dir = scratchDir("infinitary-folder-watch-");
    const own = basename(dir);
    const program = new FolderWatchProgram(join(dir, "not-there"));
    const heard: (string | null)[] = [];
    const watcher = program.watch(dir, {}, (_event, name) => heard.push(name));
    try {
      await expect.poll(() => program.givenUp).toBe(true);
      await expect
        .poll(() => {
          if (!heard.includes("one")) {
            // A change of the folder itself, which `fs.watch` names by the folder's own name.
            chmodSync(dir, 0o755);
            chmodSync(dir, 0o700);
            writeFileSync(join(dir, "one"), `${performance.now()}`);
          }
          return heard;
        })
        .toContain("one");
      expect(heard).not.toContain(own);
      await expect
        .poll(() => {
          if (!heard.includes(own)) writeFileSync(join(dir, own), `${performance.now()}`);
          return heard;
        })
        .toContain(own);
    } finally {
      watcher.close();
    }
  });
});
