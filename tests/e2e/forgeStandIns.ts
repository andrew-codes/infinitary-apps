import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanGitEnv } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import { GITHUB_STUB_KEY } from "./githubStub";

/**
 * A stand-in GitHub CLI signed in to github.com with the stand-in GitHub's
 * own sign-in, or with `token`: it answers `gh auth token --hostname github.com` and logs
 * every call, as the person's own GitHub CLI would answer the app.
 */
export function standInGitHubCli(token = GITHUB_STUB_KEY): { path: string; calls: () => string[] } {
  const dir = scratchDir("infinitary-github-cli-");
  const log = join(dir, "gh-calls.log");
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nif [ "$1 $2 $3 $4" = "auth token --hostname github.com" ]; then echo ${token}; exit 0; fi\necho "no oauth token found for $4" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  return {
    path,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []),
  };
}

/** A bare repository with one commit on main, at `<root>/<fullName>.git`, as the git host serves it. */
export function hostedRepository(root: string, fullName: string): void {
  const seed = join(scratchDir("infinitary-hosted-repository-seed-"), "seed");
  const run = (...args: string[]) => execFileSync("git", args, { env: cleanGitEnv() });
  run("init", "-q", "--initial-branch=main", seed);
  run(
    "-C",
    seed,
    "-c",
    "user.name=Seed",
    "-c",
    "user.email=seed@localhost",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "seed",
  );
  run("clone", "-q", "--bare", seed, join(root, `${fullName}.git`));
}

/** The token a git request carried to the host (Basic `user:token`), or none. */
export function gitToken(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Basic ")) return undefined;
  const decoded = Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8");
  return decoded.slice(decoded.indexOf(":") + 1);
}
