import { cpSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

/**
 * The rule (INF-16282): a review's copy that its reviewer left detached on
 * exactly its branch's commit, with no edit and no git operation waiting to
 * be finished, moves to the next assigned version on its branch, as a copy
 * still on its branch does; a copy with edits, or detached at any other
 * commit, is refused and left exactly as it was. A reviewer's own
 * `git checkout <sha>` of the version it was handed leaves the first kind.
 * Nor does a pass over resting files change the answer (INF-17839, INF-17840,
 * INF-18096): it trades each file for one with the same bytes, which leaves
 * what git saved of the file stale and is no edit.
 * A bounded check: every combination below starts a builder and a review of
 * its version through `WorkspaceService.createTaskWorktree` over real git,
 * changes the review's copy as the case says, commits the builder's next
 * version and hands it to the review as `ReviewReads.refreshReview` does.
 * The expected answer is worked out from what the case made, never from the
 * code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git on every case, about
// thirty gits a case and 42 cases in four lanes at once; each sweep is one
// test, so a test's budget is its whole sweep's.
vi.setConfig({ testTimeout: 35_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const LANES = 4;

/** As this project's own ignore file hides what its install generates. */
const GENERATED = "src/shared/i18n/messages.generated.ts";

type Case = {
  /** Where the copy's HEAD is when the next version comes. */
  head:
    | "on its branch"
    | "detached at its branch's commit"
    | "detached at an older commit"
    | "detached on a commit of its own";
  edit: "none" | "tracked" | "untracked";
  /** The ignored file an install generates outside the dependency tree. */
  generated: boolean;
  /** A `git bisect` started in the detached copy and not finished. */
  bisect: boolean;
};

function cases(): Case[] {
  const all: Case[] = [];
  for (const head of [
    "on its branch",
    "detached at its branch's commit",
    "detached at an older commit",
    "detached on a commit of its own",
  ] as const)
    for (const edit of ["none", "tracked", "untracked"] as const)
      for (const generated of [false, true])
        for (const bisect of head === "on its branch" ? [false] : [false, true])
          all.push({ head, edit, generated, bisect });
  return all;
}

function named(c: Case): string {
  return [
    c.head,
    `edit ${c.edit}`,
    c.generated ? "generated file" : "no generated file",
    c.bisect ? "bisect under way" : "no operation",
  ].join(", ");
}

function moves(c: Case): boolean {
  if (c.edit !== "none") return false;
  if (c.head === "on its branch") return true;
  return c.head === "detached at its branch's commit" && !c.bisect;
}

async function commitAll(dir: string, message: string): Promise<string> {
  await git(dir, ["add", "-A"]);
  await git(dir, [
    "-c",
    "user.name=Crewmate",
    "-c",
    "user.email=crew@localhost",
    "commit",
    "-q",
    "-m",
    message,
  ]);
  return git(dir, ["rev-parse", "HEAD"]);
}

/** A project where it lives, with one commit on `main`, and the home's clone of it. */
async function project(): Promise<string> {
  const root = scratchDir("infinitary-detached-review-");
  const origin = join(root, "origin.git");
  await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const seed = join(root, "seed");
  await git(root, ["clone", "--quiet", origin, seed]);
  writeFileSync(join(seed, "README.md"), "# meter\n");
  writeFileSync(join(seed, ".gitignore"), `node_modules/\n${GENERATED}\n`);
  await commitAll(seed, "chore: start the meter");
  await git(seed, ["push", "--quiet", "origin", "HEAD:main"]);
  const home = join(root, "home");
  await git(root, ["clone", "--quiet", origin, home]);
  return home;
}

/** Changes the review's copy at `cwd` as the case says, after its start install. */
async function leave(cwd: string, c: Case): Promise<void> {
  mkdirSync(join(cwd, "node_modules"), { recursive: true });
  writeFileSync(join(cwd, "node_modules", "meter.js"), "\n");
  if (c.generated) {
    mkdirSync(join(cwd, "src/shared/i18n"), { recursive: true });
    writeFileSync(join(cwd, GENERATED), "export {};\n");
  }
  const head = await git(cwd, ["rev-parse", "HEAD"]);
  // A reviewer names the version it was handed by its short sha.
  if (c.head === "detached at its branch's commit")
    await git(cwd, ["checkout", "-q", head.slice(0, 10)]);
  if (c.head === "detached at an older commit") await git(cwd, ["checkout", "-q", "HEAD~1"]);
  if (c.head === "detached on a commit of its own") {
    await git(cwd, ["checkout", "-q", "--detach"]);
    writeFileSync(join(cwd, "probe.ts"), "export const probe = 1;\n");
    await commitAll(cwd, "test: a reviewer's probe");
  }
  if (c.bisect) await git(cwd, ["bisect", "start"]);
  if (c.edit === "tracked") writeFileSync(join(cwd, "meter.ts"), "// a reviewer's scratch edit\n");
  if (c.edit === "untracked") writeFileSync(join(cwd, "notes.md"), "a reviewer's notes\n");
}

/**
 * Trades every tracked file in the copy for another with the same bytes,
 * permissions and times, as a pass over resting files does with a clone
 * (`shareFiles`, on a Mac only).
 */
async function tradeFiles(cwd: string): Promise<void> {
  const files = (await git(cwd, ["ls-files"])).split("\n");
  for (const file of files) {
    const twin = join(cwd, `${file}.twin`);
    cpSync(join(cwd, file), twin, { preserveTimestamps: true });
    renameSync(twin, join(cwd, file));
  }
  // Without this, a disk where the trade shows git nothing would pass every case.
  expect((await git(cwd, ["diff-files", "--name-only"])).split("\n")).toEqual(files);
}

async function stateOf(cwd: string, home: string, branch: string): Promise<string[]> {
  return [
    await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
    await git(cwd, ["rev-parse", "HEAD"]),
    await git(cwd, ["status", "--porcelain", "--ignored"]),
    await git(home, ["rev-parse", `refs/heads/${branch}`]),
  ];
}

describe("a review's copy detached on its branch's own commit moves to the next version", () => {
  async function sweep(traded: boolean): Promise<void> {
    const all = cases();
    expect(all).toHaveLength(42);
    await Promise.all(
      Array.from({ length: LANES }, async (_, lane) => {
        const home = await project();
        const paths = appPathsFor(scratchDir("infinitary-detached-review-home-"));
        const workspace = new WorkspaceService(paths, { pool: false });
        const builder = (await workspace.createTaskWorktree(`b${lane}`, home)).cwd;
        for (const [n, c] of all.filter((_, at) => at % LANES === lane).entries()) {
          const taskId = `r${lane}x${String(n).padStart(2, "0")}`;
          writeFileSync(join(builder, "meter.ts"), `export const unit = "kWh ${taskId}";\n`);
          const first = await commitAll(builder, `feat: meter for ${taskId}`);
          const review = await workspace.createTaskWorktree(taskId, home, { headSha: first });
          await leave(review.cwd, c);
          if (traded) await tradeFiles(review.cwd);
          writeFileSync(join(builder, "meter.ts"), `export const unit = "MWh ${taskId}";\n`);
          const next = await commitAll(builder, `fix: meter for ${taskId}`);
          const before = await stateOf(review.cwd, home, review.branch);
          const move = workspace.createTaskWorktree(
            taskId,
            home,
            { headSha: next, previousHead: first, copy: review.cwd },
            undefined,
            review.branch,
          );
          if (moves(c)) {
            const made = await move;
            expect(made.cwd, named(c)).toBe(review.cwd);
            expect(await stateOf(review.cwd, home, review.branch), named(c)).toEqual([
              review.branch,
              next,
              // git names an ignored file's top folder when nothing in it is tracked.
              c.generated ? "!! node_modules/\n!! src/" : "!! node_modules/",
              next,
            ]);
          } else {
            await expect(move, named(c)).rejects.toThrow();
            expect(await stateOf(review.cwd, home, review.branch), named(c)).toEqual(before);
          }
        }
      }),
    );
  }

  it("holds for every combination of where HEAD is, edit, generated file and operation under way", () =>
    sweep(false));

  it("holds for the same combinations once a pass over resting files traded the copy's files", () =>
    sweep(true));
});
