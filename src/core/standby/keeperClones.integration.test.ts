import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  STANDBY_APPLY_ORDER,
  STANDBY_FULL_ORDER,
  STANDBY_HELLO_ORDER,
  STANDBY_LACKS_ORDER,
  STANDBY_PACK_ORDER,
} from "@shared/standby";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { packBytes, sha256Of } from "../homeMove/packs";
import { privateCopy } from "../storage/privateCopy";
import { unsharedBytes } from "../workspace/macFiles";
import { CopySender } from "./copyPacks";
import { STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "./keeper";
import { layCopy } from "./takeOver";

// Outside issue #1061 (INF-12550): on a Mac each file of a full copy was
// written twice, since Node's clone flag makes a full copy there. APFS itself
// says which of a file's bytes no clone shares.
describe.runIf(process.platform === "darwin")("a full copy on a Mac's own disk", () => {
  const STREAM = "2b0f5a0e-1f63-4a35-9d5b-1c1f6a3f0c11";
  const bytes = Buffer.alloc(1024 * 1024, "a line of a transcript\n");
  const sha256 = sha256Of(bytes);

  it("puts a file in place, and a change of a whole file, sharing the bytes that crossed", async () => {
    const workDir = scratchDir("infinitary-standby-clones-");
    const keeper = new StandbyKeeper({ workDir, log: () => {} });
    const at = join(workDir, STANDBY_DIR);
    const file = { path: "tasks/a", size: bytes.length, sha256 };
    const cross = async () => {
      await keeper.answer(STANDBY_HELLO_ORDER, []);
      await keeper.answer(STANDBY_LACKS_ORDER, [{ files: [file] }]);
      await keeper.answer(STANDBY_PACK_ORDER, [{ files: [file], ...(await packBytes(bytes)) }]);
    };
    const part = { stream: STREAM, seq: 1, at: 1 };
    await cross();
    await keeper.answer(STANDBY_FULL_ORDER, [{ ...part, part: 0, last: false, files: [file] }]);
    expect(await unsharedBytes(join(at, "incoming", "tasks", "a"))).toBe(0);
    await keeper.answer(STANDBY_FULL_ORDER, [{ ...part, part: 1, last: true, files: [] }]);

    await cross();
    // A second name for the blob's bytes, since the change lets go of the blob itself.
    privateCopy(join(at, "blobs", sha256), join(workDir, "kept"));
    const change = { kind: "file", seq: 2, at: 2, path: "tasks/b", sha256, size: bytes.length };
    expect(
      await keeper.answer(STANDBY_APPLY_ORDER, [
        { stream: STREAM, from: 1, through: 2, at: 2, changes: [change] },
      ]),
    ).toEqual({ ok: true, stream: STREAM, seq: 2 });
    const put = join(at, STANDBY_COPY, "tasks", "b");
    expect(await unsharedBytes(put)).toBe(0);
    expect(readFileSync(put).equals(bytes)).toBe(true);
  });

  it("stages a larger file at the home as a clone of the record's own", async () => {
    const dir = scratchDir("infinitary-standby-staged-");
    const abs = join(dir, "recording.mp4");
    const large = Buffer.alloc(9 * 1024 * 1024, "a recording");
    writeFileSync(abs, large);
    const staging = join(dir, "staging");
    mkdirSync(staging);
    const unshared: number[] = [];
    const sender = new CopySender({
      ask: async () => {
        unshared.push(await unsharedBytes(abs));
        return { kept: 0 };
      },
      packs: true,
      dir: staging,
      crossed: () => {},
      stopped: () => false,
    });
    await sender.send({
      path: "tasks/recording.mp4",
      size: large.length,
      sha256: sha256Of(large),
      abs,
      database: false,
    });
    await sender.finish();
    expect(unshared.length).toBeGreaterThan(0);
    expect(new Set(unshared)).toEqual(new Set([0]));
  });

  // INF-18299: a takeover laid the copy out with Node's clone flag, so on a Mac it
  // needed the record's size again in free space.
  it("lays the copy out for a takeover as clones of the copy's own files", async () => {
    const dir = scratchDir("infinitary-standby-lay-");
    const copy = join(dir, "copy");
    mkdirSync(join(copy, "tasks"), { recursive: true });
    writeFileSync(join(copy, "firstmate.db"), bytes);
    writeFileSync(join(copy, "tasks", "a"), bytes);
    const files = join(dir, "files");

    const paths = await layCopy(copy, files);

    expect(paths.sort()).toEqual(["firstmate.db", "tasks/a"]);
    for (const path of paths) {
      const laid = join(files, ...path.split("/"));
      expect(await unsharedBytes(laid)).toBe(0);
      expect(readFileSync(laid).equals(bytes)).toBe(true);
    }
  });
});
