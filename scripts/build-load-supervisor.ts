import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The name `src/core/taskPrograms.ts` starts it by. */
const TASK_KEEPER = "infinitary-keeper";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Like the git launcher: built for both Mac chips; Linux builds its own executable. */
export function compileLoadSupervisor(out: string, universal = false): void {
  compileNative("scripts/load-supervisor.c", out, universal, []);
}

function compileNative(source: string, out: string, universal: boolean, frameworks: string[]): void {
  mkdirSync(dirname(out), { recursive: true });
  const minimum = /^\s+minimumSystemVersion:\s*"([\d.]+)"/m.exec(
    readFileSync(resolve(root, "electron-builder.yml"), "utf8"),
  )?.[1];
  const command = universal ? "/usr/bin/xcrun" : "cc";
  const flags = universal
    ? ["clang", "-arch", "arm64", "-arch", "x86_64", `-mmacosx-version-min=${minimum}`]
    : [];
  // Apple's clang leaves an empty folder in TMPDIR for each chip's compile
  // and link of a two-chip build, so the compiler gets a temp folder of its
  // own that goes with it; a test run's temp root must end empty.
  const scratch = mkdtempSync(join(tmpdir(), "native-helper-build-"));
  try {
    const result = spawnSync(command, [
      ...flags, ...frameworks.flatMap((name) => ["-framework", name]), "-O2", "-Wall", "-Wextra", "-Werror", "-o", out,
      resolve(root, source),
    ], { encoding: "utf8", env: { ...process.env, TMPDIR: scratch } });
    if (result.status !== 0)
      throw new Error(`Could not build ${source}: ${result.error?.message ?? result.stderr}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function buildLoadSupervisor(): void {
  // Windows has no fork or process groups: a heavy run there runs its program
  // in a Windows job of its own with no supervisor (docs/heavy-runs.md, "On Windows").
  if (process.platform === "win32") return;
  buildNative("scripts/load-supervisor.c", "infinitary-load-supervisor", process.platform === "darwin");
}

/**
 * The automatic fseventsd restart's program (scripts/fseventsd-restart.c),
 * Mac only. It ships in `load-bin` beside the load supervisor, where the
 * release signs every program with the app's identity.
 */
export function buildFseventsdRestartHelper(): void {
  if (process.platform !== "darwin") return;
  buildNative("scripts/fseventsd-restart.c", "infinitary-fseventsd-restart", true);
}

/**
 * The program a Mac's folder watches go through (scripts/folder-watch.c). It
 * ships in `load-bin` beside the others, signed as they are.
 */
export function buildFolderWatchHelper(): void {
  if (process.platform !== "darwin") return;
  buildNative("scripts/folder-watch.c", "infinitary-folder-watch", true, ["CoreServices"]);
}

/**
 * What stands between the app and each crew program (scripts/task-keeper.c),
 * Linux only, since only Linux lets a process adopt another's leftovers.
 */
export function buildTaskKeeper(): void {
  if (process.platform !== "linux") return;
  buildNative("scripts/task-keeper.c", TASK_KEEPER, false);
}

function buildNative(
  source: string,
  name: string,
  universal: boolean,
  frameworks: string[] = [],
): void {
  const out = resolve(root, "vendor/load-bin", name);
  const stamp = `${out}.source`;
  const want = createHash("sha256")
    .update(readFileSync(resolve(root, source)))
    .update(readFileSync(resolve(root, "scripts/build-load-supervisor.ts")))
    .update(readFileSync(resolve(root, "electron-builder.yml")))
    .update(process.platform).digest("hex");
  if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8") === want) return;
  const partial = `${out}.${process.pid}.partial`;
  try {
    compileNative(source, partial, universal, frameworks);
    renameSync(partial, out);
    writeFileSync(stamp, want);
  } finally {
    rmSync(partial, { force: true });
  }
}
