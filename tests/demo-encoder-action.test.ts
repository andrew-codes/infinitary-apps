import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { encoderName } from "./e2e/demoEncoder";
import {
  ActionsCacheStandIn,
  cachePaths,
  type RunnerKind,
  runnerFolders,
} from "./helpers/actionsCacheStandIn";
import { loadYamlFile, workflowString, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * .github/actions/demo-encoder keeps the pinned FFmpeg build a demo journey
 * encodes with in the Actions cache. Main's Mac journeys run on the
 * placement service's virtual Macs and a batch's on GitHub's Macs, whose
 * homes differ, and the build lives in the home's cache folder: the batch's
 * lanes saved entries of their own under main's key, since the Actions cache
 * ties an entry to its paths as written (docs/testing.md, "One cache path on
 * every runner"). These run the action's own steps on each runner's folders
 * and carry what its cache paths name as the Actions cache does.
 */

const repoRoot = join(__dirname, "..");

type Step = {
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
const { runs } = loadYamlFile(".github/actions/demo-encoder/action.yml") as {
  runs: { steps: [encoder: Step, restore: Step, fetch: Step, save: Step, place: Step] };
};
const [encoder, restore, fetch, save, place] = runs.steps;

describe(".github/actions/demo-encoder", () => {
  let folder: string;

  beforeEach(() => {
    folder = scratchDir("infinitary-demo-encoder-action-");
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  function runner(name: string, kind: RunnerKind) {
    return runnerFolders(join(folder, name), kind);
  }
  type Runner = ReturnType<typeof runner>;

  /** A step as a runner runs it: from the checkout, with that runner's home and workspace. */
  function runStep(step: Step, at: Runner, env: Record<string, string> = {}) {
    const { XDG_CACHE_HOME: _, ...host } = hostEnv();
    const result = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run ?? ""],
      {
        cwd: repoRoot,
        env: {
          ...host,
          PATH: `${dirname(process.execPath)}${delimiter}${host.PATH ?? ""}`,
          HOME: at.home,
          GITHUB_WORKSPACE: at.workspace,
          ...env,
        },
        encoding: "utf8",
      },
    );
    expect(result.status, result.stderr).toBe(0);
    return result;
  }

  /** The first step's outputs on `at`. */
  function runEncoder(at: Runner): Record<string, string> {
    const output = join(at.temp, "encoder-output");
    writeFileSync(output, "");
    runStep(encoder, at, { GITHUB_OUTPUT: output });
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
  }

  /** A step's env as the runner hands it over, its expressions evaluated. */
  function stepEnv(step: Step, context: Record<string, unknown>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(step.env ?? {}).map(([name, value]) => [name, workflowString(value, context)]),
    );
  }

  /**
   * The pinned build where a fetch leaves it: a stand-in that answers
   * `-version` as the pin's FFmpeg major version does, so the fetch step's
   * own check passes without a download.
   */
  function fetched(binary: string): string {
    const major = /FFmpeg (\d+)/.exec(encoderName(""))?.[1];
    mkdirSync(dirname(binary), { recursive: true });
    const body = `#!/bin/sh\necho "ffmpeg version ${major}.1 Copyright (c) the FFmpeg developers"\n`;
    writeFileSync(binary, body, { mode: 0o755 });
    return body;
  }

  it("moves to GitHub's Mac home the build a virtual Mac kept", () => {
    const cache = new ActionsCacheStandIn();

    // A virtual Mac, as main's journeys run: no build kept, none restored.
    const main = runner("main", "a virtual Mac");
    const ours = runEncoder(main);
    expect(ours.kept).toBe("false");
    expect(relative(main.home, ours.dir ?? "").startsWith("..")).toBe(false);
    const missed = {
      steps: {
        encoder: { outputs: ours },
        restore: { outcome: "success", outputs: { "cache-hit": "false" } },
      },
    };
    expect(workflowValue(restore.if ?? "", missed)).toBe(true);
    expect(
      cache.restore(
        workflowString(restore.with?.key ?? "", missed),
        cachePaths(workflowString(restore.with?.path ?? "", missed)),
        main.workspace,
      ).hit,
    ).toBe(false);
    expect(workflowValue(fetch.if ?? "", missed)).toBe(true);
    const binary = join(ours.dir ?? "", `ffmpeg-${process.platform}-${process.arch}`);
    const body = fetched(binary);
    runStep(fetch, main, stepEnv(fetch, missed));
    const saved = { steps: { ...missed.steps, fetch: { outcome: "success" } } };
    expect(workflowValue(save.if ?? "", saved)).toBe(true);
    expect(
      cache.save(
        workflowString(save.with?.key ?? "", saved),
        cachePaths(workflowString(save.with?.path ?? "", saved)),
        main.workspace,
      ),
    ).toEqual([`.actions-cache/demo-encoder/ffmpeg-${process.platform}-${process.arch}`]);
    expect(workflowValue(place.if ?? "", saved)).toBe(true);
    runStep(place, main, stepEnv(place, saved));
    expect(existsSync(join(main.workspace, ".actions-cache"))).toBe(false);
    expect(readFileSync(binary, "utf8")).toBe(body);

    // GitHub's Mac, as a batch's lanes run: it reads that entry.
    const lane = runner("lane", "GitHub's Mac");
    const next = runEncoder(lane);
    expect(next.key).toBe(ours.key);
    expect(next.kept).toBe("false");
    const asked = { steps: { encoder: { outputs: next } } };
    const { hit } = cache.restore(
      workflowString(restore.with?.key ?? "", asked),
      cachePaths(workflowString(restore.with?.path ?? "", asked)),
      lane.workspace,
    );
    expect(hit).toBe(true);
    const restored = {
      steps: { ...asked.steps, restore: { outcome: "success", outputs: { "cache-hit": "true" } } },
    };
    expect(workflowValue(fetch.if ?? "", restored)).toBe(false);
    expect(
      workflowValue(save.if ?? "", { steps: { ...restored.steps, fetch: { outcome: "skipped" } } }),
    ).toBe(false);
    runStep(place, lane, stepEnv(place, restored));

    // In the lane's own cache folder, where the journeys read it, and nowhere in its workspace.
    expect(relative(lane.home, next.dir ?? "").startsWith("..")).toBe(false);
    const placed = join(next.dir ?? "", `ffmpeg-${process.platform}-${process.arch}`);
    expect(readFileSync(placed, "utf8")).toBe(body);
    expect(spawnSync(placed, ["-version"], { encoding: "utf8" }).stdout).toBe(
      spawnSync(binary, ["-version"], { encoding: "utf8" }).stdout,
    );
    expect(existsSync(join(lane.workspace, ".actions-cache"))).toBe(false);
    expect(runEncoder(lane).kept).toBe("true");
  });
});
