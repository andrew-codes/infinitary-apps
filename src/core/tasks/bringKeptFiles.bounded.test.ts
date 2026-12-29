import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HandOverJournal, type HandOverStep, undoHandOver } from "../homeMove/handOverJournal";
import { removeUnlocking } from "../removePastRefusals";
import { bringKeptFiles, type KeptEntry, readKeptIndex } from "./keptFilesFolder";
import { KeptFilesStore } from "./keptFilesStore";

/**
 * INF-17255's goal: after a computer's own work is handed to a first mate
 * that arrives or joins there, the working files the person chose to keep
 * stay listed and removable in Settings. Bounded check of the rule, over
 * every combination of what the two folders hold and every step a bring can
 * stop at:
 *
 * All that was kept on the computer is in the first mate's own Kept working
 * files folder, listed with the close and the time it was kept it had, so
 * what a Remove or the chosen time ends is what it would have ended before;
 * nothing the first mate already kept is lost or changed; one taken back
 * leaves both folders as they were; and one cut short ends the same when it
 * is brought again.
 */

const TIMEOUT_MS = 60_000;
/** The home's clock when the person pressed Remove: after all the first mate kept, before all the computer did. */
const REMOVED_AT = 5_000;
/** Task keys, one the shape an earlier bring gives a second folder of one task, and a folder of the person's own. */
const LISTED = ["INF-7", "INF-7-2"];
const OWN = "My notes";
const HOLDS = [[]] as string[][];
for (const name of [...LISTED, OWN]) HOLDS.push(...HOLDS.map((held) => [...held, name]));
/** How an index can stand: whole, whole beside a next one a stop left half written, cut short itself, or gone. */
const INDEXES = ["whole", "one half written beside it", "cut short", "missing"] as const;
type Index = (typeof INDEXES)[number];
/** Each way one side's index can stand beside a whole one, computer's first: neither side's is read through the other's. */
const INDEX_PAIRS: readonly (readonly [Index, Index])[] = [
  ...INDEXES.map((index) => [index, "whole"] as const),
  ...INDEXES.slice(1).map((index) => ["whole", index] as const),
];
type Side = "home" | "computer";
/** Where a side keeps `name`: the person's own folder differs only in case, which a Mac or Windows takes for one. */
const folderOf = (side: Side, name: string) =>
  side === "home" && name === OWN ? name.toLowerCase() : name;

/** What one side keeps under `name`: its words name the side, so a mix-up shows, and each side's times are its own. */
function thing(side: Side, name: string): { words: string; entry?: KeptEntry } {
  const words = `${name} of the ${side}`;
  if (name === OWN) return { words };
  const at = (side === "home" ? 1_000 : 6_000) + LISTED.indexOf(name) * 100;
  return {
    words,
    entry: { taskId: `task-${name}`, key: name, closedAt: at, keptAt: at + 10, bytes: at + 20 },
  };
}

function lay(dir: string, side: Side, held: readonly string[], index: Index): void {
  mkdirSync(dir, { recursive: true });
  const entries: KeptEntry[] = [];
  for (const name of held) {
    const { words, entry } = thing(side, name);
    mkdirSync(join(dir, folderOf(side, name)));
    writeFileSync(join(dir, folderOf(side, name), "report.md"), words);
    if (!entry) continue;
    writeFileSync(join(dir, name, ".kept.json"), JSON.stringify(entry));
    entries.push(entry);
  }
  const text = JSON.stringify({ entries });
  if (index !== "missing")
    writeFileSync(join(dir, "index.json"), index === "cut short" ? text.slice(0, -3) : text);
  if (index === "one half written beside it") writeFileSync(join(dir, "index.json.next"), '{"ent');
}

/** Every kept thing in `dir` by its words, with what its folder's place lists for it. */
function keptIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const entries = readKeptIndex(dir);
  return readdirSync(dir, { withFileTypes: true })
    .filter((each) => each.isDirectory())
    .map(({ name }) => {
      const entry = entries.get(name);
      const own = join(dir, name, ".kept.json");
      // The folder's own entry stands in for a lost index, so it says the same.
      expect(existsSync(own) ? JSON.parse(readFileSync(own, "utf8")) : undefined).toEqual(entry);
      return line(readFileSync(join(dir, name, "report.md"), "utf8"), entry);
    })
    .sort();
}

const line = (words: string, entry: KeptEntry | undefined) =>
  `${words}: ${entry ? `${entry.taskId} ${entry.closedAt} ${entry.keptAt} ${entry.bytes}` : "unlisted"}`;

const linesOf = (side: Side, held: readonly string[]) =>
  held.map((name) => {
    const { words, entry } = thing(side, name);
    return line(words, entry);
  });

