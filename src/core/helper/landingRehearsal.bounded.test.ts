import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { englishOf } from "@shared/i18n/said";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { commit } from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { git } from "../workspace/git";
import { WorkingCopies } from "./workingCopies";

// Formal verification, bounded check. Intent (INF-15289's approved plan, part 2, landing
// rehearsal): "a refused rehearsal changes nothing on either computer". The rule checked
// here, on the computer the task moves to: whatever its repository, branches, folders and
// disk hold, the move's rehearsal there (`WorkingCopies.rehearseMoveIn`) leaves every file
// under its work folder byte for byte as it was, refused or not, and answers the refusal
// each state calls for. Every case of the bound below runs on the real code with real git.

// Integration budget (docs/test-cohorts.md, "Budgets"): one template of real git
// repositories copied for each of 112 cases.
vi.setConfig({ testTimeout: 120_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TASK = "t-moving";
const BRANCH = "inf/blue-footer-t-mov";
const PROJECT = "website";

/** Each state a branch of the task's name can be in where it moves. */
const BRANCHES = [
  "none",
  "own-behind",
  "own-extra",
  "unmarked-behind",
  "unmarked-extra",
  "other-task",
  "checked-out",
] as const;
/** What is at the task's working-copy path there: nothing, a plain folder, or a working copy at the moved commit or another. */
const FOLDERS = ["none", "plain", "copy-at-moved", "copy-elsewhere"] as const;
const HEADS = ["here", "not-here"] as const;
const SPACE = ["enough", "short"] as const;

type Case = {
  branch: (typeof BRANCHES)[number];
  folder: (typeof FOLDERS)[number];
  head: (typeof HEADS)[number];
  space: (typeof SPACE)[number];
};

/**
 * The answer each state calls for, worked out from the rule's words in
 * docs/helper.md ("A move's rehearsal"), never from the code: no room
 * refuses first; a folder of the task already there is taken only as a
 * working copy at the moved commit, so a plain folder or a working copy at
 * another commit refuses; a branch of another task's, or one checked out elsewhere, refuses;
 * one holding a commit the moved work lacks refuses where the moved commit
 * is there, and is left for the home to read where it is not.
 */
function expected(each: Case): string {
  if (each.space === "short") return "refused:space";
  if (each.folder === "plain" || each.folder === "copy-elsewhere") return "refused:path";
  if (each.folder === "copy-at-moved") return each.head === "here" ? "takes" : "refused:path";
  if (each.branch === "none") return "takes";
  if (each.branch === "other-task" || each.branch === "checked-out") return "refused:branch";
  if (each.head === "not-here") return "unread";
  return each.branch.endsWith("extra") ? "refused:branch" : "takes";
}

let template: string;
let base: string;
let head: string;
let unseen: string;
let extra: string;

/**
 * A computer's work folder with the project's repository as a move makes
 * it for a project the home keeps only on itself: `base`, then `head` the
 * moved work is at; `unseen`, a later commit that never reached it; and
 * `extra`, a commit made there from `base` that the moved work lacks.
 */
beforeAll(async () => {
  const seed = scratchDir("rehearsal-seed-");
  await git(seed, ["init", "--quiet", "-b", "main"]);
  writeFileSync(join(seed, "index.html"), "<footer>plain</footer>\n");
  base = await commit(seed, "feat: a footer");
  writeFileSync(join(seed, "index.html"), "<footer>blue</footer>\n");
  head = await commit(seed, "feat: a blue footer");
  template = scratchDir("rehearsal-template-");
  const repo = join(template, "repos", `local-${PROJECT}`);
  mkdirSync(join(template, "repos"), { recursive: true });
  await git(template, ["clone", "--quiet", "--bare", seed, repo]);
  writeFileSync(join(seed, "index.html"), "<footer>navy</footer>\n");
  unseen = await commit(seed, "fix: a darker footer");
  await git(seed, ["switch", "--quiet", "-c", "teal", base]);
  writeFileSync(join(seed, "index.html"), "<footer>teal</footer>\n");
  extra = await commit(seed, "feat: a teal footer");
  await git(repo, ["fetch", "--quiet", seed, "teal:refs/heads/teal"]);
});

async function computerIn(each: Case): Promise<string> {
  const dir = scratchDir("rehearsal-case-");
  cpSync(template, dir, { recursive: true });
  const repo = join(dir, "repos", `local-${PROJECT}`);
  const tip = each.branch.endsWith("extra") ? extra : base;
  if (each.branch !== "none") await git(repo, ["branch", BRANCH, tip]);
  if (each.branch.startsWith("own"))
    await git(repo, ["config", `branch.${BRANCH}.infinitaryTask`, TASK]);
  if (each.branch === "other-task")
    await git(repo, ["config", `branch.${BRANCH}.infinitaryTask`, "t-another"]);
  if (each.branch === "checked-out")
    await git(repo, ["worktree", "add", "--quiet", join(dir, "elsewhere"), BRANCH]);
  if (each.folder === "plain") {
    mkdirSync(join(dir, "worktrees", TASK), { recursive: true });
    writeFileSync(join(dir, "worktrees", TASK, "notes.txt"), "left here\n");
  }
  if (each.folder.startsWith("copy"))
    await git(repo, [
      "worktree",
      "add",
      "--quiet",
      "--detach",
      join(dir, "worktrees", TASK),
      each.folder === "copy-at-moved" ? head : base,
    ]);
  return dir;
}

/** Every path under `dir` with its kind and, for a file, its bytes' digest. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) {
        out.push(`${path}/`);
        walk(path);
      } else out.push(`${path} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`);
    }
  };
  walk(dir);
  return out;
}

const cases: Case[] = BRANCHES.flatMap((branch) =>
  FOLDERS.flatMap((folder) =>
    HEADS.flatMap((head) => SPACE.map((space) => ({ branch, folder, head, space }))),
  ),
);

describe("a move's rehearsal on the computer it moves to", () => {
  it(`changes nothing there in any of the ${cases.length} states, and answers what each calls for`, async () => {
    const seen: string[] = [];
    for (const each of cases) {
      const dir = await computerIn(each);
      const copies = new WorkingCopies(dir, {
        pool: false,
        freeBytes: () => (each.space === "short" ? 200 * 1024 ** 2 : 50 * 1024 ** 3),
      });
      const before = snapshot(dir);
      const answer = await copies.rehearseMoveIn({
        task: TASK,
        project: { local: PROJECT },
        head: each.head === "here" ? head : unseen,
        branch: BRANCH,
        needBytes: 1024 ** 3,
      });
      const got = answer.outcome === "refused" ? `refused:${answer.kind}` : answer.outcome;
      seen.push(`${JSON.stringify(each)} ${got}`);
      expect(got, JSON.stringify(each)).toBe(expected(each));
      // INF-17558: the home's window words each refusal from the fact its English was worded from.
      if (answer.outcome === "refused")
        expect(answer.said && englishOf(answer.said), JSON.stringify(each)).toBe(answer.text);
      if (answer.outcome === "unread")
        expect(answer.tip).toBe(each.branch.endsWith("extra") ? extra : base);
      expect(snapshot(dir), JSON.stringify(each)).toEqual(before);
    }
    expect(seen).toHaveLength(BRANCHES.length * FOLDERS.length * HEADS.length * SPACE.length);
  });
});
