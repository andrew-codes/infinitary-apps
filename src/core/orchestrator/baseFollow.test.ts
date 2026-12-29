import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { OwnPullHost } from "../../../tests/helpers/batchHost";
import { BRANCH, home, REPO, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { LEFT_OUT_WORDS } from "../batches/combine";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { approvedBaseCandidates, approvedChangeBase, followBase } from "./baseFollow";
import { lineageFacts } from "./checkChangeTool";
import { renderRepairAssessmentBrief } from "./intentBrief";
import { unaccountedPaths } from "./mergeAuthorization";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git in a scratch repository, the slowest
// test took 2.4 s on the Mac, five times that rounded up.
vi.setConfig({ testTimeout: 12_000 });

// Intent: INF-5269's approved plan, part 3, "Follow the part under it": a part built on
// another part's approved version moves its recorded base to that part's newer approved
// version once its own version holds it, a merge card at a version that does not is
// refused in the batch line's words, and a kept approval's repair onto that newer version
// compares paths against the version the part was approved on.

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

function commit(repo: string, file: string, text: string, subject: string): string {
  writeFileSync(join(repo, file), text);
  run(repo, "add", file);
  run(repo, "commit", "-m", subject);
  return run(repo, "rev-parse", "HEAD");
}

/**
 * A project whose first part was approved at `first`, the second part built on it at
 * `second`, and the first part then repaired onto a newer default branch at `newer`,
 * which the captain's kept approval covers: the second part replays its own commit onto
 * `newer` at `replayed`.
 */
function chain() {
  const repo = scratchDir("infinitary-base-follow-");
  run(repo, "init", "--initial-branch=main");
  run(repo, "config", "user.name", "Ada Crew");
  run(repo, "config", "user.email", "ada@example.com");
  commit(repo, "readme.md", "meter\n", "chore: start the meter");
  run(repo, "checkout", "-b", "inf/csv-export");
  const first = commit(repo, "export.ts", "export const csv = 1;\n", "feat: add the CSV export");
  run(repo, "checkout", "-b", "inf/export-panel");
  const second = commit(repo, "panel.ts", "export const panel = 1;\n", "feat: show the export");
  run(repo, "checkout", "main");
  commit(repo, "license.md", "MIT\n", "docs: add the license");
  run(repo, "checkout", "inf/csv-export");
  run(repo, "rebase", "main");
  const newer = run(repo, "rev-parse", "HEAD");
  run(repo, "checkout", "-b", "replayed", "inf/export-panel");
  run(repo, "rebase", "--onto", newer, first);
  const replayed = run(repo, "rev-parse", "HEAD");
  return { repo, first, second, newer, replayed };
}

function setup(facts: ReturnType<typeof chain>) {
  const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1_000, strict: true });
  const base = seedTask(tasks, {
    id: "base",
    title: "Add the CSV export",
    status: "completed",
    repoDir: facts.repo,
  });
  const later = seedTask(tasks, {
    id: "later",
    title: "Show the export in the panel",
    status: "completed",
    repoDir: facts.repo,
    repoId: "r1",
    shape: {
      kind: "implement",
      built_on: { task: base.key, branch: "inf/csv-export", head: facts.first },
    },
  });
  // The captain's kept approval of the first part covers its repair onto the newer default branch.
  seedDelivery(tasks, base.id, {
    mergeAuthorization: {
      version: 1,
      id: "approval-base",
      generation: 1,
      issuer: "captain",
      at: 1,
      card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
      target: {
        repoId: "r1",
        host: "github.com",
        owner: "example",
        name: "meter",
        branch: "inf/csv-export",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: facts.first,
      proceedWithOpen: false,
      status: "standing",
      lineage: [
        {
          fromHead: facts.first,
          toHead: facts.newer,
          newBase: run(facts.repo, "rev-parse", "main"),
          impact: "none",
          changedPaths: [],
          evidence: "brought up to date with the default branch",
          validation: "the unit tests",
          generation: 1,
          at: 2,
        },
      ],
    },
  });
  return { tasks, later };
}

