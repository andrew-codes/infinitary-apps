import { spawn } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { WorkspaceService } from "./workspaceService";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Formal verification, bounded check (docs/project-files.md, "Reading the
 * files": a repository's files are read at its default branch's commit): a
 * project-files look that fetches nothing answers the commit a full read of
 * the default branch gives, whatever one ref moved since its last look. Since
 * INF-15981 a look lists those refs in one git, reads origin's `HEAD` from
 * its file, and answers its last head while both are unchanged; since
 * INF-16816 it first reads the files git keeps those refs in, with no git,
 * and answers its last head while they are unchanged.
 *
 * The bound: ten start states, one for each way the head is decided with
 * an origin and without one, and from each, every one-step move of a branch
 * ref (main, master, develop and the checked-out feature branch, here and at
 * origin), of origin's `HEAD` and of the checked-out branch. Each move is
 * looked at from a look that read the start once and, where the start's
 * branch is neither main nor master, from one that read it twice, since such
 * a branch is listed only from the second read on; a start on main or master
 * keeps the same after either. Every case runs in two tests: one with each
 * ref in its own file, as git writes a moved ref, and one with git packing
 * every ref into `packed-refs` after each write, so a move or a move back
 * lands in that one file. The expected commit is worked out from the state
 * this file wrote, by the rule `dispatchBase` and `defaultBranchName`
 * document.
 */

const BRANCHES = [
  "heads/main",
  "origin/main",
  "heads/master",
  "origin/master",
  "heads/develop",
  "origin/develop",
  "heads/feature",
] as const;
type Branch = (typeof BRANCHES)[number];
/** B and D each build on A alone, so neither holds the other. */
type Commit = "A" | "B" | "D";
type State = {
  /** Whether the folder has a remote named origin. */
  origin: boolean;
  /** The branch origin's `HEAD` names, when it has one. */
  originHead?: "main" | "master" | "develop";
  head: "feature" | "develop";
  refs: Partial<Record<Branch, Commit>>;
};

const NEXT: Record<Commit, Commit> = { A: "B", B: "D", D: "A" };

const STARTS: [string, State][] = [
  [
    "origin names main, origin's main ahead",
    {
      origin: true,
      originHead: "main",
      head: "feature",
      refs: { "heads/main": "A", "origin/main": "B", "heads/develop": "A", "heads/feature": "A" },
    },
  ],
  [
    "origin names develop, the local develop ahead",
    {
      origin: true,
      originHead: "develop",
      head: "feature",
      refs: {
        "heads/main": "A",
        "origin/main": "A",
        "heads/develop": "B",
        "origin/develop": "A",
        "heads/feature": "A",
      },
    },
  ],
  [
    "origin names develop, which only this folder has",
    {
      origin: true,
      originHead: "develop",
      head: "feature",
      refs: { "heads/main": "A", "origin/main": "A", "heads/develop": "B", "heads/feature": "D" },
    },
  ],
  [
    "main here and at origin, the local main ahead",
    {
      origin: true,
      head: "feature",
      refs: {
        "heads/main": "B",
        "origin/main": "A",
        "heads/master": "A",
        "heads/develop": "A",
        "heads/feature": "A",
      },
    },
  ],
  [
    "master only, diverged from origin's",
    {
      origin: true,
      head: "feature",
      refs: {
        "heads/master": "D",
        "origin/master": "B",
        "heads/develop": "A",
        "heads/feature": "A",
      },
    },
  ],
  [
    "origin names master, which origin lacks",
    {
      origin: true,
      originHead: "master",
      head: "feature",
      refs: {
        "heads/main": "B",
        "origin/main": "A",
        "heads/master": "A",
        "heads/develop": "D",
        "heads/feature": "A",
      },
    },
  ],
  [
    "no main or master, the checked-out branch decides",
    {
      origin: true,
      head: "feature",
      refs: { "heads/develop": "B", "origin/develop": "A", "heads/feature": "D" },
    },
  ],
  [
    "no origin, main",
    {
      origin: false,
      head: "feature",
      refs: { "heads/main": "B", "heads/master": "A", "heads/develop": "A", "heads/feature": "A" },
    },
  ],
  [
    "no origin, master",
    {
      origin: false,
      head: "feature",
      refs: { "heads/master": "B", "heads/develop": "A", "heads/feature": "A" },
    },
  ],
  [
    "no origin, the checked-out branch decides",
    {
      origin: false,
      head: "feature",
      refs: { "heads/develop": "A", "heads/feature": "B" },
    },
  ],
];

/** Every state one step from `start`. */
function moves(start: State): State[] {
  const moved: State[] = [];
  for (const branch of BRANCHES) {
    const now = start.refs[branch];
    const values =
      now === undefined
        ? ["B" as const]
        : branch === `heads/${start.head}`
          ? [NEXT[now]]
          : [NEXT[now], undefined];
    for (const value of values) moved.push({ ...start, refs: { ...start.refs, [branch]: value } });
  }
  for (const declared of [undefined, "main", "master", "develop"] as const)
    if (declared !== start.originHead) moved.push({ ...start, originHead: declared });
  if (start.refs["heads/develop"] && start.head !== "develop")
    moved.push({ ...start, head: "develop" });
  return moved;
}

/** origin's declared default, else main or master where either is, else the checked-out one. */
function branchOf(state: State): string {
  const known = (name: string) =>
    state.refs[`heads/${name}` as Branch] !== undefined ||
    state.refs[`origin/${name}` as Branch] !== undefined;
  return state.originHead ?? ["main", "master"].find(known) ?? state.head;
}

/**
 * On that branch, with an origin the head is origin's commit unless the local
 * one is strictly ahead of it; without, the local one; with neither, the
 * checked-out commit.
 */
function expectedHead(state: State): Commit {
  const name = branchOf(state);
  const local = state.refs[`heads/${name}` as Branch];
  const remote = state.origin ? state.refs[`origin/${name}` as Branch] : undefined;
  const localAhead = local !== undefined && remote === "A" && local !== "A";
  if (remote !== undefined && !localAhead) return remote;
  return local ?? (state.refs[`heads/${state.head}`] as Commit);
}

const refOf = (branch: Branch) =>
  branch.startsWith("heads/") ? `refs/${branch}` : `refs/remotes/${branch}`;

function moveText(from: State, to: State): string {
  const said: string[] = [];
  for (const branch of BRANCHES)
    if (from.refs[branch] !== to.refs[branch])
      said.push(`${branch} ${from.refs[branch] ?? "absent"} to ${to.refs[branch] ?? "absent"}`);
  if (from.originHead !== to.originHead)
    said.push(`origin's HEAD ${from.originHead ?? "absent"} to ${to.originHead ?? "absent"}`);
  if (from.head !== to.head) said.push(`HEAD ${from.head} to ${to.head}`);
  return said.join(", ");
}

/**
 * Runs git without holding the worker, so the other start states' looks go on meanwhile.
 * Only a git given input gets a stdin pipe: on Linux, ending a pipe after a git that never read it
 * exited throws EPIPE outside any test.
 */
function run(dir: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const argv = ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args];
    const child =
      input === undefined
        ? spawn("git", argv, { stdio: ["ignore", "pipe", "pipe"] })
        : spawn("git", argv, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(stdout.trim())
        : reject(new Error(`git ${args[0]} exited ${code}: ${stderr}`)),
    );
    child.stdin?.end(input);
  });
}

