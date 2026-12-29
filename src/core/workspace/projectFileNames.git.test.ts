import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { WorkspaceService } from "./workspaceService";

// Intent: INF-17678's approved plan, "Read the names with one git ls-tree of the
// project's own copy ... and keep the answer by commit".
function project() {
  const dir = scratchDir("inf-file-names-");
  const git = (...args: string[]) =>
    execFileSync("git", [
      ...["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost"],
      ...args,
    ]);
  git("init", "-q", "-b", "main");
  const add = (file: string) => {
    writeFileSync(join(dir, file), "one\n");
    git("add", "-A");
    git("commit", "-q", "-m", `add ${file}`);
  };
  const at = (workingBranch?: string) =>
    new WorkspaceService(appPathsFor(scratchDir("inf-file-names-app-")), {
      workingBranch: () => workingBranch,
    });
  return { dir, git, add, at };
}

describe("a project's file names", () => {
  it("are the ones committed where its work starts, read again only once that moves", async () => {
    const { dir, git, add, at } = project();
    add("café page.css");
    const workspace = at();
    writeFileSync(join(dir, "draft.tsx"), "not committed\n");
    const first = await workspace.projectFileNames(dir);
    expect(first).toEqual(["café page.css"]);
    expect(await workspace.projectFileNames(dir)).toBe(first);
    git("branch", "staging");
    add("later.go");
    expect(await workspace.projectFileNames(dir)).toEqual([
      "café page.css",
      "draft.tsx",
      "later.go",
    ]);
    // A project whose work goes into a working branch is read there.
    expect(await at("staging").projectFileNames(dir)).toEqual(["café page.css"]);
  });

  it("are none before the first commit, and an error where there is no repository", async () => {
    const { dir, at } = project();
    expect(await at().projectFileNames(dir)).toEqual([]);
    await expect(at().projectFileNames(scratchDir("inf-no-repository-"))).rejects.toThrow();
  });
});
