import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handOver, MOVE, reading, world } from "../../../tests/helpers/workTakeoverWorld";
import { git } from "../workspace/git";
import { madeSinceOf } from "./handOver";
import { undoHandOver } from "./handOverJournal";

/**
 * INF-18723: Git for Windows hides a working copy's `.git` file, and Windows
 * refuses a plain write to a hidden file, so a hand-over there could neither
 * re-link a copy nor put its link back. Runs on real Windows only
 * (.github/windows-tests/hand-over-copies.yml): no other system hides the
 * file, and workTakeover.test.ts hands copies over everywhere else.
 */

// Real git throughout, and a Windows git starts several times slower than a Mac's.
const TIMEOUT_MS = 120_000;

/** The folders the project's git lists as its own, in one spelling: Windows' temporary folder has a short name too. */
async function listed(project: string): Promise<string[]> {
  const list = await git(project, ["worktree", "list", "--porcelain"]);
  return [...list.matchAll(/^worktree (.+)$/gm)].map(([, path]) => spelledOnce(path as string));
}

const spelledOnce = (path: string) => realpathSync.native(path);

describe.runIf(process.platform === "win32")("a working copy handed over on Windows", () => {
  it(
    "is re-linked where it is, and the project's git lists it there",
    async () => {
      const at = await world();
      const before = await reading(at.copy);

      const { result, lines } = await handOver(at);

      expect(result.tasks, lines.join("\n")).toEqual([{ id: "t1", copy: "linked" }]);
      expect(await reading(at.copy)).toEqual(before);
      expect(await listed(at.project)).toEqual([at.project, at.copy].map(spelledOnce));
    },
    TIMEOUT_MS,
  );

  it(
    "has its .git file put back by an undo",
    async () => {
      const at = await world();
      const before = await reading(at.copy);
      const link = readFileSync(join(at.copy, ".git"), "utf8");
      const { journal } = await handOver(at);
      const lines: string[] = [];

      const left = undoHandOver(journal.steps, madeSinceOf(at.homeData, MOVE), (line) =>
        lines.push(line),
      );

      expect(left, lines.join("\n")).toEqual([]);
      expect(readFileSync(join(at.copy, ".git"), "utf8")).toBe(link);
      expect(await reading(at.copy)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});
