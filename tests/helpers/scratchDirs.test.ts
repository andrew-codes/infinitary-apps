import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import { RUN_ROOT_ENV, readScratchFolders } from "./runScratchFolders";
import { checkoutScratchDir, removeScratchDirs } from "./scratchDirs";

// Intent: hosted Windows runs 51684320291, 51750647500, 52053774662 and
// 52069207171 timed out in pairedRecovery.test.ts while its files were flushed
// on the temp folder's disk.
it("keeps a flush-heavy test's folder on the checkout's disk, and still tracks and removes it", () => {
  const runRoot = process.env[RUN_ROOT_ENV];
  if (!runRoot) throw new Error("vitest's global setup names the run's root");
  const checkout = join(import.meta.dirname, "..", "..");

  const dir = checkoutScratchDir("flushes-");
  writeFileSync(join(dir, "kept"), "one file");

  expect(relative(checkout, dir).split(/[\\/]/).slice(0, 3)).toEqual([
    "node_modules",
    ".cache",
    "infinitary-test-scratch",
  ]);
  expect(readScratchFolders(runRoot)).toContain(realpathSync(dir));

  removeScratchDirs();
  expect(existsSync(dir)).toBe(false);
});
