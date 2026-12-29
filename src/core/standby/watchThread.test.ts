import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SKIPPED_IN_TASK } from "../homeMove/record";
import { type WatchHeard, type WatchPlace, WatchThread, watchHere } from "./watchThread";

/**
 * Outside issue #1697: a Linux home's watch on its tasks' folders held the
 * main thread for minutes when a task's temporary folder full of packages
 * was removed, since Node's recursive watch there tracks every entry it
 * finds. The watch skips what the record skips, on every system, and on
 * a thread of its own it still names what changed.
 */

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

type Opened = { heard: Set<string>; lost: number; failed: string[] };

/** A tasks' folder shaped as a home's: a task's evidence beside its temporary and move folders. */
function tasksFolder(): string {
  const crewmates = join(scratchDir("infinitary-watch-thread-"), "crewmates");
  for (const folder of ["evidence", "temp", "move"])
    mkdirSync(join(crewmates, "t1", folder), { recursive: true });
  return crewmates;
}

const ways: [string, (places: WatchPlace[], opened: Opened) => () => void][] = [
  [
    "on the main thread",
    (places, opened) => watchHere(places, [...SKIPPED_IN_TASK], heardInto(opened)),
  ],
  [
    "on a thread of its own",
    (places, opened) => {
      const thread = new WatchThread(places, [...SKIPPED_IN_TASK], heardInto(opened), (why) =>
        opened.failed.push(why),
      );
      return () => thread.close();
    },
  ],
];

function heardInto(opened: Opened): WatchHeard {
  return {
    touched: (paths) => {
      for (const path of paths) opened.heard.add(path);
    },
    lost: () => {
      opened.lost += 1;
    },
    failed: (dir, why) => opened.failed.push(`${dir}: ${why}`),
  };
}

/** Writes a file until the watch names it: a watch on a Mac may name nothing for its first moments. */
function heardWrite(opened: Opened, abs: string): Promise<void> {
  const write = () => {
    if (opened.heard.has(abs)) return;
    writeFileSync(abs, `${Date.now()}\n`);
    throw new Error(`timed out waiting for ${abs}`);
  };
  return vi.waitFor(write, { interval: 50 });
}

describe.each(ways)("the watch on tasks' folders %s", (_way, open) => {
  it("names a task's evidence, even a folder named temp inside it, and nothing in its temporary or move folder", async () => {
    const crewmates = tasksFolder();
    const opened: Opened = { heard: new Set(), lost: 0, failed: [] };
    closing.push(open([{ dir: crewmates, recursive: true, inTasks: true }], opened));
    await heardWrite(opened, join(crewmates, "t1", "evidence", "first.log"));

    for (let index = 0; index < 50; index++) {
      writeFileSync(join(crewmates, "t1", "temp", `scratch-${index}.txt`), "this computer's only");
      writeFileSync(join(crewmates, "t1", "move", `pack-${index}.bin`), "this computer's only");
    }
    mkdirSync(join(crewmates, "t1", "temp", "node_modules", "left-pad"), { recursive: true });
    writeFileSync(join(crewmates, "t1", "temp", "node_modules", "left-pad", "index.js"), "");
    rmSync(join(crewmates, "t1", "move"), { recursive: true });
    mkdirSync(join(crewmates, "t1", "evidence", "temp"), { recursive: true });
    // Written after the rest, so the watch named whatever it would of them first.
    await heardWrite(opened, join(crewmates, "t1", "evidence", "temp", "kept.txt"));

    const inTask = [...opened.heard]
      .map((path) => relative(crewmates, path).split(sep))
      .filter((parts) => parts[1] === "temp" || parts[1] === "move");
    expect(inTask).toEqual([]);
    expect(opened.failed).toEqual([]);
  });

  it("names every file of a large kept folder removed at once, itself or by a folder that held it", async () => {
    const crewmates = tasksFolder();
    const packages = join(crewmates, "t1", "evidence", "packages");
    const scopes: string[] = [];
    const files: string[] = [];
    for (let scope = 0; scope < 10; scope++) {
      scopes.push(join(packages, `@scope-${scope}`));
      for (let file = 0; file < 300; file++) {
        const lib = join(packages, `@scope-${scope}`, `pkg-${file % 3}`, "lib");
        if (file < 3) mkdirSync(lib, { recursive: true });
        files.push(join(lib, `module-${file}.js`));
        writeFileSync(join(lib, `module-${file}.js`), "module.exports = {};\n");
      }
    }
    const opened: Opened = { heard: new Set(), lost: 0, failed: [] };
    closing.push(open([{ dir: crewmates, recursive: true, inTasks: true }], opened));
    await heardWrite(opened, join(crewmates, "t1", "evidence", "first.log"));
    // A Mac may name the last files made as the watch opens; only what is named from here on is the removal's.
    opened.heard.clear();

    // macOS keeps about 620 changes for a watch whose process waits for a processor and drops the
    // rest, and Node says nothing of it, so there 300 files go at once, the next once those are
    // named. Linux keeps 16,384, so there the whole folder goes at once.
    for (const removed of process.platform === "darwin" ? scopes : [packages]) {
      rmSync(removed, { recursive: true });
      // A file is named by itself or by a removed folder that held it: the stream follows a folder through what it held.
      const named = (abs: string) => {
        for (let at = abs; at.startsWith(removed); at = dirname(at))
          if (opened.heard.has(at)) return true;
        return false;
      };
      const unnamed = () => files.filter((abs) => abs.startsWith(removed) && !named(abs));
      await vi.waitFor(() => expect(unnamed()).toHaveLength(0), { interval: 10 });
    }
    expect(opened.failed).toEqual([]);
  });
});
