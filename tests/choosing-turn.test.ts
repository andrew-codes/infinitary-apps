import { execFile, execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { type ChoosingTurn, choosingTurnWords, tryChoosingTurn } from "../scripts/choosing-turn";
import { computerLines, repoRoot, start } from "./helpers/heavyRunLine";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-17336: after an app restart, waiting heavy runs return to their places in line without all loading their test
 * selections into memory at the same time. The rule: on one computer at most two runs choose their tests at once
 * before they join the load line, whatever order they start, finish or are killed in, and a run gets its turn as soon
 * as one is free.
 */
vi.setConfig({ testTimeout: 25_000 });

const MOST = 2;
const RUNS = 4;
const choosingTurnModule = pathToFileURL(join(repoRoot, "scripts", "choosing-turn.ts")).href;

describe("a turn to choose tests", () => {
  // Every order of 5 events among 4 runs, each asking when it has no turn and ending the one it has.
  it("goes to a run that asks exactly while fewer than two others hold one, in every order of asks and ends", () => {
    const EVENTS = 5;
    const folder = scratchDir("infinitary-choosing-orders-");
    for (let order = 0; order < RUNS ** EVENTS; order++) {
      const holding = new Map<number, ChoosingTurn>();
      const events: string[] = [];
      for (let event = 0; event < EVENTS; event++) {
        const run = Math.floor(order / RUNS ** event) % RUNS;
        const held = holding.get(run);
        if (held) {
          held.end();
          holding.delete(run);
          events.push(`${run} ends`);
          continue;
        }
        const others = holding.size;
        const turn = tryChoosingTurn(folder);
        events.push(`${run} asks`);
        expect(turn !== undefined, events.join(", ")).toBe(others < MOST);
        if (turn) holding.set(run, turn);
      }
      for (const turn of holding.values()) turn.end();
    }
  });

  // Only two programs ask, so a turn is free at every ask, however the two fall together.
  it("is never refused to two programs that ask again and again at the same time", async () => {
    const folder = scratchDir("infinitary-choosing-together-");
    const asks = `
import { tryChoosingTurn } from ${JSON.stringify(choosingTurnModule)};
let refused = 0;
for (let ask = 0; ask < 5_000; ask++) {
  const turn = tryChoosingTurn(${JSON.stringify(folder)});
  if (turn) turn.end();
  else refused++;
}
console.log(refused);
`;
    const programs = ["one", "two"].map(async () => {
      const { stdout } = await promisify(execFile)(process.execPath, [
        "--input-type=module",
        "-e",
        asks,
      ]);
      return stdout.trim();
    });
    expect(await Promise.all(programs)).toEqual(["0", "0"]);
  });

  it("passes on from a killed run, with never more than two of six programs choosing at once", async () => {
    const folder = scratchDir("infinitary-choosing-programs-");
    const log = join(folder, "log");
    writeFileSync(log, "");
    // A program writes ? when it has to wait, + when it has its turn and - before it ends it. The first two stay.
    const program = (name: string, stays: boolean) => `
import { appendFileSync } from "node:fs";
import { takeChoosingTurn } from ${JSON.stringify(choosingTurnModule)};
const write = (what) => appendFileSync(${JSON.stringify(log)}, what + "${name}\\n");
const turn = await takeChoosingTurn(${JSON.stringify(folder)}, () => write("?"));
write("+");
await new Promise((done) => setTimeout(done, ${stays ? 60_000 : 100}));
write("-");
turn.end();
`;
    const run = (name: string, stays: boolean) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program(name, stays)], {
        stdio: "ignore",
      });
      return { child, ended: new Promise((done) => child.once("close", done)) };
    };
    const events = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
    const stuck = [run("a", true), run("b", true)];
    try {
      await expect.poll(() => events().toSorted(), { timeout: 10_000 }).toEqual(["+a", "+b"]);
      const rest = ["c", "d", "e", "f"].map((name) => run(name, false));
      try {
        await expect
          .poll(() => events().slice(2).toSorted(), { timeout: 10_000 })
          .toEqual(["?c", "?d", "?e", "?f"]);
        for (const { child, ended } of stuck) {
          child.kill("SIGKILL");
          await ended;
        }
        await Promise.all(rest.map(({ ended }) => ended));
      } finally {
        for (const { child } of rest) child.kill("SIGKILL");
      }
    } finally {
      for (const { child } of stuck) child.kill("SIGKILL");
    }
    const after = events().slice(6);
    expect(after.toSorted()).toEqual(["+c", "+d", "+e", "+f", "-c", "-d", "-e", "-f"]);
    let choosing = 0;
    for (const event of after) {
      choosing += event.startsWith("+") ? 1 : -1;
      expect(choosing, after.join(" ")).toBeLessThanOrEqual(MOST);
    }
  });
});

