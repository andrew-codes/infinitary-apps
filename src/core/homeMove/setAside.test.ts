import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { SET_ASIDE_ORDER, setAsideOrders } from "@shared/setAside";
import { describe, expect, it, vi } from "vitest";
import { listing } from "../../../tests/helpers/leftComputer";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { rewriteSetAsideRecord } from "../storage/setAsideRecordWords";
import { MOVED_AWAY_DIR } from "./record";
import { SetAsideFolders, setAsideOnWork } from "./setAside";

/**
 * INF-17241's goal: the person can free what a settled move or join set
 * aside (docs/devices.md, "What a move set aside"). When a folder may go and
 * what of it stays are `setAside.bounded.test.ts`'s; this file holds what is
 * listed, and that a removal takes one folder and answers orders.
 */

const JOINED = "joined-1797280290473";
const TOOK_OVER = "move-2";
const MIB = 1024 * 1024;

function put(path: string, value: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

/** A first mate's computer after a join and a takeover of its own, each with a folder set aside. */
function computer() {
  const homeData = join(realpathSync(scratchDir("infinitary-set-aside-")), "userData");
  const away = join(homeData, MOVED_AWAY_DIR);
  // What the first mate living here uses, which no removal may touch.
  put(join(homeData, "firstmate.db"), "SQLite format 3\0");
  put(join(homeData, "crewmates", "t1", "evidence", "after.png"), "png bytes");
  put(join(homeData, "work", "installed.json"), "{}");
  return { homeData, away };
}

function foldersOf(homeData: string) {
  return new SetAsideFolders({
    homeData,
    trashDir: join(homeData, "worktree-trash"),
    deleteInBackground: async (dir) => {
      rmSync(dir, { recursive: true, force: true });
      return [];
    },
    takeOver: () => null,
    homeKey: () => null,
  });
}

describe("the folders moves set aside on a computer", () => {
  it("lists each with its size and whether it holds a first mate's record, newest first", async () => {
    const { homeData, away } = computer();
    put(join(away, TOOK_OVER, "firstmate.db"), "SQLite format 3\0");
    // The order is told by each folder's own time, so the second is made in a later millisecond.
    const first = statSync(join(away, TOOK_OVER)).birthtimeMs;
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(Math.ceil(first)));
    const files = Buffer.alloc(3 * MIB, "x");
    put(join(away, JOINED, "handed-over", "crewmates", "t1", "sessions", "conv.jsonl"), files);
    // Not a move's folder, such as what a file manager leaves.
    put(join(away, ".DS_Store"), "x");

    const listed = await foldersOf(homeData).list();

    expect(listed.map(({ move, record, needed }) => [move, record, needed])).toEqual([
      [JOINED, false, false],
      [TOOK_OVER, true, false],
    ]);
    // What the disk gives the files is at least their bytes, and a folder's own blocks add little.
    expect(listed[0]?.bytes).toBeGreaterThanOrEqual(3 * MIB);
    expect(listed[0]?.bytes).toBeLessThan(4 * MIB);
    expect(setAsideOrders[SET_ASIDE_ORDER].response.parse({ folders: listed }).folders).toEqual(
      listed,
    );
  });

  it("removes one folder and nothing beside it", async () => {
    const { homeData, away } = computer();
    put(join(away, JOINED, "handed-over", "crewmates", "t1", "notes.md"), "old notes");
    put(join(away, TOOK_OVER, "firstmate.db"), "SQLite format 3\0");
    const rest = listing(homeData).filter((line) => !line.includes(JOINED));

    await foldersOf(homeData).remove(JOINED);

    expect(listing(homeData).filter((line) => !line.startsWith("worktree-trash"))).toEqual(rest);
    expect(readdirSync(join(homeData, "worktree-trash"))).toEqual([]);
  });

  // The pass over words from outside finds a record's database and then opens it, and a removal
  // can come between the two (`SetAsideWords`). Files a person kept leave the folder standing.
  it("stays removed when a clean-up had just found its record", async () => {
    const { homeData, away } = computer();
    const database = join(away, TOOK_OVER, "firstmate.db");
    put(database, "SQLite format 3\0");
    put(join(away, TOOK_OVER, "work", "kept-files", "t1", "report.csv"), "kept");
    const folders = foldersOf(homeData);

    await folders.remove(TOOK_OVER);
    await expect(
      rewriteSetAsideRecord(database, { due: () => false, note: () => "" }),
    ).rejects.toThrow("unable to open database file");

    expect(await folders.list()).toEqual([]);
  });

  it("refuses a name that is not a move's folder", async () => {
    const { homeData } = computer();
    const before = listing(homeData);
    for (const name of ["..", "../work", ".", "a/b", ""])
      await expect(foldersOf(homeData).remove(name)).rejects.toThrow();
    expect(listing(homeData)).toEqual(before);
  });
});

describe("a computer that runs work, asked what moves set aside there", () => {
  it("answers none where a first mate lives, or from a work folder that is not the app's own", async () => {
    const { homeData, away } = computer();
    put(join(away, JOINED, "work", "notes.md"), "old notes");
    const ask = (dataDir: string) =>
      setAsideOnWork({
        dataDir,
        homeKey: "home-key",
        deleteInBackground: async () => [],
        log: () => {},
      })([{ remove: JOINED }]);

    expect(await ask(join(homeData, "work"))).toEqual({ folders: [] });
    rmSync(join(homeData, "firstmate.db"));
    expect(await ask(join(homeData, "elsewhere"))).toEqual({ folders: [] });
    expect(existsSync(join(away, JOINED, "work", "notes.md"))).toBe(true);

    expect(await ask(join(homeData, "work"))).toEqual({ folders: [] });
    expect(existsSync(join(away, JOINED))).toBe(false);
  });

  it("deletes at its start what a removal cut short left, and leaves other retired folders to their owner", async () => {
    const { homeData } = computer();
    const trash = join(homeData, "work", "worktree-trash");
    put(join(trash, "set-aside-1a2b3c4d", "0", "notes.md"), "old notes");
    put(join(trash, "t1-5e6f7a8b", "README.md"), "a working copy");
    const deleted: string[] = [];

    setAsideOnWork({
      dataDir: join(homeData, "work"),
      homeKey: "home-key",
      deleteInBackground: async (dir) => {
        deleted.push(dir);
        return [];
      },
      log: () => {},
    });

    await vi.waitFor(() => expect(deleted).toEqual([join(trash, "set-aside-1a2b3c4d")]));
  });
});
