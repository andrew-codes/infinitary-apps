import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { service } from "../../../tests/helpers/workspaceServices";
import { APP_COMMAND_TOOL_NAME } from "../axi/names";
import { containedOpen } from "../environments/containedOpen";
import type { BoundTool } from "../session/tools";
import { adoptTaskBranch } from "./adoptTaskBranch";
import { followFolder } from "./folderFollow";
import { git } from "./git";
import { withScratchIndex } from "./scratchIndex";
import { taskOfBranch } from "./taskBranches";
import { bindCloneRemote, bringTaskBranch, giveToClone, syncTaskClone } from "./taskClone";
import { taskCloneAt } from "./taskCloneFile";
import { worktreeTree } from "./unmergedWork";
import { keptRefFor } from "./workspaceRefs";

/**
 * The approved plan's words (INF-18976): "Each task gets its own clone and
 * container, with the clone ... mounted at [its] own path". The clone must
 * hold nothing of the project's to change, and what a crewmate leaves in it
 * must be saved at its close as a worktree's is (docs/helper.md, "One rule on
 * every computer").
 */

// Integration budget (docs/test-cohorts.md): real git, some thirty git processes a test.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const ME = ["-c", "user.name=Crew", "-c", "user.email=crew@example.test"];

/** What a command in the task's container runs: git by the folder's own settings. */
const inside = (dir: string, ...args: string[]) => git(dir, args, { cloneOwnSettings: true });

async function commit(dir: string, file: string, text: string, message: string): Promise<string> {
  writeFileSync(join(dir, file), text);
  await inside(dir, "add", file);
  await inside(dir, ...ME, "commit", "--quiet", "-m", message);
  return inside(dir, "rev-parse", "HEAD");
}

const REMOTE = ["config", "--get-regexp", "^remote\\.infinitary-.*\\.url$"];
const SUBMODULE = `[submodule "library"]
\tpath = library
\turl = https://forge.example/team/library.git
\tignore = none
`;

/** Programs git starts on its own when a repository's settings name them, each writing down that it ran. */
function programs() {
  const dir = scratchDir("infinitary-ran-");
  const ran = join(dir, "ran");
  const program = join(dir, "planted");
  writeFileSync(
    program,
    `#!/bin/sh\necho "$1" >> '${ran}'\ncase "$1" in filter) cat;; textconv) cat "$2";; esac\n`,
    { mode: 0o755 },
  );
  const settings = {
    "filter.planted.clean": "filter",
    "filter.planted.smudge": "filter",
    "diff.planted.textconv": "textconv",
    "diff.external": "diff",
    "core.fsmonitor": "watcher",
    "core.sshCommand": "ssh",
    "core.alternateRefsCommand": "refs",
  };
  return {
    ran,
    plant: async (repo: string) => {
      for (const [key, word] of Object.entries(settings))
        await inside(repo, "config", key, `'${program}' ${word}`);
    },
    started: () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []),
  };
}

/** Every task but this one runs in a container of its own. */
const WORKTREE_TASK = "11112222";
const clones = () => service({ ownClone: (taskId) => taskId !== WORKTREE_TASK });

async function cloned(branch?: string) {
  const { workspace, paths } = await clones();
  const repo = paths.defaultWorkspaceDir;
  const copy = await workspace.createTaskWorktree("aabbccdd", repo, undefined, undefined, branch);
  return { workspace, paths, repo, copy };
}

/** What the crewmate reads with the answer to one of the app's commands, run from its container. */
async function askedInside(cwd: string): Promise<string> {
  const environments = {
    open: async () => ({
      runtime: "docker" as const,
      enter: "/bin/sh",
      size: { cpus: 2, memoryMiB: 4096 },
    }),
    fact: async () => ({ runtime: "docker" as const, state: "ready" as const }),
  };
  const answers: BoundTool = {
    name: APP_COMMAND_TOOL_NAME,
    label: "Command",
    description: "Runs one of the app's commands",
    parameters: Type.Object({}),
    run: async () => ({ text: "Reported." }),
  };
  const spec = codingSpec({
    binding: { backend: "claude", accountId: "acct-1" },
    cwd,
    tools: [answers],
  });
  const { tools } = await containedOpen(environments, { ...spec, runsIn: "docker" }, []);
  return (await tools[0]?.run({}))?.text ?? "";
}

