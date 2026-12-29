import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { livePlaceOf, placeFiles } from "./livePlaces";

/**
 * INF-18841: "one list in the code names every place the crew uses now that
 * keeps Google or X content, the 30-day clean-up and Delete Google content
 * and Delete X content work from that list".
 */

function write(dir: string, ...paths: string[]) {
  for (const path of paths) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), "words");
  }
}

const under = (dir: string, files: readonly string[]) =>
  files.map((file) => relative(dir, file).split(sep).join("/")).sort();

const OUTPUTS = [
  "command-output/b7k2x9qpd.txt",
  "temp/answers/search.txt",
  "temp/claude-501/-work/b0cd136b/tasks/b1.output",
  "temp/claude/-work/b0cd136b/tasks/b2.output",
];

describe("the list of live places", () => {
  it("finds a task's outputs and no file its crewmate made or was handed", async () => {
    const task = scratchDir("live-places-task-");
    write(
      task,
      ...OUTPUTS,
      "sessions/s1.jsonl",
      "temp/handover/0123-minutes.txt",
      "temp/claude-501/-work/b0cd136b/notes.txt",
      "temp/build/log.txt",
    );
    expect(under(task, await placeFiles("task", task, "output"))).toEqual([...OUTPUTS].sort());
    expect(under(task, await placeFiles("task", task, "conversation"))).toEqual([
      "sessions/s1.jsonl",
    ]);
  });

  it("finds the client's outputs in every folder a closed task's working files were kept in", async () => {
    const kept = scratchDir("live-places-kept-");
    const outputs = [
      "temp-2/claude-501/-work/b0cd136b/tasks/b3.output",
      "temp/claude-501/-work/b0cd136b/tasks/b1.output",
      "temp/claude/-work/b0cd136b/tasks/b2.output",
    ];
    write(kept, ...outputs, "evidence/shot.txt");
    expect(under(kept, await placeFiles("kept", kept, "output"))).toEqual(outputs);
  });

  it.skipIf(process.platform === "win32")(
    "follows no link out of a place, at a folder it names or one it matches",
    async () => {
      const task = scratchDir("live-places-links-");
      const outside = scratchDir("live-places-elsewhere-");
      write(outside, "mine.txt", "-work/b0cd136b/tasks/b1.output");
      symlinkSync(outside, join(task, "command-output"));
      mkdirSync(join(task, "temp"));
      symlinkSync(outside, join(task, "temp", "claude-501"));
      expect(await placeFiles("task", task, "output")).toEqual([]);
    },
  );

  it("names the place of each file it finds, and none for a file beside them", async () => {
    const task = scratchDir("live-places-names-");
    write(task, ...OUTPUTS, "sessions/s1.jsonl");
    for (const file of under(task, await placeFiles("task", task, "output", "conversation")))
      expect(livePlaceOf({ root: "task", path: file }), file).toBeDefined();
    expect(livePlaceOf({ root: "task", path: "temp/answers/search.txt" })).toBe("long-answer");
    expect(livePlaceOf({ root: "task", path: "sessions/s1.jsonl" })).toBe("crew-conversation");
    expect(livePlaceOf({ root: "task", path: "sessions/antigravity/c.db" })).toBe(
      "antigravity-store",
    );
    expect(livePlaceOf({ root: "data", path: "panel-files/reader/kept.json" })).toBe("panels");
    expect(livePlaceOf({ row: "plugin_kv.value" })).toBe("panels");
    expect(livePlaceOf({ root: "task", path: "temp/build/log.txt" })).toBeUndefined();
    expect(livePlaceOf({ root: "data", path: "overflow/older/long.txt" })).toBeUndefined();
    expect(livePlaceOf({ row: "inbox.payload" })).toBe("waiting-messages");
    expect(livePlaceOf({ row: "cards.body" })).toBeUndefined();
  });
});