/** Every file under `dir` with its words, as an undo must leave them. */
function files(dir: string): string[] {
  if (!existsSync(dir)) return ["not there"];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((each) => {
      const path = join(each.parentPath, each.name);
      return each.isDirectory() ? `${path}/` : `${path}: ${readFileSync(path, "utf8")}`;
    })
    .sort();
}

function folders() {
  const root = scratchDir("infinitary-bring-kept-");
  const at = {
    computer: join(root, "work", "kept-files"),
    home: join(root, "kept-files"),
    spent: join(root, "moved-away", "move-1", "handed-over", "kept-files"),
  };
  return {
    ...at,
    before: () => [files(at.computer), files(at.home)],
    clear: () => {
      for (const name of readdirSync(root)) rmSync(join(root, name), { recursive: true });
    },
    /** Brings the computer's folder in, answering its steps; stopped before step `cutAt`, as the app ending there. */
    bring: (cutAt?: number): HandOverStep[] => {
      const cut = new Error("ended here");
      const journal = new HandOverJournal(
        [],
        () => {},
        join(root, "made-since"),
        (index) => {
          if (index === cutAt) throw cut;
        },
      );
      try {
        bringKeptFiles(at.computer, at.home, at.spent, journal);
      } catch (caught) {
        if (caught !== cut) throw caught;
      }
      return journal.steps;
    },
    takeBack: (steps: readonly HandOverStep[]) =>
      expect(undoHandOver(steps, join(root, "made-since"), () => {})).toEqual([]),
    store: () => new KeptFilesStore(at.home, join(root, "worktree-trash"), removeUnlocking),
  };
}

describe("a computer's kept working files brought to the first mate living there", () => {
  it(
    "stay listed with their own times beside the first mate's, whatever each folder and index holds",
    async () => {
      const at = folders();
      let cases = 0;
      for (const computer of HOLDS)
        for (const home of HOLDS)
          for (const [index, homeIndex] of INDEX_PAIRS) {
            const says = `computer ${computer} (${index}), home ${home} (${homeIndex})`;
            lay(at.computer, "computer", computer, index);
            lay(at.home, "home", home, homeIndex);
            at.bring();

            const own = linesOf("home", home);
            const brought = linesOf("computer", computer);
            expect([says, keptIn(at.home)]).toEqual([says, [...own, ...brought].sort()]);
            // What the first mate already kept is where it was, and nothing stays behind to be set aside.
            for (const name of home)
              expect(readFileSync(join(at.home, folderOf("home", name), "report.md"), "utf8")).toBe(
                thing("home", name).words,
              );
            const lower = readdirSync(at.home).map((name) => name.toLowerCase());
            expect([says, lower.length]).toEqual([says, new Set(lower).size]);
            expect([says, readdirSync(at.computer)]).toEqual([says, []]);

            // A Remove pressed before the computer kept its files ends the first mate's and leaves those.
            const store = at.store();
            await store.pass([{ closedBy: null, keptBy: REMOVED_AT }]);
            const stays = [...own.filter((each) => each.endsWith("unlisted")), ...brought].sort();
            expect([says, keptIn(at.home)]).toEqual([says, stays]);
            // The next one, or the chosen time, ends them too.
            await store.pass([{ closedBy: 10_000 }]);
            expect([says, keptIn(at.home)]).toEqual([
              says,
              stays.filter((each) => each.endsWith("unlisted")),
            ]);
            at.clear();
            cases += 1;
          }
      expect(cases).toBe(8 * 8 * 7);
    },
    TIMEOUT_MS,
  );

  it(
    "are given back whole, or come the same when brought again, stopped at any step",
    () => {
      const at = folders();
      let stops = 0;
      for (const computer of HOLDS)
        for (const home of HOLDS)
          for (const [index, homeIndex] of INDEX_PAIRS) {
            // A first mate that never kept a file has no folder yet, so no index either.
            if (home.length === 0 && homeIndex !== "whole") continue;
            const place = () => {
              at.clear();
              lay(at.computer, "computer", computer, index);
              if (home.length > 0) lay(at.home, "home", home, homeIndex);
            };
            place();
            const before = at.before();
            const steps = at.bring().length;
            const after = [...linesOf("home", home), ...linesOf("computer", computer)].sort();
            for (let cutAt = 0; cutAt < steps; cutAt++) {
              const says = `computer ${computer} (${index}), home ${home} (${homeIndex}), stopped at ${cutAt}`;
              place();
              at.takeBack(at.bring(cutAt));
              expect([says, at.before()]).toEqual([says, before]);
              at.bring(cutAt);
              at.bring();
              expect([says, keptIn(at.home)]).toEqual([says, after]);
              expect([says, readdirSync(at.computer)]).toEqual([says, []]);
              stops += 1;
            }
          }
      expect(stops).toBeGreaterThan(8 * 8 * 4);
    },
    TIMEOUT_MS,
  );
});