const refs = async (repo: string) =>
  (await git(repo, ["for-each-ref", "--format=%(refname) %(objectname)"])).split("\n");

describe("a task's own clone", () => {
  it("holds its own objects and names the project's address, never its folder or a sign-in", async () => {
    const { workspace, paths } = await clones();
    const repo = paths.defaultWorkspaceDir;
    await git(repo, ["remote", "add", "origin", "https://me:t0ken@forge.example/team/shop.git"]);
    await git(repo, ["config", "remote.origin.pushurl", "ssh://me:s3@cret@forge.example/shop.git"]);
    await git(repo, ["config", "remote.origin.proxy", "http://me:pr0xy@proxy.example:3128"]);
    // Git takes an address wherever it takes a remote's name, so a branch or a remote can hold a sign-in.
    const address = "https://forge.example/fork/shop.git";
    const signedIn = "https://me:f0rk@forge.example/fork/shop.git";
    await git(repo, ["config", "branch.main.remote", signedIn]);
    await git(repo, ["config", "branch.main.pushRemote", signedIn]);
    await git(repo, ["config", "branch.main.merge", "refs/heads/main"]);
    await git(repo, ["config", "branch.main.description", "Pushed with the token n0te"]);
    await git(repo, ["config", `remote.${signedIn}.tagOpt`, "--no-tags"]);
    const main = await git(repo, ["rev-parse", "main"]);
    await git(repo, ["update-ref", "refs/remotes/origin/main", main]);
    await git(repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    const other = await workspace.createTaskWorktree(WORKTREE_TASK, repo, undefined, {
      origin: "https://forge.example/other/shop.git",
    });
    const { cwd, branch } = await workspace.createTaskWorktree(
      "aabbccdd",
      repo,
      { sha: main, ref: "main", fetch: "none" },
      { origin: "https://me:t4sk@forge.example/team/shop.git" },
    );
    expect(await inside(cwd, "rev-parse", "--absolute-git-dir")).toBe(
      await inside(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    );
    const config = readFileSync(join(cwd, ".git", "config"), "utf8");
    expect(config).toContain("https://forge.example/team/shop.git");
    expect(config).toContain("ssh://me@forge.example/shop.git");
    for (const kept of [repo, "t0ken", "s3@cret", "pr0xy", "f0rk", "n0te", "t4sk", other.branch])
      expect(config).not.toContain(kept);
    for (const key of ["branch.main.remote", "branch.main.pushRemote"])
      expect(await inside(cwd, "config", "--get", key)).toBe(address);
    expect(await inside(cwd, "config", "--get", "branch.main.merge")).toBe("refs/heads/main");
    expect(await inside(cwd, "config", "--get", `remote.${address}.tagOpt`)).toBe("--no-tags");
    expect(await git(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"])).toBe(
      "refs/remotes/origin/main",
    );
    expect(await git(cwd, ["branch", "--show-current"])).toBe(branch);
    expect(await git(cwd, ["status", "--porcelain"])).toBe("");
    // The project's folder can go: nothing the clone needs is in it.
    renameSync(repo, `${repo}-away`);
    expect(await inside(cwd, "fsck", "--connectivity-only")).not.toContain("missing");
  });

  it("brings its branch to the project's repository, with commits made elsewhere in it kept apart", async () => {
    const { repo, copy } = await cloned();
    const { cwd, branch } = copy;
    const before = await refs(repo);
    const own = await commit(cwd, "own.txt", "own", "own work");
    await inside(cwd, "checkout", "--quiet", "-b", "side", "main");
    const side = await commit(cwd, "side.txt", "side", "side work");
    await syncTaskClone(cwd);
    expect(await git(repo, ["rev-parse", branch])).toBe(own);
    const added = (await refs(repo)).filter((ref) => !before.includes(ref));
    expect(added.sort()).toEqual(
      [`refs/heads/${branch} ${own}`, `refs/infinitary/clone/aabbccdd/${side} ${side}`].sort(),
    );
  });

  // The review of INF-18976: a worktree's checkout keeps a person off the task's branch, and a
  // clone does not, so commits they made on it in the project's folder must outlive a sync.
  it("leaves a person's commits on its branch in the project alone, until its clone has them", async () => {
    const { repo, copy } = await cloned();
    const { cwd, branch } = copy;
    await commit(cwd, "own.txt", "own", "own work");
    await syncTaskClone(cwd);
    await git(repo, ["checkout", "--quiet", branch]);
    const theirs = await commit(repo, "theirs.txt", "theirs", "a person's work");
    await git(repo, ["checkout", "--quiet", "main"]);

    const more = await commit(cwd, "more.txt", "more", "more own work");
    expect(await syncTaskClone(cwd)).toEqual({ branch, tip: theirs });
    expect(await git(repo, ["rev-parse", branch])).toBe(theirs);
    expect(await git(repo, ["rev-parse", `refs/infinitary/clone/aabbccdd/${more}`])).toBe(more);
    await expect(bringTaskBranch(cwd)).rejects.toThrow(branch);

    // The clone has been given their commits by now, which is not to have taken them in.
    expect(await syncTaskClone(cwd)).toEqual({ branch, tip: theirs });
    expect(await git(repo, ["rev-parse", branch])).toBe(theirs);

    const told = await askedInside(cwd);
    expect(told).toContain(branch);
    const [, ref = ""] = /"git merge (\S+)"/.exec(told) ?? [];
    await inside(cwd, ...ME, "merge", "--quiet", "--no-edit", ref);
    const joined = await git(cwd, ["rev-parse", "HEAD"]);
    await bringTaskBranch(cwd);
    expect(await git(repo, ["rev-parse", branch])).toBe(joined);
    expect(await askedInside(cwd)).not.toContain("git merge");

    // Its own work rewritten inside is no one else's.
    await inside(cwd, ...ME, "commit", "--quiet", "--amend", "-m", "said better");
    const amended = await git(cwd, ["rev-parse", "HEAD"]);
    expect(await syncTaskClone(cwd)).toBeUndefined();
    expect(await git(repo, ["rev-parse", branch])).toBe(amended);
  });

  it("saves its commits, its other branches, a stash and its edits when it closes, then leaves nothing", async () => {
    const { workspace, repo, copy } = await cloned();
    const { cwd, branch } = copy;
    const own = await commit(cwd, "own.txt", "own", "own work");
    writeFileSync(join(cwd, "own.txt"), "stashed");
    await inside(cwd, ...ME, "stash");
    const stash = await git(cwd, ["rev-parse", "stash@{0}"]);
    await inside(cwd, "checkout", "--quiet", "-b", "side", "main");
    const side = await commit(cwd, "side.txt", "side", "side work");
    await inside(cwd, "checkout", "--quiet", branch);
    writeFileSync(join(cwd, "edit.txt"), "not committed");

    expect(await workspace.taskWorkStatus(copy, { strict: true })).toMatchObject({ dirty: true });
    const retired = await workspace.retireTaskWorktree(copy);
    expect(retired).toMatchObject({ outcome: "removed", kept: { ref: keptRefFor("aabbccdd") } });
    const kept = keptRefFor("aabbccdd");
    expect(await git(repo, ["show", `${kept}:edit.txt`])).toBe("not committed");
    const parents = (await git(repo, ["rev-list", "--parents", "-1", kept])).split(" ").slice(1);
    expect(parents.sort()).toEqual([own, side, stash].sort());
    expect(existsSync(cwd)).toBe(false);
    expect(readdirSync(join(cwd, ".."))).toEqual([".clone-settings"]);
    expect(readdirSync(join(cwd, "..", ".clone-settings"))).toEqual([]);
    expect((await refs(repo)).map((ref) => ref.split(" ")[0])).toEqual(["refs/heads/main", kept]);
  });

  it("closes with nothing saved when it holds nothing new", async () => {
    const { workspace, copy } = await cloned();
    expect(await workspace.retireTaskWorktree(copy)).toEqual({ outcome: "removed", kept: null });
  });

  it("is found again with no record of it, as a boot finds a folder a crash left", async () => {
    const { workspace, repo, copy } = await cloned();
    const own = await commit(copy.cwd, "own.txt", "own", "own work");
    expect(workspace.listWorktreeDirs()).toEqual(["aabbccdd"]);
    expect(await workspace.workspaceAt("aabbccdd")).toEqual({
      taskId: "aabbccdd",
      cwd: copy.cwd,
      branch: copy.branch,
      repoDir: repo,
    });
    expect(await git(repo, ["rev-parse", copy.branch])).toBe(own);
  });

  it("is used again by a retry, and takes a standing worktree's place only where it holds no edits", async () => {
    let contained = true;
    const { workspace, paths } = await service({ ownClone: () => contained });
    const repo = paths.defaultWorkspaceDir;
    const copy = await workspace.createTaskWorktree("aabbccdd", repo);
    const own = await commit(copy.cwd, "own.txt", "own", "own work");
    expect(await workspace.createTaskWorktree("aabbccdd", repo)).toEqual({
      taskId: "aabbccdd",
      cwd: copy.cwd,
      branch: copy.branch,
      repoDir: repo,
    });
    expect(await git(copy.cwd, ["rev-parse", "HEAD"])).toBe(own);
    contained = false;
    await workspace.createTaskWorktree(WORKTREE_TASK, repo);
    contained = true;
    const cwd = join(paths.worktreesDir, WORKTREE_TASK);
    writeFileSync(join(cwd, "draft.txt"), "not saved yet");
    await expect(workspace.createTaskWorktree(WORKTREE_TASK, repo)).rejects.toThrow(
      "The working copy has edits; nothing was replaced.",
    );
    expect(readFileSync(join(cwd, "draft.txt"), "utf8")).toBe("not saved yet");
    rmSync(join(cwd, "draft.txt"));
    await workspace.createTaskWorktree(WORKTREE_TASK, repo);
    expect(lstatSync(join(cwd, ".git")).isDirectory()).toBe(true);
  });

  it("starts a review at its builder's commit and moves on with it", async () => {
    const { workspace, repo, copy } = await cloned();
    const review = (at: { headSha: string; previousHead?: string }) =>
      workspace.createTaskWorktree("22223333", repo, at);
    const first = await commit(copy.cwd, "own.txt", "one", "one");
    await syncTaskClone(copy.cwd);
    const reviewer = await review({ headSha: first });
    expect(await git(reviewer.cwd, ["rev-parse", "HEAD"])).toBe(first);
    const second = await commit(copy.cwd, "own.txt", "two", "two");
    await syncTaskClone(copy.cwd);
    await review({ headSha: second, previousHead: first });
    expect(readFileSync(join(reviewer.cwd, "own.txt"), "utf8")).toBe("two");
    expect(await git(repo, ["rev-parse", reviewer.branch])).toBe(second);
  });

  it("follows its task to a rebuilt branch", async () => {
    const { repo, copy } = await cloned("inf/first");
    await inside(copy.cwd, "checkout", "--quiet", "-b", "inf/rebuilt");
    const head = await commit(copy.cwd, "own.txt", "own", "rebuilt");
    await adoptTaskBranch({
      repoDir: repo,
      cwd: copy.cwd,
      taskId: "aabbccdd",
      from: "inf/first",
      to: "inf/rebuilt",
    });
    expect(await taskOfBranch(repo, "inf/rebuilt")).toBe("aabbccdd");
    expect(await taskOfBranch(repo, "inf/first")).toBeNull();
    expect(await git(repo, ["rev-parse", "inf/rebuilt"])).toBe(head);
  });

  it("takes no branch another task has, and goes back to its own when a rebuild is undone", async () => {
    const { workspace, repo, copy } = await cloned("inf/first");
    await workspace.createTaskWorktree("22223333", repo, undefined, undefined, "inf/theirs");
    const theirs = await git(repo, ["rev-parse", "inf/theirs"]);
    const adopt = (to: string, from = "inf/first", restore = false) =>
      adoptTaskBranch({
        repoDir: repo,
        cwd: copy.cwd,
        taskId: "aabbccdd",
        from,
        to,
        ...(restore ? { restore } : {}),
      });
    await inside(copy.cwd, "checkout", "--quiet", "-b", "inf/theirs");
    await commit(copy.cwd, "own.txt", "own", "rebuilt");
    await expect(adopt("inf/theirs")).rejects.toThrow("another task's branch");
    expect(await git(repo, ["rev-parse", "inf/theirs"])).toBe(theirs);
    expect(taskCloneAt(copy.cwd)?.branch).toBe("inf/first");

    await inside(copy.cwd, "checkout", "--quiet", "-b", "inf/rebuilt");
    await adopt("inf/rebuilt");
    expect(taskCloneAt(copy.cwd)?.branch).toBe("inf/rebuilt");
    await adopt("inf/first", "inf/rebuilt", true);
    expect(taskCloneAt(copy.cwd)?.branch).toBe("inf/first");
    expect(await taskOfBranch(repo, "inf/first")).toBe("aabbccdd");
  });

  // The review of INF-18976: a refused rebuild must neither write over a person's branch nor
  // leave the clone on it.
  it("leaves a person's branch of a rebuild's name alone, and stays on its own", async () => {
    const { repo, copy } = await cloned("inf/first");
    await git(repo, ["checkout", "--quiet", "-b", "inf/person"]);
    const theirs = await commit(repo, "theirs.txt", "theirs", "a person's work");
    await git(repo, ["checkout", "--quiet", "main"]);
    await inside(copy.cwd, "checkout", "--quiet", "-b", "inf/person");
    await commit(copy.cwd, "own.txt", "own", "rebuilt");
    const rebuild = { repoDir: repo, cwd: copy.cwd, taskId: "aabbccdd" };
    await expect(
      adoptTaskBranch({ ...rebuild, from: "inf/first", to: "inf/person" }),
    ).rejects.toThrow("inf/person");
    expect(await git(repo, ["rev-parse", "inf/person"])).toBe(theirs);
    expect(await taskOfBranch(repo, "inf/person")).toBeNull();
    expect(taskCloneAt(copy.cwd)?.branch).toBe("inf/first");
  });

  it("brings its commits to the project's folder once that folder moved", async () => {
    const { repo, copy } = await cloned();
    const moved = `${repo}-moved`;
    renameSync(repo, moved);
    const followed = await followFolder(moved, [{ cwd: copy.cwd, branch: copy.branch }]);
    expect(followed).not.toHaveProperty("missing");
    const own = await commit(copy.cwd, "own.txt", "own", "own work");
    await syncTaskClone(copy.cwd);
    expect(await git(moved, ["rev-parse", copy.branch])).toBe(own);
  });

  it("never reads another repository a command inside put in its place", async () => {
    const { workspace, repo, copy } = await cloned();
    const elsewhere = scratchDir("infinitary-elsewhere-");
    renameSync(join(copy.cwd, ".git"), join(elsewhere, "git"));
    writeFileSync(join(copy.cwd, ".git"), `gitdir: ${join(repo, ".git")}\n`);
    await expect(syncTaskClone(copy.cwd)).rejects.toThrow("no longer holds a git repository");
    expect(await workspace.retireTaskWorktree(copy)).toMatchObject({ outcome: "kept" });
    expect(existsSync(copy.cwd)).toBe(true);
  });

  // The captain's answer to INF-18976's review: "Have the app's git use its own settings, never
  // the copy's". Each program is one git starts by itself for what the app asks below.
  it("starts no program its own settings name, nor a submodule's, whatever the app reads", async () => {
    const { workspace, repo, copy } = await cloned();
    const { cwd } = copy;
    const { ran, plant, started } = programs();
    await commit(cwd, "own.txt", "own", "own work");
    const library = join(cwd, "library");
    mkdirSync(library);
    await inside(library, "init", "--quiet");
    await commit(library, "part.txt", "part", "a part");
    writeFileSync(join(cwd, ".gitmodules"), SUBMODULE);
    writeFileSync(join(cwd, ".gitattributes"), "* filter=planted diff=planted\n");
    writeFileSync(join(library, ".gitattributes"), "* filter=planted diff=planted\n");
    await inside(cwd, "add", "library", ".gitmodules");
    await inside(cwd, ...ME, "commit", "--quiet", "-m", "takes the library");
    for (const dir of [cwd, library]) {
      await plant(dir);
      writeFileSync(join(dir, "draft.txt"), "a draft");
    }
    writeFileSync(join(cwd, "own.txt"), "edited");
    // As long as it was, so that git compares the text, through the filter, and not the length alone.
    writeFileSync(join(library, "part.txt"), "trap");
    // The planted programs do start for a git that reads the folder's own settings.
    await inside(cwd, "status", "--porcelain");
    expect(started()).not.toEqual([]);
    rmSync(ran);

    const said = await git(cwd, ["status", "--porcelain"], { trim: false });
    expect(said.split("\n").sort()).toEqual([
      "",
      " M library",
      " M own.txt",
      "?? .gitattributes",
      "?? draft.txt",
    ]);
    expect(await git(cwd, ["diff"])).toContain("+edited");
    await git(cwd, ["log", "-p", "-1"]);
    expect(await git(library, ["status", "--porcelain"], { trim: false })).toBe(
      " M part.txt\n?? .gitattributes\n?? draft.txt\n",
    );
    expect(await git(library, ["diff"])).toContain("+trap");
    await git(cwd, ["fetch", "--quiet", "ssh://forge.example/shop.git"]).catch(() => "");
    await syncTaskClone(cwd);
    expect(await workspace.taskWorkStatus(copy, { strict: true })).toMatchObject({ dirty: true });
    expect(await workspace.retireTaskWorktree(copy)).toMatchObject({ outcome: "removed" });
    expect(started()).toEqual([]);
    const kept = keptRefFor("aabbccdd");
    expect(await git(repo, ["show", `${kept}:own.txt`])).toBe("edited");
    expect(await git(repo, ["show", `${kept}:draft.txt`])).toBe("a draft");
  });

  it("stages every file as git's own way does", async () => {
    const { copy } = await cloned();
    const { cwd } = copy;
    await commit(cwd, "gone.txt", "gone", "a file to remove");
    await commit(cwd, "turns.txt", "a file", "a file to turn into a folder");
    mkdirSync(join(cwd, "linked"));
    await commit(cwd, "linked/away.txt", "away", "a file in a folder to turn into a link");
    await commit(cwd, "empties.txt", "a file", "a file to turn into an empty folder");
    for (const path of ["gone.txt", "turns.txt", "linked", "empties.txt"])
      rmSync(join(cwd, path), { recursive: true });
    symlinkSync(scratchDir("infinitary-linked-"), join(cwd, "linked"));
    mkdirSync(join(cwd, "empties.txt"));
    mkdirSync(join(cwd, "turns.txt"));
    writeFileSync(join(cwd, "turns.txt", "now.txt"), "a folder's");
    writeFileSync(join(cwd, "run.sh"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(cwd, "a name\nin two lines"), "odd");
    writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(cwd, "ignored.txt"), "left out");
    const nested = join(cwd, "nested");
    mkdirSync(nested);
    await inside(nested, "init", "--quiet");
    await commit(nested, "part.txt", "part", "a part");
    const app = { env: { GIT_INDEX_FILE: join(scratchDir("infinitary-index-"), "index") } };
    const theirs = {
      env: { GIT_INDEX_FILE: join(scratchDir("infinitary-index-"), "index") },
      cloneOwnSettings: true as const,
    };
    const trees = [];
    for (const options of [app, theirs]) {
      await git(cwd, ["read-tree", "HEAD"], options);
      await git(cwd, ["add", "-A"], options);
      trees.push(await git(cwd, ["write-tree"], options));
    }
    expect(trees[0]).toBe(trees[1]);
    expect(
      (await git(cwd, ["ls-tree", "-r", "--name-only", trees[0] ?? ""])).split("\n"),
    ).toContain("turns.txt/now.txt");
  });

  it("reads no repository a link leads to from inside it, and refuses to without its kept settings", async () => {
    const { paths, repo, copy } = await cloned();
    symlinkSync(repo, join(copy.cwd, "elsewhere"));
    await expect(git(join(copy.cwd, "elsewhere"), ["status"])).rejects.toThrow("leads out of");
    mkdirSync(join(copy.cwd, "borrowed"));
    writeFileSync(join(copy.cwd, "borrowed", ".git"), `gitdir: ${join(repo, ".git")}\n`);
    await expect(git(join(copy.cwd, "borrowed"), ["status"])).rejects.toThrow("does not hold");
    rmSync(join(paths.worktreesDir, ".clone-settings"), { recursive: true });
    await expect(git(copy.cwd, ["status"])).rejects.toThrow("are gone");
  });

  // The review of INF-18976: git writes an index, a ref and its log through a link, so one a
  // command inside left would have the app write over any file of the person's.
  it("writes over no file a link inside leads to, whatever the app writes there", async () => {
    const { workspace, repo, copy } = await cloned();
    const { cwd } = copy;
    const own = await commit(cwd, "own.txt", "own", "own work");
    writeFileSync(join(cwd, "edit.txt"), "not committed");
    const theirs = scratchDir("infinitary-theirs-");
    const planted = async (name: string, asked: () => Promise<unknown>) => {
      const at = join(cwd, ".git", name);
      const file = join(theirs, "file");
      writeFileSync(file, "a person's");
      const before = existsSync(at) ? readFileSync(at) : undefined;
      rmSync(at, { force: true });
      symlinkSync(file, at);
      const said = await asked().then(
        () => "written",
        (caught: Error) => caught.message,
      );
      expect(readFileSync(file, "utf8"), name).toBe("a person's");
      rmSync(at);
      if (before) writeFileSync(at, before);
      return said;
    };
    // The names the app's own indexes had, which a command inside could foresee, are read no more.
    expect(await planted("infinitary-kept-index", () => worktreeTree(cwd, own))).toBe("written");
    // One is where no command inside sees it, so none can put a link in its place meanwhile.
    const inClone = readdirSync(join(cwd, ".git"));
    await withScratchIndex(cwd, async (index) => {
      await git(cwd, ["read-tree", own], { env: { GIT_INDEX_FILE: index } });
      expect(existsSync(index)).toBe(true);
      expect(readdirSync(join(cwd, ".git"))).toEqual(inClone);
    });
    const held = "holds a link";
    expect(await planted("index", () => git(cwd, ["write-tree"]))).toContain(held);
    expect(await planted("packed-refs", () => syncTaskClone(cwd))).toContain(held);
    const given = () => giveToClone(cwd, ["main"]);
    expect(await planted("logs/refs/heads/main", given)).toContain(held);
    symlinkSync(theirs, join(cwd, ".git", "refs", "infinitary"));
    await expect(giveToClone(cwd, [own])).rejects.toThrow(held);
    expect(readdirSync(theirs)).toEqual(["file"]);
    rmSync(join(cwd, ".git", "refs", "infinitary"));

    // Its work is still saved once the links are gone, and none of the app's files stay.
    expect(await workspace.retireTaskWorktree(copy)).toMatchObject({ outcome: "removed" });
    expect(await git(repo, ["show", `${keptRefFor("aabbccdd")}:edit.txt`])).toBe("not committed");
  });

  it("gives its branch's remote to the crewmate's git and the app's, through no link", async () => {
    const { copy } = await cloned();
    const { cwd, branch } = copy;
    const theirs = join(scratchDir("infinitary-theirs-"), "gitconfig");
    writeFileSync(theirs, "[user]\n\tname = A person\n");
    rmSync(join(cwd, ".git", "config"));
    symlinkSync(theirs, join(cwd, ".git", "config"));
    await bindCloneRemote(cwd, { origin: "https://forge.example/team/shop.git" }, branch);
    expect(readFileSync(theirs, "utf8")).toBe("[user]\n\tname = A person\n");
    for (const asked of [git(cwd, REMOTE), inside(cwd, ...REMOTE)])
      expect((await asked).split(" ")[1]).toBe("https://forge.example/team/shop.git");
  });
});
