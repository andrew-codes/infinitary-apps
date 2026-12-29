import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it, vi } from "vitest";
import type { Exec } from "../../worker-environments/lib/client.ts";
import {
  listFilesInside,
  markFilesInside,
  readFileInside,
  readFilesInside,
  type Start,
  writeFileInside,
} from "../../worker-environments/lib/files.ts";
import { scratchDir } from "../helpers/scratchDirs";
import { localStart } from "./localStart";

// Formal verification (bounded check), intent: INF-18977's goal - "bytes written through the driver
// read back the same".
// Rule: the bytes a caller writes to a file inside are the bytes it reads back, whatever they are and
// however the stream delivers them, and a write whose bytes arrive only in part changes nothing.
// Bound: a file of every byte value and four of one byte, sizes on both sides of a pipe's and a chunk's edges up to 300,000 bytes,
// and contents that look like the exchange's own lines; five files read at once, delivered with every
// two cuts of the stream; a ten-byte write cut at every byte. The scripts run in this computer's own
// shell.
// Each signal a dropped stream can send ends no write once all its bytes are inside.
// Not reached: a kill, a stopped environment or a full disk during a write's last copy, which can leave
// the file cut short; other shells than this computer's, which the kit runs against each driver's own image,
// and a file changed by someone else while it is written.

// Integration budget: some sixty short shells.
vi.setConfig({ testTimeout: 60_000 });

const EVERY_BYTE = Buffer.from(Array.from({ length: 256 }, (_, byte) => byte));
/** Bytes no two places share for long, so a block lost or moved shows. */
const counted = (size: number) =>
  Buffer.from(Array.from({ length: size }, (_, at) => (at * 31 + (at >> 8)) % 256));
const LOOKALIKES = ["", "\n", "file 3\n", "missing", "folder\nfile 0\n", "no line break"];