describe("following the part under it", () => {
  it("refuses a version behind the part's newest approved version in the batch line's words", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    expect(await followBase(tasks, later.id, facts.second)).toBe(
      LEFT_OUT_WORDS.behindBase(facts.newer),
    );
    expect(tasks.get(later.id)?.shape?.built_on?.head).toBe(facts.first);
  });

  // INF-7706's approved plan, piece A (INF-6854): a version rebuilt on a batch that carries the
  // part's newest approved version, as one rewritten commit, is built on that part.
  it("takes a version rebuilt on a batch that carries the part's newest approved version", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    run(facts.repo, "checkout", "-b", "batch", "main");
    const batch = commit(
      facts.repo,
      "export.ts",
      "export const csv = 1;\n",
      "feat: add the CSV export (#31)",
    );
    const rebuilt = commit(
      facts.repo,
      "panel.ts",
      "export const panel = 1;\n",
      "feat: show the export",
    );
    expect(await followBase(tasks, later.id, rebuilt)).toBe(LEFT_OUT_WORDS.behindBase(facts.newer));
    const member = {
      taskId: "base",
      branch: "inf/csv-export",
      head: facts.newer,
      title: "feat: add the CSV export",
      body: "",
      at: 1,
      commit: batch,
    };
    const open = {
      branch: "infinitary-batch/3fa9c1d2",
      head: batch,
      base: run(facts.repo, "rev-parse", "main"),
      members: [member],
      since: 1,
    };
    const project = (record: BatchRecord) => ({
      get: (repoId: string) => (repoId === "r1" ? { batch: record } : undefined),
    });
    expect(
      await followBase(tasks, later.id, rebuilt, project({ ...EMPTY_BATCH_RECORD, open })),
    ).toBeUndefined();
    // A batch carrying an earlier version of the part is no such batch.
    const earlier = { ...open, members: [{ ...member, head: facts.first }] };
    expect(
      await followBase(tasks, later.id, rebuilt, project({ ...EMPTY_BATCH_RECORD, open: earlier })),
    ).toBe(LEFT_OUT_WORDS.behindBase(facts.newer));
  });

  // INF-18674: a review of another contributor's pull request, started in a working copy built
  // on an earlier review's approved version, offers that pull request at its own version: the
  // contributor's branch never held the earlier version, so nothing waits on it. One whose
  // branch does hold an earlier version of that part is still behind it.
  it("offers a contributor's pull request that holds no version of the part it started on", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    run(facts.repo, "checkout", "-b", "contributor", "main");
    const outside = commit(facts.repo, "pager.ts", "export const next = 1;\n", "feat: open next");
    seedDelivery(tasks, later.id, {
      checkTarget: {
        id: "review-1",
        kind: "github",
        host: "github.com",
        owner: "example",
        name: "meter",
        number: 1419,
        headSha: outside,
        headRepo: "contributor/meter",
        base: "main",
        branch: "new-badge",
        method: "squash",
        at: 1,
        title: "feat: open the next new card",
      },
    });
    expect(await followBase(tasks, later.id, outside)).toBeUndefined();
    expect(tasks.get(later.id)?.shape?.built_on?.head).toBe(facts.first);
    // Its branch holding the part's version it started on, but not the newer one, is behind.
    expect(await followBase(tasks, later.id, facts.second)).toBe(
      LEFT_OUT_WORDS.behindBase(facts.newer),
    );
  });

  it("moves the recorded base once the part's version holds the newer approved version", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    expect(await followBase(tasks, later.id, facts.replayed)).toBeUndefined();
    expect(tasks.get(later.id)?.shape?.built_on).toEqual({
      task: tasks.get("base")?.key,
      branch: "inf/csv-export",
      head: facts.newer,
    });
  });

  it("says nothing about a version this checkout does not hold", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    expect(await followBase(tasks, later.id, "f".repeat(40))).toBeUndefined();
    expect(tasks.get(later.id)?.shape?.built_on?.head).toBe(facts.first);
  });

  it("compares a repair onto the newer approved version with the version the part was approved on", async () => {
    const facts = chain();
    const question = {
      approvedHead: facts.second,
      fromHead: facts.second,
      toHead: facts.replayed,
      newBase: facts.newer,
    };
    const read = await lineageFacts(facts.repo, {
      ...question,
      builtOn: [facts.newer, facts.first],
    });
    if (!read.known) throw new Error(read.why);
    expect(read.baseInTo).toBe(true);
    expect(read.approvedPaths).toEqual(["panel.ts"]);
    expect(read.repairedPaths).toEqual(["panel.ts"]);
    expect(unaccountedPaths(read, [])).toEqual([]);
    // Read from where it leaves the newer version alone, the first part's paths would count.
    const unread = await lineageFacts(facts.repo, question);
    if (!unread.known) throw new Error(unread.why);
    expect(unaccountedPaths(unread, [])).toEqual(["export.ts"]);
  });

  // The captain's answer on the review's question: the repair's independent assessment
  // starts from the version the part was approved on.
  it("briefs a repair's assessment with the approved change read from the version the part was built on", async () => {
    const facts = chain();
    const { tasks, later } = setup(facts);
    const recorded = approvedBaseCandidates(tasks, later);
    expect(recorded).toEqual([facts.first]);
    const approvedBase = await approvedChangeBase(facts.repo, facts.second, facts.newer, recorded);
    expect(approvedBase).toBe(facts.first);
    const brief = renderRepairAssessmentBrief({
      builderTitle: "Show the export in the panel",
      change: "the change",
      approvedHead: facts.second,
      fromHead: facts.second,
      toHead: facts.replayed,
      newBase: facts.newer,
      approvedBase,
      paths: { approved: ["panel.ts"], repaired: ["panel.ts"] },
      evidence: "replayed onto the repaired export",
      validation: "the unit tests",
    });
    // The command the assessor runs reads only the part's own file.
    expect(brief).toContain(`git diff ${facts.first} ${facts.second}`);
    expect(run(facts.repo, "diff", "--name-only", approvedBase, facts.second)).toBe("panel.ts");
    expect(brief).not.toContain("git merge-base");
  });
});

