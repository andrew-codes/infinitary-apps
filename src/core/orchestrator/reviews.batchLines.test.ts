import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { EMPTY_BATCH_RECORD } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Real git and a crew harness per case, as reviews.covered.test.ts (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

// A change its crewmate built on a waiting batch's version, without being
// told to rebuild there, counted that version's other changes as its own on
// the review round once the batch moved on to a newer version: +61,580 -9,440 for a 9-file, +96 -11 change. The round
// counts from the versions the merge card counts from (`changeCountFrom`).
describe("a review round on a change built on a waiting batch version", () => {
  it("counts only the change's own lines", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const harness = setup(builder, { realWorkspace: true, crewmates: [reviewer] });
      const { repo: view } = await harness.repos.setup({
        kind: "adopt",
        path: repo.dir,
        name: repo.name,
      });
      harness.repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId, started } = await harness.supervisor.intake.commission({
        title: "Trim the meter words",
        intent: intentOf("trim the meter words"),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await started;
      await tick();
      const task = harness.tasks.get(taskId);
      const worktree = task?.worktreeDir;
      if (!task || !worktree) throw new Error(`${taskId} has no working copy yet.`);
      const git = (dir: string, ...args: string[]) =>
        execFileSync(
          "git",
          ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
          { encoding: "utf8" },
        ).trim();
      const main = git(repo.dir, "rev-parse", "main");
      git(repo.dir, "checkout", "-q", "-b", "infinitary/batch/one", "main");
      const others = Array.from({ length: 40 }, (_, n) => `export const reading${n} = ${n};`);
      writeFileSync(join(repo.dir, "readings.ts"), `${others.join("\n")}\n`);
      git(repo.dir, "add", "readings.ts");
      git(repo.dir, "commit", "-q", "-m", "feat: add the readings");
      const version = git(repo.dir, "rev-parse", "HEAD");
      // The batch then moves on to a newer version that the change does not hold.
      writeFileSync(join(repo.dir, "units.ts"), "export const unit = 'kWh';\n");
      git(repo.dir, "add", "units.ts");
      git(repo.dir, "commit", "-q", "-m", "feat: add the units");
      const newer = git(repo.dir, "rev-parse", "HEAD");
      git(repo.dir, "checkout", "-q", "main");
      git(worktree, "reset", "-q", "--hard", version);
      writeFileSync(join(worktree, "meter.ts"), "export const meter = 'short';\n");
      git(worktree, "add", "meter.ts");
      git(worktree, "commit", "-q", "-m", "fix: trim the meter words");
      const head = git(worktree, "rev-parse", "HEAD");
      const member = (taskId: string, commit: string, title: string) => ({
        taskId,
        branch: `inf/${taskId}`,
        head: commit,
        commit,
        title,
        body: `${title}.`,
        at: 1,
      });
      harness.repos.recordBatch(view.id, {
        ...EMPTY_BATCH_RECORD,
        open: {
          branch: "infinitary/batch/one",
          head: newer,
          base: main,
          since: 1,
          members: [
            member("readings", version, "Add the readings"),
            member("units", newer, "Add the units"),
          ],
          earlier: [{ head: version, members: [{ taskId: "readings", head: version }] }],
        },
      });

      const review = await harness.supervisor.intake.commission({
        title: "Review",
        intent: intentOf("trim the meter words"),
        shape: { review_of: taskId },
      });
      await review.started;

      const delivery = harness.tasks.get(review.taskId)?.delivery;
      expect(delivery?.headSha).toBe(head);
      expect(delivery?.reviewLines).toEqual({ added: 1, deleted: 0 });
    } finally {
      repo.dispose();
    }
  });
});
