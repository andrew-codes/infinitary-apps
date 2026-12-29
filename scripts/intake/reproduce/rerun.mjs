/**
 * Runs a reproduction again on a fresh machine with no model and no sign-in, and records whether it
 * saw the failure the agent named (docs/outside-intake.md, "Reproduced on GitHub").
 */

import { spawn } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { tokenShapes } from "../shadow/token-shape.mjs";

/** run.mjs's own exit for "the failure happened": no crash, missing module or time cap gives it. */
export const SEEN_EXIT = 10;
export const RERUN_TIMEOUT_MS = 12 * 60_000;
const MAX_FILES = 20;
const MAX_BYTES = 400_000;

/** Why a reproduction's folder is not run, or null. */
export function folderProblem(folder) {
  if (!existsSync(join(folder, "run.mjs"))) return "it has no run.mjs";
  const files = readdirSync(folder, { recursive: true }).map((name) => join(folder, String(name)));
  const stats = files.map((file) => lstatSync(file));
  if (stats.some((stat) => stat.isSymbolicLink())) return "it holds a link to another file";
  const plain = files.filter((_, i) => stats[i].isFile());
  if (plain.length > MAX_FILES) return `it holds more than ${MAX_FILES} files`;
  if (stats.filter((stat) => stat.isFile()).reduce((sum, stat) => sum + stat.size, 0) > MAX_BYTES) return `it is larger than ${MAX_BYTES} bytes`;
  if (plain.some((file) => tokenShapes(readFileSync(file, "utf8")).length)) return "a file holds a token shape";
  return null;
}

/** Whether a finished rerun saw the failure: its own exit, and the line the agent named, both. */
export function sawFailure({ code, output, failureLine }) {
  return code === SEEN_EXIT && typeof failureLine === "string" && failureLine.trim() !== "" && output.includes(failureLine);
}

/** Runs `folder`'s run.mjs from `app`, keeping the end of what it printed. */
export function rerun({ folder, app, env = process.env, timeout = RERUN_TIMEOUT_MS }) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(folder, "run.mjs")], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (chunk) => (output = (output + chunk).slice(-1_000_000));
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.on("error", fail);
    child.on("exit", (code) => {
      clearTimeout(timer);
      // A program the script left behind can hold the pipes open; the exit alone settles the run.
      setTimeout(() => done({ code, output }), 500);
    });
  });
}

async function main() {
  const { values } = parseArgs({ options: { result: { type: "string" }, folder: { type: "string" }, app: { type: "string" }, out: { type: "string" } } });
  const { answer } = JSON.parse(readFileSync(values.result, "utf8"));
  const folder = resolve(values.folder);
  const problem = folderProblem(folder);
  const ran = problem ? null : await rerun({ folder, app: resolve(values.app) });
  const record = { ran: Boolean(ran), problem, exitCode: ran?.code ?? null, sawFailure: ran ? sawFailure({ ...ran, failureLine: answer?.failureLine }) : false };
  writeFileSync(values.out, `${JSON.stringify(record, null, 2)}\n`);
  console.log(record.sawFailure ? "The rerun saw the failure." : `The rerun did not see the failure${problem ? `: ${problem}` : ` (exit ${record.exitCode})`}.`);
  // What the script printed is stored for whoever fixes the bug, never printed in the job's log.
  if (ran) writeFileSync(`${values.out}.txt`, tokenShapes(ran.output).length ? "[held a token shape]\n" : ran.output.slice(-100_000));
  // A program the script left running would keep this job alive to its time cap.
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
