import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LINK_ROWS,
  outside,
  snapshot,
  swapForLink,
  writeFiles,
} from "../../../tests/helpers/folderTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { kindAt, openFound, plainFiles, writeInside } from "./noFollow";

/**
 * The approved structural-cures plan's risk for part
 * copies-never-follow-links: a Windows junction must read as a link, never
 * as a folder, or a task folder's copy walks and writes into its target;
 * and a hard link reads as a plain file there. Runs on real Windows only
 * (windows.yml), since a junction elsewhere is a plain symbolic link.
 */

const JUNCTION = LINK_ROWS.find(({ row }) => row.includes("junction"));
const HARD_LINK = LINK_ROWS.find(({ row }) => row === "a hard link");

const piece = (text: string) => ({
  size: Buffer.byteLength(text),
  offset: 0,
  data: Buffer.from(text).toString("base64"),
});

describe.runIf(process.platform === "win32")("a task folder's copy on Windows", () => {
  it("reads a junction pointing out as a link and never walks it", async () => {
    const root = scratchDir("no-follow-windows-walk-");
    const outsideDir = outside(root);
    const dir = join(root, "record");
    writeFiles(dir, ["a.jsonl"]);
    JUNCTION?.plant(join(dir, "skill"), outsideDir);

    expect(await kindAt(join(dir, "skill"))).toBe("link");
    expect(await plainFiles(dir)).toEqual(["a.jsonl"]);
  });

  it("writes nothing under a junction pointing out", async () => {
    const root = scratchDir("no-follow-windows-junction-");
    const outsideDir = outside(root);
    const before = snapshot(outsideDir);
    const dir = join(root, "copy");
    mkdirSync(dir);
    JUNCTION?.plant(join(dir, "sub"), outsideDir);

    expect(await writeInside(dir, "sub/inner.md", piece("sent\n"))).toBe(false);
    expect(snapshot(outsideDir)).toEqual(before);
  });

  it("lists a hard link as a plain file and never writes into it", async () => {
    const root = scratchDir("no-follow-windows-hard-");
    const outsideDir = outside(root);
    const dir = join(root, "copy");
    mkdirSync(dir);
    HARD_LINK?.plant(join(dir, "token"), outsideDir);

    expect(await plainFiles(dir)).toEqual(["token"]);
    expect(await writeInside(dir, "token", piece("sent\n"))).toBe(false);
    expect(readFileSync(join(outsideDir, "hard.md"), "utf8")).toBe("outside hard-linked file\n");
  });

  it("opens nothing at a file whose folder was swapped for a junction after the walk", async () => {
    const root = scratchDir("no-follow-windows-swap-");
    const outsideDir = outside(root);
    const dir = join(root, "record");
    writeFiles(dir, ["folder/inner.md"]);
    const names = await plainFiles(dir);

    swapForLink(join(dir, "folder"), outsideDir);

    expect(names).toEqual(["folder/inner.md"]);
    expect(await openFound(dir, "folder/inner.md")).toBeUndefined();
  });

  it("writes a sent file into real folders it makes", async () => {
    const root = scratchDir("no-follow-windows-plain-");
    const dir = join(root, "copy");

    expect(await writeInside(dir, "a/b/c.jsonl", piece("sent\n"))).toBe(true);
    expect(readFileSync(join(dir, "a", "b", "c.jsonl"), "utf8")).toBe("sent\n");
  });
});