// Intent: INF-17265's goal: "A conflict repair of a change its crewmate had built on another
// task's unmerged version compares only that change's own files, so the declaration need not
// name files other changes touched." INF-17102 was approved on another task's version it had
// moved onto by itself, which sat on a practice version, then rebuilt on the default branch.
describe("a repair of a change approved on another task's version no record names", () => {
  /** `stacked` is the number of the change's own request, when it has one, on the other task's branch. */
  function moved(stacked?: number) {
    const repo = scratchDir("infinitary-moved-onto-");
    run(repo, "init", "--initial-branch=main");
    run(repo, "config", "user.name", "Ada Crew");
    run(repo, "config", "user.email", "ada@example.com");
    commit(repo, "readme.md", "meter\n", "chore: start the meter");
    run(repo, "checkout", "-b", "practice");
    commit(repo, "chart.ts", "export const chart = 1;\n", "feat: draw the chart");
    run(repo, "checkout", "-b", "inf/csv-export");
    const theirs = commit(repo, "export.ts", "export const csv = 1;\n", "feat: add the CSV export");
    run(repo, "checkout", "-b", BRANCH);
    const approved = commit(repo, "panel.ts", "export const panel = 1;\n", "feat: show the export");
    run(repo, "checkout", "main");
    const base = commit(repo, "license.md", "MIT\n", "docs: add the license");
    run(repo, "checkout", "-b", "rebuilt");
    run(repo, "cherry-pick", approved);
    const repaired = run(repo, "rev-parse", "HEAD");
    const more = commit(repo, "legend.ts", "export const legend = 1;\n", "feat: add a legend");
    // The other task's version brought up to date, and the change replayed on it.
    run(repo, "checkout", "-b", "newer", base);
    run(repo, "cherry-pick", theirs);
    const newer = run(repo, "rev-parse", "HEAD");
    run(repo, "cherry-pick", approved);
    const onNewer = run(repo, "rev-parse", "HEAD");
    const host = new OwnPullHost(approved, BRANCH, stacked ?? 0);
    if (stacked)
      host.own = { title: "", body: "", base: "inf/csv-export", state: "open", merged: false };
    host.mainHead = base;
    host.branchTips.set("inf/csv-export", newer);
    const at = home({ dir: repo, head: approved, forge: host });
    insertTask(at.tasks, { id: "export01", repoId: REPO, branch: "inf/csv-export" });
    const { target } = standingApproval();
    const kept = (branch: string, head: string, prNumber?: number) =>
      standingApproval({
        target: { ...target, repoId: REPO, branch, prNumber },
        approvedHead: head,
      });
    seedDelivery(at.tasks, "export01", {
      headSha: theirs,
      mergeAuthorization: kept("inf/csv-export", theirs),
    });
    seedDelivery(at.tasks, TASK, {
      headSha: approved,
      ...(stacked
        ? {
            prNumber: stacked,
            prUrl: `https://github.com/acme/meter/pull/${stacked}`,
            prBase: "inf/csv-export",
          }
        : {}),
      mergeAuthorization: kept(BRANCH, approved, stacked),
    });
    const declare = (toHead: string, newBase = base) => {
      at.forge.pushed = toHead;
      return at.service.checkTool.checkForCrew(TASK, {
        conflictRepair: {
          fromHead: approved,
          toHead,
          newBase,
          impact: "none",
          changedPaths: [],
          evidence: "The same change on the newer base.",
          validation: "The unit tests.",
        },
      });
    };
    return { at, repaired, more, newer, onNewer, declare };
  }

  it("is accepted with no path named, though the approved version held the other changes' files", async () => {
    const { at, repaired, declare } = moved();
    expect(await declare(repaired)).toContain(
      `Repair accepted: the captain's kept merge approval now covers ${repaired}`,
    );
    expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization?.lineage).toMatchObject([
      { toHead: repaired, impact: "none", changedPaths: [] },
    ]);
  });

  // Intent: the independent review's finding on INF-18663: a request stacked on the other task's
  // branch goes where that branch's work goes, so that task's version still is the change's base.
  it("is accepted onto that task's newer version for a request stacked on its branch", async () => {
    const { at, newer, onNewer, declare } = moved(21);
    expect(await declare(onNewer, newer)).toContain(
      `Repair accepted: the captain's kept merge approval now covers ${onNewer}`,
    );
    expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization?.lineage).toMatchObject([
      { toHead: onNewer, newBase: newer, impact: "none", changedPaths: [] },
    ]);
  });

  it("is refused naming only the file the repair added", async () => {
    const { at, more, declare } = moved();
    expect(await declare(more)).toContain(
      "these paths differ from the approved change and the declaration does not name them: legend.ts. Name",
    );
    expect(at.tasks.get(TASK)?.delivery?.mergeAuthorization?.lineage).toEqual([]);
  });
});