const computerLine = computerLines();

/** An edited file the branch check cannot prove, so its rounds still ask the line, on Linux as on a Mac. */
const EDITED = "src/core/placed/windowsProcesses.integration.test.ts";

/** A small project of its own holding the real `test:repeats` script, with one test file its branch edits. */
function projectWithRepeats(): { dir: string; script: string } {
  // The script runs only when Node's own path to it, links resolved, is the one it was started by.
  const dir = realpathSync(scratchDir("infinitary-choosing-project-"));
  const copied = new Set<string>();
  const copy = (file: string): void => {
    if (copied.has(file)) return;
    copied.add(file);
    const from = join(repoRoot, file);
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(from, join(dir, file));
    for (const [, path] of readFileSync(from, "utf8").matchAll(
      /^(?:import|export|\}) .*?from "(\.[^"]+)";$|^import "(\.[^"]+)";$/gm,
    ))
      if (path) copy(relative(repoRoot, resolve(dirname(from), path)));
  };
  copy("scripts/unit-repeats.ts");
  for (const file of ["tsconfig.node.json", "tsconfig.web.json", "package.json"])
    cpSync(join(repoRoot, file), join(dir, file));
  cpSync(join(repoRoot, ".github/windows-tests"), join(dir, ".github/windows-tests"), {
    recursive: true,
  });
  mkdirSync(join(dir, "tests"), { recursive: true });
  symlinkSync(join(repoRoot, "node_modules"), join(dir, "node_modules"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  const write = (text: string) => {
    mkdirSync(dirname(join(dir, EDITED)), { recursive: true });
    writeFileSync(join(dir, EDITED), text);
    git("add", "--all");
    git("commit", "-q", "-m", "test: one");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  write("export const one = 1;\n");
  git("checkout", "-q", "-b", "work");
  write("export const one = 2;\n");
  return { dir, script: join(dir, "scripts", "unit-repeats.ts") };
}

it("test:repeats chooses its tests in turn, and its turn is free again once it waits in the load line", async () => {
  const { shell, runs } = await computerLine();
  const { dir, script } = projectWithRepeats();
  const gitFolder = join(dir, ".git");
  const others = [tryChoosingTurn(gitFolder), tryChoosingTurn(gitFolder)];
  expect(others.every(Boolean)).toBe(true);
  const run = start(
    process.execPath,
    [script, "--run", "--base", "main"],
    shell("repeats"),
    false,
    dir,
  );
  try {
    await expect.poll(run.output, { timeout: 15_000 }).toContain(choosingTurnWords.waiting);
    expect(run.output()).not.toContain(EDITED);
    expect(runs()).toEqual([]);
    others[0]?.end();
    await expect
      .poll(() => runs().map(({ taskId, state }) => ({ taskId, state })), { timeout: 15_000 })
      .toEqual([{ taskId: "repeats", state: "waiting" }]);
    expect(run.output()).toContain(EDITED);
    const free = tryChoosingTurn(gitFolder);
    expect(free).toBeDefined();
    free?.end();
  } finally {
    others[1]?.end();
    run.child.kill("SIGKILL");
    await run.exited;
  }
});
