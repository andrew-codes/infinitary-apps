import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { openFound, plainFiles, writeInside } from "./noFollow";

/**
 * The rule every copy of a task's folder between computers keeps (part
 * copies-never-follow-links of the approved structural-cures plan; defect:
 * the home's record copy wrote through any link at a sent name): a copy
 * never reads or writes a file outside the folder by way of a symbolic link
 * or junction. A hard link is the file itself and reads as a plain one; the
 * writer refuses it, since another name shares its bytes.
 */

const piece = (text: string) => ({
  size: Buffer.byteLength(text),
  offset: 0,
  data: Buffer.from(text).toString("base64"),
});

/** What can stand at one path of the receiving folder. */
const KINDS = ["none", "file", "folder", ...LINK_ROWS.map(({ row }) => row)] as const;

function place(kind: (typeof KINDS)[number], at: string, outsideDir: string): void {
  if (kind === "none") return;
  if (kind === "file") writeFileSync(at, "already here\n");
  else if (kind === "folder") mkdirSync(at);
  else LINK_ROWS.find(({ row }) => row === kind)?.plant(at, outsideDir);
}

describe("writeInside", () => {
  /**
   * Bounded check: every kind at the folder `p` and the file `p/q` of a
   * sent name `p/q`. The piece lands only where `p` is a real folder or
   * nothing, and `q` a plain file of its own or nothing; outside reads the
   * same after every case.
   */
  for (const folderKind of KINDS)
    for (const fileKind of KINDS) {
      if (folderKind !== "folder" && fileKind !== "none") continue;
      const lands =
        (folderKind === "none" || folderKind === "folder") &&
        (fileKind === "none" || fileKind === "file");
      it(`${lands ? "writes" : "refuses"} p/q with ${folderKind} at p and ${fileKind} at p/q`, async () => {
        const root = scratchDir("no-follow-write-");
        const outsideDir = outside(root);
        const before = snapshot(outsideDir);
        const dir = join(root, "copy");
        mkdirSync(dir);
        place(folderKind, join(dir, "p"), outsideDir);
        place(fileKind, join(dir, "p", "q"), outsideDir);

        const wrote = await writeInside(dir, "p/q", piece("sent\n"));

        expect(wrote).toBe(lands);
        expect(snapshot(outsideDir)).toEqual(before);
        if (lands) expect(readFileSync(join(dir, "p", "q"), "utf8")).toBe("sent\n");
      });
    }

  it.each(["../escape.md", "a/../../escape.md", "", "a//b", "./a", "a\\b.md"])(
    "refuses the sent name %j",
    async (name) => {
      const root = scratchDir("no-follow-name-");
      const dir = join(root, "copy");

      expect(await writeInside(dir, name, piece("sent\n"))).toBe(false);
      expect(snapshot(root)).toEqual({});
    },
  );
});

describe("the walk", () => {
  /** What reading the entry planted as `kind` gives, when the walk may read it: a plain file's own bytes. */
  const plainText = (kind: (typeof KINDS)[number]) =>
    kind === "file"
      ? "already here\n"
      : LINK_ROWS.find(({ row }) => row === kind)?.plain
        ? "outside hard-linked file\n"
        : undefined;

  /**
   * Bounded check: every kind at the entry `p` and, under a real folder
   * `p`, at `p/q`. The walk lists exactly the plain files planted, each
   * opened gives its own bytes, and nothing under a link at `p` opens.
   */
  for (const folderKind of KINDS)
    for (const fileKind of KINDS) {
      if (folderKind !== "folder" && fileKind !== "none") continue;
      it(`reads only plain files with ${folderKind} at p and ${fileKind} at p/q`, async () => {
        const root = scratchDir("no-follow-read-");
        const outsideDir = outside(root);
        const dir = join(root, "record");
        mkdirSync(dir);
        place(folderKind, join(dir, "p"), outsideDir);
        place(fileKind, join(dir, "p", "q"), outsideDir);
        const expected = Object.fromEntries(
          [
            ["p", plainText(folderKind)],
            ["p/q", folderKind === "folder" ? plainText(fileKind) : undefined],
          ].filter((entry): entry is [string, string] => entry[1] !== undefined),
        );

        const names = await plainFiles(dir);
        const read: Record<string, string> = {};
        for (const name of ["p", "p/q", "p/inner.md", "p/deep/inner.md"]) {
          const handle = await openFound(dir, name).catch(() => undefined);
          if (!handle) continue;
          read[name] = (await handle.readFile()).toString("utf8");
          await handle.close();
        }

        expect(names.sort()).toEqual(Object.keys(expected).sort());
        expect(read).toEqual(expected);
      });
    }

  it.each(LINK_ROWS)("lists $row only when it reads as a plain file", async ({ plant, plain }) => {
    const root = scratchDir("no-follow-walk-");
    const outsideDir = outside(root);
    const dir = join(root, "record");
    writeFiles(dir, ["a.jsonl", "sub/b.jsonl"]);
    plant(join(dir, "sub", "x"), outsideDir);

    const names = (await plainFiles(dir)).sort();

    expect(names).toEqual(plain ? ["a.jsonl", "sub/b.jsonl", "sub/x"] : ["a.jsonl", "sub/b.jsonl"]);
  });

  it("opens nothing at a file whose folder was swapped for a link after the walk", async () => {
    const root = scratchDir("no-follow-swap-");
    const outsideDir = outside(root);
    const dir = join(root, "record");
    writeFiles(dir, ["folder/inner.md"]);
    const names = await plainFiles(dir);

    swapForLink(join(dir, "folder"), outsideDir);

    expect(names).toEqual(["folder/inner.md"]);
    expect(await openFound(dir, "folder/inner.md")).toBeUndefined();
  });
});
