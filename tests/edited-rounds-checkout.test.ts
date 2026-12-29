import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished } from "vitest";
import { changedPaths } from "../scripts/affected-probes.ts";
import { PNPM_LOCKFILE } from "../scripts/unit-reach-links.ts";
import { startGitHttpHost } from "./helpers/gitHttpHost.ts";
import { loadYamlFile } from "./helpers/releaseWorkflows.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

type Step = { name?: string; run?: string };
const jobs = loadYamlFile(".github/workflows/ci.yml").jobs as Record<string, { steps?: Step[] }>;

/**
 * INF-19440: the request's checkout fetches without file contents and drops
 * the run's token before unit-repeats.ts lists the version's changed files
 * and reads its lockfile's patch from the base. The real step runs here
 * against a stand-in for GitHub that serves only signed reads, and both reads
 * then need nothing from the network.
 */
describe("a request's checkout of the version", () => {
  const listJob = jobs["edited-rounds-list"];
  const checkout = listJob?.steps?.find((step) => step.name?.startsWith("Check out the version"));

  it("downloads the base's copies of the files the version changes with the run's token", async () => {
    const dir = scratchDir("infinitary-rounds-checkout-");
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@localhost",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@localhost",
    };
    const origin = join(dir, "origin.git");
    const work = join(dir, "work");
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    const commit = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(work, file)), { recursive: true });
        writeFileSync(join(work, file), text);
      }
      git(work, "add", "-A");
      git(work, "commit", "-q", "-m", "change");
      return git(work, "rev-parse", "HEAD");
    };
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
    // GitHub leaves file contents out of a fetch that asks, and serves one by its id.
    for (const setting of ["uploadpack.allowFilter", "uploadpack.allowAnySHA1InWant"])
      git(origin, "config", setting, "true");
    execFileSync("git", ["clone", "-q", origin, work], { env });
    git(work, "checkout", "-q", "-b", "main");
    // The run's scripts the step copies out of this run's own commit.
    const base = commit({
      "scripts/unit-repeats.ts": "",
      "src/index.ts": "",
      "tests/helpers/index.ts": "",
      ".github/windows-tests/list.txt": "",
      [PNPM_LOCKFILE]: "lockfileVersion: '9.0'\nold: 1\n",
    });
    git(work, "checkout", "-q", "-b", "inf/edits-the-lockfile");
    const version = commit({ [PNPM_LOCKFILE]: "lockfileVersion: '9.0'\nnew: 2\n" });
    git(work, "checkout", "-q", "main");
    // Main's own newer lockfile, so this run's checkout holds no copy of the base's.
    const runCommit = commit({
      "src/later.ts": "",
      [PNPM_LOCKFILE]: "lockfileVersion: '9.0'\\nmain: 3\\n",
    });
    git(work, "push", "-q", "origin", "main", "inf/edits-the-lockfile");

    // "token-of-this-run" as git sends it, x-access-token:<token> in base64.
    const signIn = `basic ${Buffer.from("x-access-token:token-of-this-run").toString("base64")}`;
    const host = await startGitHttpHost((authorization) => authorization === signIn);
    onTestFinished(() => host.close());
    host.setRoot(dir);
    const workspace = join(dir, "workspace");
    const temp = join(dir, "runner-temp");
    mkdirSync(workspace);
    mkdirSync(temp);
    const githubEnv = join(dir, "github-env");
    writeFileSync(githubEnv, "");
    // Not execFileSync, which would block the stand-in host in this process from answering.
    await promisify(execFile)(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", checkout?.run ?? "false"],
      {
        cwd: workspace,
        env: {
          ...env,
          TOKEN: "token-of-this-run",
          VERSION: version,
          GITHUB_SHA: runCommit,
          GITHUB_SERVER_URL: host.origin,
          GITHUB_REPOSITORY: "origin.git",
          GITHUB_WORKSPACE: workspace,
          GITHUB_ENV: githubEnv,
          RUNNER_TEMP: temp,
          ROUNDS_FETCH_PAUSE_SECONDS: "0",
        },
      },
    );
    expect(readFileSync(githubEnv, "utf8").trim()).toBe(`CHANGE_BASE=${base}`);
    expect(host.seen.some(({ status }) => status === 401)).toBe(false);

    // Any further download now fails, as an unsigned one GitHub refuses does.
    git(workspace, "remote", "set-url", "origin", join(dir, "gone.git"));
    expect(changedPaths(base, "HEAD", workspace)).toEqual([PNPM_LOCKFILE]);
    const patch = git(
      workspace,
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "-U0",
      `${base}...HEAD`,
      "--",
      PNPM_LOCKFILE,
    );
    expect(patch).toContain("-old: 1");
    expect(patch).toContain("+new: 2");
  });
});
