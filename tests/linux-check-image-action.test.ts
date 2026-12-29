import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import {
  ActionsCacheStandIn,
  cachePaths,
  type RunnerKind,
  runnerFolders,
} from "./helpers/actionsCacheStandIn";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * .github/actions/linux-check-image keeps the filled image a Linux package
 * check installs in, as one `docker save` file, in the Actions cache. The
 * Actions cache ties an entry to its paths as written, so a runner whose
 * folders sit elsewhere reads an entry only when the action names the file
 * by the same path on both (docs/testing.md, "One cache path on every
 * runner"). These run the action's own steps on two runners' folders, a
 * stand-in Docker noting what it is asked, and carry the file as the Actions
 * cache does.
 */

type Step = {
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
const { runs } = loadYamlFile(".github/actions/linux-check-image/action.yml") as {
  runs: { steps: Step[] };
};
const key = runs.steps.find((step) => step.id === "key") as Step;
const cached = runs.steps.find((step) => step.id === "cached") as Step;
const fillStep = runs.steps.find((step) => step.id === "fill") as Step;
const save = runs.steps.find((step) => step.uses?.startsWith("actions/cache/save@")) as Step;
const load = runs.steps.at(-1) as Step;

// The packaging files' hash in the key a fill saved under for ubuntu:26.04
// on GitHub's Linux machine.
const HASH = "f9b01aa2eaf09967ec1a93420efe0b1e972d14496e02b2a3d3e26e75ed7dca29";

describe(".github/actions/linux-check-image", () => {
  let folder: string;

  beforeEach(() => {
    folder = scratchDir("infinitary-linux-check-image-action-");
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  function runner(name: string, kind: RunnerKind) {
    const folders = runnerFolders(join(folder, name), kind);
    const bin = join(folders.temp, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "docker"), '#!/bin/bash\necho "$*" >> "$DOCKER_CALLS"\n', {
      mode: 0o755,
    });
    return { ...folders, calls: join(folders.temp, "docker-calls"), bin };
  }
  type Runner = ReturnType<typeof runner>;

  function runStep(step: Step, at: Runner, env: Record<string, string>) {
    const result = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run ?? ""],
      {
        cwd: at.workspace,
        env: {
          ...hostEnv(),
          PATH: `${at.bin}:${hostEnv().PATH ?? ""}`,
          DOCKER_CALLS: at.calls,
          GITHUB_WORKSPACE: at.workspace,
          RUNNER_TEMP: at.temp,
          RUNNER_ARCH: "X64",
          ...env,
        },
        encoding: "utf8",
      },
    );
    expect(result.status, result.stderr).toBe(0);
  }

  /** The key step's outputs for ubuntu:26.04's image on `at`. */
  function runKey(at: Runner, refresh: string): Record<string, string> {
    const output = join(at.temp, "key-output");
    writeFileSync(output, "");
    runStep(key, at, {
      GITHUB_OUTPUT: output,
      IMAGE: "ubuntu:26.04",
      SYSTEM: "ubuntu",
      HASH,
      REFRESH: refresh,
    });
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
  }

  function runLoad(at: Runner, outputs: Record<string, string>, lookupOnly: boolean) {
    const contexts = {
      inputs: { image: "ubuntu:26.04", system: "ubuntu", "lookup-only": String(lookupOnly) },
      steps: { key: { outputs } },
    };
    expect(load.if).toBeUndefined();
    runStep(
      load,
      at,
      Object.fromEntries(
        Object.entries(load.env ?? {}).map(([name, value]) => [
          name,
          workflowString(value, contexts),
        ]),
      ),
    );
  }

  const calls = (at: Runner) =>
    existsSync(at.calls) ? readFileSync(at.calls, "utf8").trim().split("\n") : [];

  it("loads in a container job the image a fill saved on GitHub's Linux machine", () => {
    const cache = new ActionsCacheStandIn();

    // The daily fill: it saves the file and loads nothing.
    const fill = runner("fill", "GitHub's Linux machine");
    const filled = runKey(fill, "2026-12-23-51325156484");
    const contexts = { inputs: { "newest-only": "true" }, steps: { key: { outputs: filled } } };
    // What fill.sh leaves at the file it is handed once every download passed.
    const file = workflowString(fillStep.env?.FILE ?? "", contexts);
    expect(file).toBe(join(fill.workspace, filled.path ?? ""));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "the filled image's docker save");
    expect(
      cache.save(
        workflowString(save.with?.key ?? "", contexts),
        cachePaths(workflowString(save.with?.path ?? "", contexts)),
        fill.workspace,
      ),
    ).toEqual([".actions-cache/linux-check-image/image.tar"]);
    runLoad(fill, filled, true);
    expect(calls(fill)).toEqual([]);
    expect(existsSync(join(fill.workspace, ".actions-cache"))).toBe(false);

    // A check on another runner's folders: the newest image for these packaging files.
    const check = runner("check", "a container job");
    const asked = runKey(check, "run");
    expect(asked.path).toBe(filled.path);
    const reading = { inputs: { "newest-only": "false" }, steps: { key: { outputs: asked } } };
    const { matched } = cache.restore(
      workflowString(cached.with?.key ?? "", reading),
      cachePaths(workflowString(cached.with?.path ?? "", reading)),
      check.workspace,
      [workflowString(cached.with?.["restore-keys"] ?? "", reading)],
    );
    expect(matched).toBe(filled.key);
    runLoad(check, asked, false);
    expect(calls(check)).toEqual([
      `load -i ${asked.file}`,
      "tag infinitary-check-image/ubuntu-26.04-ubuntu:filled ubuntu:26.04",
    ]);
    expect(existsSync(join(check.workspace, ".actions-cache"))).toBe(false);
  });
});
