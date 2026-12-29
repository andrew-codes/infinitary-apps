/**
 * Whether a listed commit is still served (docs/public-ci.md, "The registry"). The intent is the
 * approved registry plan's repo part (INF-17153, filed as INF-17176): "Nightly, mark listings whose
 * repository or commit is gone". A wrong "gone" withdraws a listing with no person, so this asks
 * real git about real repositories.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { commitServed } from "../scripts/registry/gone.mjs";
import { scratchDir } from "./helpers/scratchDirs";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

describe("a listed commit", () => {
  it("is served while a branch holds it, gone once a force push drops it, and unknown when git cannot clone", async () => {
    const repo = scratchDir("registry-gone");
    git(repo, "init", "-q", "-b", "main");
    // As GitHub serves a clone: partial, and any commit by its id to one that asks.
    git(repo, "config", "uploadpack.allowFilter", "true");
    git(repo, "config", "uploadpack.allowAnySHA1InWant", "true");
    const commit = (text: string) => {
      writeFileSync(join(repo, "panel.tsx"), text);
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", text);
      return git(repo, "rev-parse", "HEAD");
    };
    const kept = commit("one");
    const dropped = commit("two");
    git(repo, "reset", "-q", "--hard", kept);
    commit("three");
    // A file address clones as a remote one does, taking only what a branch or tag reaches.
    const address = pathToFileURL(repo).href;
    expect(await commitServed(address, kept)).toBe(true);
    expect(await commitServed(address, dropped)).toBe(false);
    expect(await commitServed(`${address}-missing`, kept)).toBeNull();
  }, 30_000);
});
