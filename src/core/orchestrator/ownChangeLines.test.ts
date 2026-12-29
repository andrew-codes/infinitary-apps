import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mergeApproval } from "../../../tests/helpers/mergeApproval";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { appPathsFor } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";
import { seedProject } from "../workspace/seedProject";
import type { ApprovedVersion } from "../workspace/stackedBase";
import { WorkspaceService } from "../workspace/workspaceService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { ownChangeLines } from "./ownChangeLines";
import { SettleFacts } from "./settleCardFacts";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The slowest case chains real git and two readings: 1.2 s at its fastest (docs/test-cohorts/own-change-lines.md).
vi.setConfig({ testTimeout: 10_000 });

/** The Lines cell's words in the open, with its markup taken off. */
const linesCell = (strip: string | undefined) =>
  strip?.match(/<span data-fact="lines"[^>]*>(.*?<\/span>)<\/span>/)?.[1]?.replace(/<[^>]*>/g, "");

/** A change that adds 7 lines, built by hand on another task's change, whose approval covers its two versions. */
async function stackedChange() {
  const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-stacked-lines-")));
  const repoDir = await workspace.ensureDefaultRepo();
  const commit = async (title: string, file: string, lines: number) => {
    writeFileSync(join(repoDir, file), "month,total\n".repeat(lines));
    await git(repoDir, ["add", "--all"]);
    await git(repoDir, ["commit", "-m", title]);
    return git(repoDir, ["rev-parse", "HEAD"]);
  };
  await git(repoDir, ["switch", "-c", "inf/exports"]);
  const clicked = await commit("feat(export): add the exports", "exports.csv", 400);
  const repaired = await commit("feat(export): keep the exports' order", "order.csv", 60);
  await git(repoDir, ["switch", "-c", "inf/totals"]);
  const offered = await commit("feat(export): add the totals", "totals.csv", 7);

  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  seedProject(db, {
    id: "meter",
    name: "meter",
    path: repoDir,
    origin: "https://github.com/acme/meter.git",
    delivery: "queue-pr",
  });
  const seedChange = (id: string, title: string, branch: string) => {
    const worktreeDir = join(scratchDir("infinitary-stacked-lines-copy-"), id);
    mkdirSync(worktreeDir);
    seedTask(tasks, { id, title, status: "idle", repoId: "meter", repoDir, branch, worktreeDir });
  };
  seedChange("exports", "Add the exports", "inf/exports");
  seedChange("totals", "Add the totals", "inf/totals");
  const approval = mergeApproval("meter", [clicked, repaired]);
  seedDelivery(tasks, "exports", {
    mode: "queue-pr",
    headSha: repaired,
    mergeAuthorization: approval,
  });
  seedDelivery(tasks, "totals", { mode: "queue-pr", headSha: offered });
  const facts = new SettleFacts(
    { tasks, workspace, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
    {
      now: () => 3_000,
      taskDelivery: () => "queue-pr",
      reviewOpen: () => false,
    },
  );
  return { workspace, repoDir, tasks, facts, approval, repaired, offered };
}

// INF-17151, the captain under a merge card that showed the 46,749 lines of the approved work
// under a change of 133: "so many lines??". The change named no part it started on: its
// crewmate had built it on another task's approved version by hand.
it("a merge card shows only the lines a change adds to another task's approved version", async () => {
  const { tasks, facts, approval } = await stackedChange();
  // Each drawing starts a reading; the next one shows it, as the app's own refresh does.
  await expect.poll(() => linesCell(facts.strip("totals"))).toBe("+7 −0");

  // The approval withdrawn, the merge would carry the exports too, so the card counts them.
  seedDelivery(tasks, "exports", { mergeAuthorization: { ...approval, status: "revoked" } });
  await expect.poll(() => linesCell(facts.strip("totals"))).toBe("+467 −0");
});

// INF-17160, the same card after the change takes in newer main. Once main holds the work under
// the change, main may move on from it, and what main removed since is no line of the change.
it("a merge card shows only a change's own lines once main holds the work under it and removed part of it", async () => {
  const { repoDir, tasks, facts, approval, repaired } = await stackedChange();
  await git(repoDir, ["switch", "main"]);
  await git(repoDir, ["merge", "--squash", repaired]);
  await git(repoDir, ["commit", "-m", "feat(export): add the exports"]);
  const landed = await git(repoDir, ["rev-parse", "HEAD"]);
  await git(repoDir, ["rm", "--quiet", "order.csv"]);
  await git(repoDir, ["commit", "-m", "fix(export): drop the exports' order"]);
  await git(repoDir, ["switch", "inf/totals"]);
  await git(repoDir, ["merge", "--no-commit", "main"]);
  await git(repoDir, ["rm", "--quiet", "--force", "order.csv"]);
  await git(repoDir, ["commit", "-m", "chore: take in main"]);
  seedDelivery(tasks, "exports", {
    mergeAuthorization: {
      ...approval,
      status: "consumed",
      receipt: { head: repaired, sha: landed, at: 2_500 },
    },
  });
  seedDelivery(tasks, "totals", { headSha: await git(repoDir, ["rev-parse", "HEAD"]) });
  await expect.poll(() => linesCell(facts.strip("totals"))).toBe("+7 −0");
});

// INF-17160: a computer from before replayed-line-count.md would try each version it is named by
// itself, so it hears only of those it said are under the change.
it("a computer that finds no replayed work is asked only about versions it named", async () => {
  const { workspace, tasks, repaired, offered } = await stackedChange();
  const record = tasks.get("totals");
  if (!record) throw new Error("The change has no record.");
  const first = { base: "1".repeat(40), added: 467, deleted: 0 };
  const asked: (readonly ApprovedVersion[] | undefined)[] = [];
  const count = (commitsUnder: string[]) =>
    ownChangeLines(
      {
        tasks,
        workspace,
        machines: {
          revision: async (
            _machine,
            _task,
            _head,
            _builtOn,
            _batches,
            _fresh,
            _since,
            countFrom,
          ) => {
            asked.push(countFrom);
            return { headSha: offered, changedFiles: [] };
          },
        },
      },
      record,
      {
        head: offered,
        batchBases: [],
        there: {
          machine: "computer",
          reading: { headSha: offered, changedFiles: [], commitsUnder, changeLines: first },
        },
      },
    );
  expect(await count(["9".repeat(40)])).toEqual(first);
  expect(asked).toEqual([]);
  await count([repaired]);
  expect(asked).toEqual([[{ head: repaired }]]);
});