describe.skipIf(process.platform === "win32")("a file inside an environment", () => {
  it("reads back as the bytes that were written", async () => {
    const folder = scratchDir("files-inside-");
    const contents = [
      ...[0, 10, 13, 255].map((byte) => Buffer.from([byte])),
      EVERY_BYTE,
      ...[4095, 4096, 4097, 65_535, 65_536, 65_537, 300_000].map(counted),
      ...LOOKALIKES.map((text) => Buffer.from(text)),
    ];
    const paths = contents.map((_, at) => join(folder, `it's ${at}`, "-n $HOME é"));
    const marks = new Map<string, string>();
    for (let at = 0; at < paths.length; at += 8)
      await Promise.all(
        paths.slice(at, at + 8).map(async (path, n) => {
          marks.set(path, await writeFileInside(localStart, path, contents[at + n] as Buffer));
        }),
      );
    let same = 0;
    await readFilesInside(localStart, paths, async (path, file) => {
      const read = typeof file === "string" ? file : await buffer(file);
      const written = contents[paths.indexOf(path)] as Buffer;
      expect(typeof read !== "string" && read.equals(written), path).toBe(true);
      same++;
    });
    expect(same).toBe(18);
    // The mark a write answers is the one a later look has, so an unchanged file is never copied again.
    expect(await listFilesInside(localStart, [folder])).toEqual(marks);
    expect(await markFilesInside(localStart, [...paths, folder])).toEqual(marks);
    // Written over a longer one, nothing of the longer one is left.
    await writeFileInside(localStart, paths[11] as string, "short");
    expect(await readFileInside(localStart, paths[11] as string)).toEqual(Buffer.from("short"));
  });

  it("reads the same however the stream cuts what it delivers", async () => {
    const folder = scratchDir("files-inside-");
    const contents = ["file 3\n", "", "\n\0a", "missing\n"];
    const paths = [...contents.map((_, at) => join(folder, `${at}`)), join(folder, "gone")];
    for (const [at, text] of contents.entries()) writeFileSync(paths[at] as string, text);
    let sent = Buffer.alloc(0);
    const recorded: Start = async (command) => {
      const exec = await localStart(command);
      const all = await buffer(exec.child.stdout as Readable);
      sent = all;
      return replay([all]);
    };
    const readAll = async (start: Start) => {
      const read: string[] = [];
      await readFilesInside(start, paths, async (_, file) => {
        read.push(typeof file === "string" ? `(${file})` : (await buffer(file)).toString());
      });
      return read;
    };
    const expected = [...contents, "(missing)"];
    expect(await readAll(recorded)).toEqual(expected);
    let cuts = 0;
    for (let first = 0; first <= sent.length; first++)
      for (let second = first; second <= sent.length; second++) {
        const parts = [
          sent.subarray(0, first),
          sent.subarray(first, second),
          sent.subarray(second),
        ];
        const read = await readAll(async () => replay(parts.filter(({ length }) => length > 0)));
        expect(read, `cut at ${first} and ${second}`).toEqual(expected);
        cuts++;
      }
    expect(cuts).toBe(((sent.length + 1) * (sent.length + 2)) / 2);
  });

  it("is left as it was by a write that arrives only in part", async () => {
    const path = join(scratchDir("files-inside-"), "kept");
    const next = "0123456789";
    for (const before of ["as it was", undefined])
      for (let arrived = 0; arrived < next.length; arrived++) {
        const at = before === undefined ? `${path}-new` : path;
        if (before !== undefined) writeFileSync(at, before);
        const cut: Start = async (command) => {
          const exec = await localStart(command);
          const { stdin } = exec.child;
          const input = new PassThrough();
          input.once("data", (bytes: Buffer) => stdin?.end(bytes.subarray(0, arrived)));
          return { ...exec, child: Object.assign(exec.child, { stdin: input }) };
        };
        const wrote = writeFileInside(cut, at, next);
        await expect(wrote, `${arrived} bytes`).rejects.toThrow("only part");
        expect(existsSync(at) ? readFileSync(at, "utf8") : undefined).toBe(before);
      }
  });

  it("is written whole when its stream drops once every byte is inside", async () => {
    const folder = scratchDir("files-inside-");
    const path = join(folder, "kept");
    for (const signal of ["TERM", "HUP", "INT", "PIPE"]) {
      // The last copy is the only cat that names a file, and has emptied the old one when it starts.
      writeFileSync(
        join(folder, "cat"),
        `#!/bin/sh\n[ $# -eq 0 ] || kill -s ${signal} 0\nexec /bin/cat "$@"\n`,
        { mode: 0o700 },
      );
      writeFileSync(path, "as it was");
      const start: Start = (command) =>
        localStart(["/usr/bin/env", `PATH=${folder}:${process.env.PATH}`, ...command]);
      await writeFileInside(start, path, `after ${signal}`).catch(() => {});
      expect(readFileSync(path, "utf8")).toBe(`after ${signal}`);
    }
  });

  it("is refused when the answer inside is no file's, and only a file asked for has a mark", async () => {
    for (const line of [
      "file -1",
      "file 1.5",
      "file NaN",
      "file",
      "file 1e3",
      "file  3",
      "other",
    ]) {
      const read = readFileInside(async () => replay([Buffer.from(`${line}\nabc`)]), "/a/b");
      await expect(read, line).rejects.toThrow("does not read as a file");
    }
    const start: Start = async () => replay([Buffer.from("1 2 /a/../c\n1 2 /a/b\n")]);
    expect([...(await markFilesInside(start, ["/a/b"])).keys()]).toEqual(["/a/b"]);
  });
});

/** An exec that has already ended well, having printed these chunks. */
function replay(chunks: readonly Buffer[]): Exec {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: Readable.from(chunks),
    stderr: Readable.from([]),
    kill: () => true,
  });
  return {
    child: child as unknown as Exec["child"],
    ended: Promise.resolve({ code: 0, signal: null }),
  };
}