/** A folder whose commits A, B and D no branch holds yet, checked out on feature with no origin. */
async function folder(): Promise<{ dir: string; sha: Record<Commit, string> }> {
  const dir = scratchDir("infinitary-project-heads-");
  await run(dir, ["init", "--quiet", "--initial-branch=feature"]);
  const tree = await run(dir, ["mktree"], "");
  const a = await run(dir, ["commit-tree", tree, "-m", "A"]);
  const b = await run(dir, ["commit-tree", tree, "-p", a, "-m", "B"]);
  const d = await run(dir, ["commit-tree", tree, "-p", a, "-m", "D"]);
  return { dir, sha: { A: a, B: b, D: d } };
}

const BARE: State = { origin: false, head: "feature", refs: {} };

/** How a write leaves the refs: each in its own file, or all packed into `packed-refs`. */
type Refs = "files" | "packed";

/** Moves the folder from `from` to `to`, writing only what differs, and packs every ref for `packed`. */
async function write(
  dir: string,
  sha: Record<Commit, string>,
  from: State,
  to: State,
  refs: Refs,
): Promise<void> {
  const lines = BRANCHES.flatMap((branch) => {
    const value = to.refs[branch];
    if (value === from.refs[branch]) return [];
    return [value ? `update ${refOf(branch)} ${sha[value]}` : `delete ${refOf(branch)}`];
  });
  if (lines.length > 0)
    await run(dir, ["update-ref", "--no-deref", "--stdin"], `${lines.join("\n")}\n`);
  if (to.originHead !== from.originHead)
    await run(
      dir,
      to.originHead
        ? ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${to.originHead}`]
        : ["update-ref", "--no-deref", "-d", "refs/remotes/origin/HEAD"],
    );
  if (to.head !== from.head) await run(dir, ["symbolic-ref", "HEAD", `refs/heads/${to.head}`]);
  if (to.origin !== from.origin)
    await run(
      dir,
      to.origin
        ? ["config", "remote.origin.url", "https://example.com/project.git"]
        : ["config", "--unset", "remote.origin.url"],
    );
  if (refs === "packed") await run(dir, ["pack-refs", "--all"]);
}

describe("a project-files look over every one-step move", { timeout: 145_000 }, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // One test for each way of keeping refs, so each carries one budget's work (docs/test-cohorts.md, "Budgets").
  for (const refs of ["files", "packed"] as const)
    it(`answers what a full read of the default branch gives, from a look that read the start once or twice, with refs ${refs === "files" ? "in their own files" : "packed"}`, async () => {
      vi.stubEnv("HOME", scratchDir("infinitary-project-heads-home-"));
      vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
      vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
      const wrong: string[] = [];
      let looked = 0;
      // Each start state has its own folder, so they run side by side.
      const lookFrom = async ([label, start]: [string, State]) => {
        const { dir, sha } = await folder();
        const named = new Map(Object.entries(sha).map(([commit, id]) => [id, commit]));
        await write(dir, sha, BARE, start, refs);
        const check = async (service: WorkspaceService, state: State, when: string) => {
          looked += 1;
          const answered = await service.projectFilesHead(dir, false);
          const expected = expectedHead(state);
          if (answered !== sha[expected])
            wrong.push(
              `${label}, refs ${refs}, ${when}: answered ${named.get(answered) ?? answered}, a full read gives ${expected}`,
            );
        };
        for (const reads of ["main", "master"].includes(branchOf(start)) ? [1] : [1, 2]) {
          for (const moved of moves(start)) {
            const service = new WorkspaceService({} as never, { pool: false });
            for (let read = 1; read <= reads; read++)
              await check(service, start, `read ${read} of the start`);
            await write(dir, sha, start, moved, refs);
            await check(service, moved, `${reads} read(s), then ${moveText(start, moved)}`);
            await write(dir, sha, moved, start, refs);
            await check(
              service,
              start,
              `${reads} read(s), then ${moveText(start, moved)} and back`,
            );
          }
        }
      };
      await Promise.all(STARTS.map(lookFrom));
      expect(wrong.sort()).toEqual([]);
      expect(looked).toBeGreaterThan(0);
    });
});
