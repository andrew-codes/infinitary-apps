import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join } from "node:path";
import { SCRATCH_FOLDERS_FILE } from "../../helpers/runScratchFolders.ts";

/**
 * Loaded before a fixture run, it holds that run still at one step of its
 * sweep of an ended run's root (`…-KILLED`), with open what the step itself
 * has open: `read`, the root's list of outside folders, or `clear`, a folder
 * of the root. A real sweep passes each in an instant, or as long as the root
 * is large, so a test that only starts two runs together meets it by chance.
 *
 * INFINITARY_FIXTURE_MARKS names the folder where the run marks the step
 * `reached` and where the test makes `go`.
 */
const { appendFileSync, closeSync, existsSync, openSync, readFileSync, rmSync } = fs;
const marks = process.env.INFINITARY_FIXTURE_MARKS ?? "";
const step = process.env.INFINITARY_FIXTURE_PAUSE;
const LONGEST_MS = 60_000;

function pauseWith(held: string): void {
  const open = openSync(held, "r");
  appendFileSync(join(marks, "reached"), "reached");
  const until = Date.now() + LONGEST_MS;
  while (!existsSync(join(marks, "go")) && Date.now() < until)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  closeSync(open);
}

const ended = (folder: string) => folder.endsWith("-KILLED");

if (step === "read")
  fs.readFileSync = ((path: string, ...rest: []) => {
    if (basename(String(path)) === SCRATCH_FOLDERS_FILE && ended(dirname(path))) pauseWith(path);
    return readFileSync(path, ...rest);
  }) as typeof fs.readFileSync;
if (step === "clear")
  fs.rmSync = (path, options) => {
    if (ended(String(path))) pauseWith(String(path));
    rmSync(path, options);
  };
syncBuiltinESMExports();
