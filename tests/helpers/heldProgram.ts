import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { shellWord } from "../../src/core/devices/shellWord";
import { scratchDir } from "./scratchDirs";

/**
 * Writes a program at `file` that stays running until `release`, so a test
 * can look at the app while its child is alive. `started` answers its pid.
 */
export function heldProgram(file: string): {
  started: () => Promise<number>;
  release: () => Promise<void>;
} {
  const dir = scratchDir("infinitary-held-program-");
  const started = join(dir, "started");
  const go = join(dir, "go");
  execFileSync("mkfifo", [started, go]);
  writeFileSync(file, `#!/bin/sh\necho "$$" > ${shellWord(started)}\nread go < ${shellWord(go)}\n`);
  chmodSync(file, 0o755);
  return {
    started: async () => Number(await readFile(started, "utf8")),
    release: () => writeFile(go, "\n"),
  };
}
