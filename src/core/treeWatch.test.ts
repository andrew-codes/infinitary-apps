import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import type { FolderWatcher } from "./folderWatch";
import { watchTree } from "./treeWatch";

/**
 * The personal workspace's and personal runbooks' watches: on a Linux home,
 * removing a folder of 24,000 entries from the workspace held the main
 * thread for 12 s, since Node's recursive watch there tracks every entry
 * and goes over all of them for each one removed.
 */

const open: FolderWatcher[] = [];
afterEach(() => {
  for (const watcher of open.splice(0)) watcher.close();
});

type Heard = { names: Set<string>; anything: number; errors: string[] };

function watched(dir: string, apart?: boolean): Heard {
  const heard: Heard = { names: new Set(), anything: 0, errors: [] };
  const watcher = watchTree(
    dir,
    (abs) => {
      heard.anything += 1;
      if (abs !== null) heard.names.add(abs);
    },
    apart === undefined ? {} : { apart },
  );
  watcher.on("error", (error) => heard.errors.push(String(error)));
  open.push(watcher);
  return heard;
}

/** Writes a file until the watch names it: a watch on a Mac, or a thread starting, may name nothing for its first moments. */
function heardWrite(heard: Heard, abs: string): Promise<void> {
  return vi.waitFor(
    () => {
      if (heard.names.has(abs)) return;
      writeFileSync(abs, `${Date.now()}\n`);
      throw new Error(`timed out waiting for ${abs}`);
    },
    { interval: 50, timeout: 10_000 },
  );
}

describe.each([
  ["on the calling thread", false],
  ["on a thread of its own", true],
])("a tree watch %s", (_way, apart) => {
  it("names a change at any depth and nothing inside node_modules or .git", async () => {
    const dir = scratchDir("infinitary-tree-watch-");
    mkdirSync(join(dir, "panel", "src"), { recursive: true });
    const heard = watched(dir, apart);
    await heardWrite(heard, join(dir, "panel", "first.txt"));

    for (const skipped of [
      ["node_modules", "left-pad"],
      ["panel", "node_modules", "@scope", "pkg"],
      [".git", "objects", "ab"],
      ["panel", ".git", "refs"],
    ]) {
      mkdirSync(join(dir, ...skipped), { recursive: true });
      for (let index = 0; index < 20; index++)
        writeFileSync(join(dir, ...skipped, `file-${index}.js`), "");
    }
    // Written after the rest, so the watch named whatever it would of them first.
    await heardWrite(heard, join(dir, "panel", "src", "panel.tsx"));

    const inSkipped = [...heard.names]
      .map((abs) => relative(dir, abs).split(sep))
      .filter((parts) => parts.includes("node_modules") || parts.includes(".git"));
    expect(inSkipped).toEqual([]);
    expect(heard.errors).toEqual([]);
  });

  it("says when the folder is not there", async () => {
    const dir = join(scratchDir("infinitary-tree-watch-"), "missing");
    if (!apart) {
      expect(() => watchTree(dir, () => {}, { apart })).toThrow(/ENOENT/);
      return;
    }
    const heard = watched(dir, apart);
    await vi.waitFor(() => expect(heard.errors.join("\n")).toMatch(/ENOENT/));
  });
});

describe.runIf(process.platform === "linux")("a tree watch on Linux", () => {
  it("keeps the main thread's turns while a folder of 20,000 entries is removed", async () => {
    const dir = scratchDir("infinitary-tree-watch-");
    const big = join(dir, "big");
    for (let folder = 0; folder < 200; folder++) {
      mkdirSync(join(big, `pkg-${folder}`, "lib"), { recursive: true });
      for (let file = 0; file < 99; file++)
        writeFileSync(join(big, `pkg-${folder}`, "lib", `module-${file}.js`), "");
    }
    // The default, as the workspace and runbooks watches open it.
    const heard = watched(dir);
    await heardWrite(heard, join(dir, "first.txt"));

    let last = performance.now();
    let longest = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 10);
    try {
      const before = heard.anything;
      await rm(big, { recursive: true });
      await vi.waitFor(() => expect(heard.anything).toBeGreaterThan(before), { timeout: 10_000 });
      // Node's watch goes over its list for seconds after the removal is first named.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    } finally {
      clearInterval(tick);
    }
    expect(longest).toBeLessThan(1_000);
    expect(heard.errors).toEqual([]);
  }, 60_000);
});
