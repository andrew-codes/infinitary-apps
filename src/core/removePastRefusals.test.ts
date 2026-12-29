import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { giveToAnother, takeBack } from "../../tests/helpers/anothersFolders";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { removePastRefusals, removeUnlocking } from "./removePastRefusals";

/**
 * INF-18864: a purge deletes everything beside a folder that refuses removal
 * and answers what refused. Node's recursive `rm` answers at the first refusal
 * with its other deletes still running, so one took the file written next.
 *
 * Rule: once it answers, a file is left only in a folder that refuses, a
 * folder only where its own parent refuses or it still holds something, and
 * the answer names every folder that refused.
 *
 * A bounded check: every set of a kept folder's seven folders, three deep,
 * each read-only as a changed permission leaves it.
 */
const FOLDERS = ["", "cards", "evidence", "evidence/rounds", "scratch", "scratch/a", "scratch/a/b"];
const SETS = Array.from({ length: 2 ** FOLDERS.length }, (_, set) =>
  FOLDERS.filter((_, place) => set & (1 << place)),
);

const parentOf = (folder: string) => (dirname(folder) === "." ? "" : dirname(folder));

it("deletes past every set of folders that refuse, and has nothing left to do once it answers", async () => {
  const root = join(scratchDir("infinitary-past-refusals-"), "HUL-1");
  const at = (folder: string) => join(root, folder);
  for (const refusing of SETS) {
    for (const folder of FOLDERS) {
      mkdirSync(at(folder), { recursive: true });
      writeFileSync(join(at(folder), "build.log"), "48 rivets\n");
    }
    for (const folder of refusing) chmodSync(at(folder), 0o500);
    const refusals = await removePastRefusals(root);
    const files = FOLDERS.filter((folder) => existsSync(join(at(folder), "build.log")));
    const folders = FOLDERS.filter((folder) => existsSync(at(folder)));
    for (const folder of refusing) chmodSync(at(folder), 0o700);

    const stays = (folder: string): boolean =>
      refusing.includes(folder) ||
      (folder !== "" && refusing.includes(parentOf(folder))) ||
      FOLDERS.some((inner) => inner !== "" && parentOf(inner) === folder && stays(inner));
    const words = refusing.join(", ");
    expect(files, words).toEqual(refusing);
    expect(folders, words).toEqual(FOLDERS.filter(stays));
    const said = refusals.map((refusal) => (refusal as Error).message);
    expect(
      FOLDERS.filter((folder) => said.some((m) => m.includes(join(at(folder), "build.log")))),
      words,
    ).toEqual(refusing);
  }
  expect(await removePastRefusals(root)).toEqual([]);
  expect(existsSync(root)).toBe(false);
  expect(await removePastRefusals(root)).toEqual([]);
});

/**
 * INF-18986: a folder left read-only in a task's working copy or files, as Go
 * leaves its module cache, goes with the rest.
 *
 * Rule: once it answers, a file is left only in a folder another account owns,
 * the answer names each of those, and nothing outside the tree changed: neither
 * the store's copy of a file the tree shares by hard link nor the folder a link
 * leads to.
 *
 * A bounded check: every way five folders, three deep, can each be writable,
 * read-only or another account's.
 */
const COPY = ["", "evidence", "evidence/rounds", "modules", "modules/rivet@v1.2.0"];
const STATES = ["writable", "read-only", "another's"] as const;
const COPIES = Array.from(
  { length: STATES.length ** COPY.length },
  (_, copy) =>
    new Map(COPY.map((folder, place) => [folder, STATES[Math.floor(copy / 3 ** place) % 3]])),
);

it("deletes every read-only folder of the person's own, and names each folder of another account's", async () => {
  const scratch = scratchDir("infinitary-unlocking-");
  const store = join(scratch, "store");
  mkdirSync(store);
  writeFileSync(join(store, "rivet.js"), "module.exports = 48;\n", { mode: 0o444 });
  chmodSync(store, 0o555);
  onTestFinished(() => chmodSync(store, 0o755));
  const root = join(scratch, "copy");
  const at = (folder: string) => join(root, folder);
  for (const states of COPIES) {
    for (const folder of COPY) {
      mkdirSync(at(folder), { recursive: true });
      linkSync(join(store, "rivet.js"), join(at(folder), "rivet.js"));
      symlinkSync(store, join(at(folder), "store"));
    }
    const anothers = COPY.filter((folder) => states.get(folder) === "another's");
    for (const folder of COPY.filter((name) => states.get(name) === "read-only"))
      chmodSync(at(folder), 0o555);
    for (const folder of anothers) giveToAnother(at(folder));
    const refusals = await removeUnlocking(root);
    const files = COPY.filter((folder) => existsSync(join(at(folder), "rivet.js")));
    takeBack(scratch);

    const words = [...states].map(([folder, state]) => `${folder || "copy"} ${state}`).join(", ");
    expect(files, words).toEqual(anothers);
    const said = refusals.map((refusal) => (refusal as Error).message);
    expect(
      COPY.filter((folder) => said.some((m) => m.includes(join(at(folder), "rivet.js")))),
      words,
    ).toEqual(anothers);
    // Taken back, what stayed goes too.
    expect(await removeUnlocking(root), words).toEqual([]);
    expect(existsSync(root), words).toBe(false);
  }
  expect(statSync(store).mode & 0o777).toBe(0o555);
  expect(statSync(join(store, "rivet.js")).mode & 0o777).toBe(0o444);
  expect(readFileSync(join(store, "rivet.js"), "utf8")).toBe("module.exports = 48;\n");
});
