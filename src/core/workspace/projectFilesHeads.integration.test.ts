/**
 * The project-files look's head read (INF-15981): it asked five to eight
 * gits of every project each minute even when nothing moved, and on Linux,
 * where each git start holds the main thread 10 to 30 ms, a crewmate start's
 * gits waited behind them. Its one listing git was still 300 of the 490 gits
 * started while nine crewmates started together in the main-thread-freeze
 * journey (INF-16816), so a look reads the ref files with no git while they
 * stay. Each case builds real git in scratch folders and counts the git
 * processes the look starts.
 */

import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WorkspaceService } from "./workspaceService";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Each git process the product starts is counted, and still run.
vi.mock("./git", async (importOriginal) => {
  const real = await importOriginal<typeof import("./git")>();
  return { ...real, git: vi.fn(real.git) };
});
const { git: productGit } = await import("./git");
const started = () => vi.mocked(productGit).mock.calls.length;

const run = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

function commit(dir: string, title: string): string {
  run(dir, "commit", "--quiet", "--allow-empty", "-m", title);
  return run(dir, "rev-parse", "HEAD");
}

describe("a project-files look that fetches nothing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function isolated() {
    vi.stubEnv("HOME", scratchDir("infinitary-project-heads-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  }

  it("asks no git of a project with no origin while main stays, and reads main again once it moves", async () => {
    isolated();
    const dir = scratchDir("infinitary-project-heads-local-");
    run(dir, "init", "--quiet", "--initial-branch=main");
    const first = commit(dir, "first");
    const service = new WorkspaceService({} as never, { pool: false });
    expect(await service.projectFilesHead(dir, false)).toBe(first);

    const before = started();
    expect(await service.projectFilesHead(dir, false)).toBe(first);
    expect(await service.projectFilesHead(dir, false)).toBe(first);
    expect(started() - before).toBe(0);

    const second = commit(dir, "second");
    expect(await service.projectFilesHead(dir, false)).toBe(second);
  });

  it("asks no git of a clone while origin's main stays, and reads it again once a fetch moves it", async () => {
    isolated();
    const upstream = scratchDir("infinitary-project-heads-upstream-");
    run(upstream, "init", "--quiet", "--initial-branch=main");
    const first = commit(upstream, "first");
    const dir = scratchDir("infinitary-project-heads-clone-");
    run(dir, "clone", "--quiet", upstream, ".");
    const service = new WorkspaceService({} as never, { pool: false });
    expect(await service.projectFilesHead(dir, false)).toBe(first);

    const before = started();
    expect(await service.projectFilesHead(dir, false)).toBe(first);
    expect(started() - before).toBe(0);

    const second = commit(upstream, "second");
    run(dir, "fetch", "--quiet", "origin");
    expect(await service.projectFilesHead(dir, false)).toBe(second);
  });

  it("asks one listing git after git packs its refs with none moving, then none again", async () => {
    isolated();
    const dir = scratchDir("infinitary-project-heads-packed-");
    run(dir, "init", "--quiet", "--initial-branch=main");
    const first = commit(dir, "first");
    const service = new WorkspaceService({} as never, { pool: false });
    expect(await service.projectFilesHead(dir, false)).toBe(first);

    run(dir, "pack-refs", "--all");
    const before = started();
    expect(await service.projectFilesHead(dir, false)).toBe(first);
    expect(started() - before).toBe(1);
    expect(await service.projectFilesHead(dir, false)).toBe(first);
    expect(started() - before).toBe(1);
  });
});
