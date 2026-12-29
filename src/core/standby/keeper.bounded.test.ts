import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  STANDBY_FULL_ORDER,
  STANDBY_HELLO_ORDER,
  STANDBY_LACKS_ORDER,
  STANDBY_PACK_ORDER,
  type StandbyFile,
} from "@shared/standby";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { packBytes, sha256Of } from "../homeMove/packs";
import { readStandbyState, STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "./keeper";
import { FULL_PART_BYTES, fullParts } from "./stream";

// Outside issue #1061 (INF-12550): a full copy the home gave up was built
// again from nothing, each time holding the thread that answers the home.

const STREAM = "2b0f5a0e-1f63-4a35-9d5b-1c1f6a3f0c11";
type Listing = Record<string, string>;

const filesOf = (listing: Listing): StandbyFile[] =>
  Object.entries(listing).map(([path, text]) => ({
    path,
    size: Buffer.byteLength(text),
    sha256: sha256Of(Buffer.from(text)),
  }));

/** Where the home stops hearing the copy: before its files cross, after them, or after a part put in place. */
type Cut = "listed" | "crossed" | number;

/** One full copy as the home asks it, one file to a part; answers whether the copy took it, or null once cut. */
async function attempt(
  keeper: StandbyKeeper,
  listing: Listing,
  seq: number,
  cut?: Cut,
): Promise<boolean | null> {
  await keeper.answer(STANDBY_HELLO_ORDER, []);
  const files = filesOf(listing);
  const { lacks } = (await keeper.answer(STANDBY_LACKS_ORDER, [{ files }])) as { lacks: number[] };
  if (cut === "listed") return null;
  const sent = lacks.map((index) => files[index] as StandbyFile);
  if (sent.length)
    await keeper.answer(STANDBY_PACK_ORDER, [
      {
        files: sent,
        ...(await packBytes(
          Buffer.concat(sent.map(({ path }) => Buffer.from(listing[path] ?? ""))),
        )),
      },
    ]);
  if (cut === "crossed") return null;
  for (const [part, file] of files.entries()) {
    const { ok } = (await keeper.answer(STANDBY_FULL_ORDER, [
      { stream: STREAM, seq, at: seq, part, last: part === files.length - 1, files: [file] },
    ])) as { ok: boolean };
    if (!ok) return false;
    if (cut === part) return null;
  }
  return true;
}

/** Asks again after a refusal or a failure, as the home does; answers how many attempts it took. */
async function untilWhole(keeper: StandbyKeeper, listing: Listing, seq: number): Promise<number> {
  for (let tries = 1; tries <= 2; tries++)
    if (await attempt(keeper, listing, seq).catch(() => false)) return tries;
  throw new Error("the copy took no full copy in two attempts");
}

function textsUnder(dir: string, at = ""): Listing {
  const found: Listing = {};
  for (const entry of readdirSync(join(dir, at), { withFileTypes: true })) {
    const path = at ? `${at}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const inside = textsUnder(dir, path);
      if (Object.keys(inside).length) Object.assign(found, inside);
      else found[path] = "an empty folder";
    } else found[path] = readFileSync(join(dir, path), "utf8");
  }
  return found;
}

const keeperIn = (workDir: string) =>
  new StandbyKeeper({
    workDir,
    log: (line) => {
      throw new Error(line);
    },
  });

// The rule, from the issue and docs/devices.md, "A full copy": whatever a
// full copy given up before left, and whatever changed or restarted since,
// the copy put in place holds exactly the files and bytes last listed.
//
// Every pair of these records, each one a way a record differs from the
// others: the attempt given up on the first, at each of its cuts, on a
// computer with a copy or none, the app there restarted after it or not.
const RECORDS: Listing[] = [
  { "tasks/a": "one", "tasks/b": "two", "tasks/c": "three" },
  { "tasks/a": "one", "tasks/b": "two, changed", "tasks/c": "three" },
  { "tasks/a": "one", "tasks/c": "three" },
  { "tasks/a": "three", "tasks/b": "one", "tasks/new/d": "one" },
  // A file where a folder was, and a name in other letters.
  { tasks: "a file", "notes/a": "one", "notes/b": "two" },
  { "tasks/A": "one", "tasks/b": "two", "tasks/c": "three" },
];
const CUTS: Cut[] = ["listed", "crossed", 0, 1];

it("a full copy after one given up at any point holds exactly what was listed last, and keeps no blob it does not name", async () => {
  let cases = 0;
  const wrong: string[] = [];
  for (const [first, before] of RECORDS.entries())
    for (const [then, after] of RECORDS.entries())
      for (const cut of CUTS)
        for (const had of [false, true])
          for (const restarted of [false, true]) {
            cases += 1;
            const label = JSON.stringify({ first, then, cut, had, restarted });
            const workDir = scratchDir("infinitary-standby-resume-");
            let keeper = keeperIn(workDir);
            if (had) await untilWhole(keeper, RECORDS[0] as Listing, 1);
            // A path in the way of a new one may refuse the attempt; the copy there stays as it was.
            await attempt(keeper, before, 2, cut).catch(() => null);
            if (restarted) keeper = keeperIn(workDir);

            await attempt(keeper, after, 3, "listed");
            const blobs = join(workDir, STANDBY_DIR, "blobs");
            const needed = new Set(filesOf(after).map(({ sha256 }) => sha256));
            for (const name of existsSync(blobs) ? readdirSync(blobs) : [])
              if (!needed.has(name)) wrong.push(`${label}: kept a blob it does not name`);

            await untilWhole(keeper, after, 3);
            const copy = textsUnder(join(workDir, STANDBY_DIR, STANDBY_COPY));
            const expected = Object.entries(after).sort();
            if (JSON.stringify(Object.entries(copy).sort()) !== JSON.stringify(expected))
              wrong.push(`${label}: holds ${JSON.stringify(copy)}`);
            if (readStandbyState(workDir).seq !== 3) wrong.push(`${label}: is not at change 3`);
          }
  expect(wrong).toEqual([]);
  expect(cases).toBe(6 * 6 * 4 * 2 * 2);
}, 60_000);

it("a full copy asked again leaves each file the attempt before already put in place as it is", async () => {
  const workDir = scratchDir("infinitary-standby-kept-");
  const keeper = keeperIn(workDir);
  const listing = { "tasks/a": "one", "tasks/b": "two", "tasks/c": "three" };
  await attempt(keeper, listing, 1, 1);
  const changedAt = (folder: string, path: string) =>
    statSync(join(workDir, STANDBY_DIR, folder, path), { bigint: true }).ctimeNs;
  const put = changedAt("incoming", "tasks/a");

  expect(await attempt(keeper, { ...listing, "tasks/b": "two, changed" }, 2)).toBe(true);

  expect(changedAt(STANDBY_COPY, "tasks/a")).toBe(put);
  expect(textsUnder(join(workDir, STANDBY_DIR, STANDBY_COPY))).toEqual({
    ...listing,
    "tasks/b": "two, changed",
  });
});

it("a file an attempt could not replace is still let go once the record no longer names it", async () => {
  const workDir = scratchDir("infinitary-standby-refused-");
  const keeper = keeperIn(workDir);
  await attempt(keeper, { "tasks/a": "one", "tasks/b": "two", "tasks/c": "three" }, 1, 1);
  const changed = { "tasks/a": "one", "tasks/b": "two, changed", "tasks/c": "three" };
  await attempt(keeper, changed, 2, "crossed");
  renameSync(
    join(workDir, STANDBY_DIR, "blobs", sha256Of(Buffer.from("two, changed"))),
    join(workDir, "lost"),
  );
  const [a, b] = filesOf(changed) as [StandbyFile, StandbyFile];
  const order = { stream: STREAM, seq: 2, at: 2, part: 0, last: false, files: [a, b] };
  expect(await keeper.answer(STANDBY_FULL_ORDER, [order])).toEqual({ ok: false });

  const listing = { "tasks/a": "one", "tasks/c": "three" };
  await untilWhole(keeper, listing, 3);

  expect(textsUnder(join(workDir, STANDBY_DIR, STANDBY_COPY))).toEqual(listing);
});

it("the computer goes on answering between any two files a full copy puts in place, and while what it replaced is removed", async () => {
  const workDir = scratchDir("infinitary-standby-answering-");
  const keeper = keeperIn(workDir);
  const FILES = 300;
  const listing = Object.fromEntries(
    Array.from({ length: FILES }, (_, index) => [`many/${index}`, `file ${index}`]),
  );
  await attempt(keeper, listing, 1, "crossed");

  const at = join(workDir, STANDBY_DIR);
  const count = (dir: string) => {
    try {
      return readdirSync(dir).length;
    } catch {
      return 0;
    }
  };
  /** Files put in place, then files removed, as each turn of the event loop finds them. */
  const seen = { placed: [0], left: [FILES] };
  let watching = true;
  const look = () => {
    if (!watching) return;
    const placed = count(join(at, "incoming", "many"));
    if (placed) seen.placed.push(placed);
    const aside = readdirSync(at).find((name) => name.startsWith("going-"));
    if (aside) seen.left.push(count(join(at, aside)));
    setImmediate(look);
  };
  setImmediate(look);
  await keeper.answer(STANDBY_FULL_ORDER, [
    { stream: STREAM, seq: 1, at: 1, part: 0, last: true, files: filesOf(listing) },
  ]);
  await expect.poll(() => readdirSync(at).sort()).toEqual([STANDBY_COPY, "state.json"]);
  watching = false;

  const most = (counts: number[]) =>
    Math.max(...counts.slice(1).map((next, index) => Math.abs(next - (counts[index] as number))));
  expect(seen.placed.at(-1)).toBeGreaterThan(FILES - 3);
  expect(most(seen.placed)).toBeLessThanOrEqual(2);
  expect(seen.left.at(-1)).toBeLessThan(3);
  expect(most(seen.left)).toBeLessThanOrEqual(2);
});

it("a folder a stop left on its way out is removed at the next start", async () => {
  const workDir = scratchDir("infinitary-standby-left-");
  const listing = { "tasks/a": "one" };
  await untilWhole(keeperIn(workDir), listing, 1);
  const at = join(workDir, STANDBY_DIR);
  mkdirSync(join(at, "blobs", "deep"), { recursive: true });
  writeFileSync(join(at, "blobs", "deep", "x"), "x");
  renameSync(join(at, "blobs"), join(at, "going-0"));

  keeperIn(workDir);

  await expect.poll(() => readdirSync(at).sort()).toEqual([STANDBY_COPY, "state.json"]);
  expect(textsUnder(join(at, STANDBY_COPY))).toEqual(listing);
});

it("an order of a full copy names at most a gigabyte, but for one larger file, and every file once in order", () => {
  const GIB = 1024 ** 3;
  expect(FULL_PART_BYTES).toBe(GIB);
  const sizes = [GIB / 2, GIB / 2, 1, 3 * GIB, 0, 5];
  expect(fullParts(sizes.map((size) => ({ size }))).map((part) => part.map((f) => f.size))).toEqual(
    [[GIB / 2, GIB / 2], [1], [3 * GIB], [0, 5]],
  );
  const small = Array.from({ length: 4097 }, () => ({ size: 1 }));
  expect(fullParts(small).map((part) => part.length)).toEqual([4096, 1]);
  expect(fullParts([])).toEqual([[]]);
});
