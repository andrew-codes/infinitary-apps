import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MergeRepairDeclaration } from "@shared/checkRepair";
import { describe, expect, it, vi } from "vitest";
import {
  approveFork,
  type ForkCard,
  onGitHub,
  onGitHubInBatches,
  openPull,
  publishForkStory,
} from "../../../tests/helpers/mergeReviewsHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { MergeGuard } from "./changeMerge";

// Each case chains the product's git and is not about the utility-QoS clamp, so what the
// product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// docs/test-cohorts.md, "Budgets": five times the whole file's 2.6 s on a Mac.
vi.setConfig({ testTimeout: 15_000 });

// Intent: INF-10872, found on INF-10827's review of an outside pull request. A review task
// on a computer that runs work merged main into the contributor's approved version and
// pushed the update to their fork, as docs/outside-intake.md, "Carrying it to the merge",
// says; its conflictRepair was refused because the update was "not a commit in this
// project's repository", and passed only once the crewmate pointed its own task branch at
// the update. The goal: the declaration passes without that.
describe("a contributor review's update declared from a computer that runs work", () => {
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@l", ...args])
      .toString()
      .trim();

  /**
   * The project's folder here, the repository where the project lives (a bare one standing
   * in for the host, keeping the pull request's head at `refs/pull/23/head` as GitHub does)
   * and the contributor's branch in the working copy on the other computer: the approved
   * version and the crew's update merging main into it live only there and at the host.
   * The approval came from a card naming the review, or from the saved-story card, whose
   * approval names its pull request alone.
   */
  async function placedForkReview(
    card: ForkCard = "review",
    way: "alone" | "in its batch" = "alone",
  ) {
    const { at, lined } =
      way === "alone" ? { at: await onGitHub(), lined: [] } : await onGitHubInBatches();
    const home = at.task.repoDir as string;
    const scratch = scratchDir("inf-fork-update-");
    const host = join(scratch, "host.git");
    // Named, so its clone checks out main where git's default branch is still master.
    execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", host]);
    // The checkout names the project's own address, which this computer's git reads from `host`.
    const address = "https://github.com/x/y.git";
    git(home, "remote", "add", "origin", address);
    git(home, "config", `url.${host}.insteadOf`, address);
    git(home, "push", "--quiet", "origin", "main");
    const there = join(scratch, "working-copy");
    execFileSync("git", ["clone", "--quiet", host, there]);
    git(there, "switch", "--quiet", "-c", "fix-rail-reflow-loop");
    writeFileSync(join(there, "railRoom.ts"), "export const fold = (room) => room < 320;\n");
    git(there, "add", "railRoom.ts");
    git(there, "commit", "--quiet", "-m", "fix(renderer): stop side panels folding and reopening");
    const approved = git(there, "rev-parse", "HEAD");
    git(there, "push", "--quiet", "origin", "HEAD:refs/pull/23/head");
    writeFileSync(join(home, "orbits.md"), "Formation-scaled radii.\n");
    git(home, "add", "orbits.md");
    git(home, "commit", "--quiet", "-m", "docs: formation-scaled radii");
    const newBase = git(home, "rev-parse", "HEAD");
    git(home, "push", "--quiet", "origin", "main");
    git(there, "pull", "--quiet", "--no-rebase", "--no-edit", "origin", "main");
    const update = git(there, "rev-parse", "HEAD");
    git(there, "push", "--quiet", "--force", "origin", "HEAD:refs/pull/23/head");

    at.tasks.placement.setDevice(at.task.id, "mini");
    at.host.pull = openPull({
      headRepo: "contributor/y",
      branch: "fix-rail-reflow-loop",
      headSha: approved,
      maintainerCanModify: true,
    });
    const review = await at.prepare();
    const story = card === "story" ? await publishForkStory(at, review) : undefined;
    approveFork(at, review, card);
    at.host.pull = { ...at.host.pull, headSha: update };
    const repair: MergeRepairDeclaration = {
      fromHead: approved,
      toHead: update,
      newBase,
      impact: "none",
      changedPaths: [],
      evidence: "a merge of main; git diff of the approved change and the update's is empty",
      validation: "the pull request's checks at the update",
    };
    const branchHeads = () =>
      execFileSync("git", ["-C", home, "for-each-ref", "--format=%(objectname)", "refs/heads/"])
        .toString()
        .trim();
    return { at, home, approved, update, newBase, repair, branchHeads, story, lined };
  }

  it("keeps the captain's approval for the update, read from the pull request's head where the project lives", async () => {
    const { at, home, approved, update, newBase, repair, branchHeads } = await placedForkReview();
    const branchesBefore = branchHeads();
    expect(spawnSync("git", ["-C", home, "cat-file", "-e", `${update}^{commit}`]).status).not.toBe(
      0,
    );

    const said = await at.service.checkTool.checkForCrew(at.task.id, { conflictRepair: repair });

    expect(said).toContain(
      `Repair accepted: the captain's kept merge approval now covers ${update}`,
    );
    expect(at.tasks.get(at.task.id)?.delivery?.mergeAuthorization?.lineage).toMatchObject([
      { fromHead: approved, toHead: update, newBase, impact: "none" },
    ]);
    expect(branchHeads()).toBe(branchesBefore);
  });

  it("refuses the update, saying what to do, when the pull request's head cannot be fetched", async () => {
    const { at, home, update, repair } = await placedForkReview();
    git(home, "remote", "set-url", "origin", join(home, "gone.git"));

    const said = await at.service.checkTool.checkForCrew(at.task.id, { conflictRepair: repair });

    expect(said).toBe(
      `Repair declaration refused: ${update} is not a commit in this project's folder here, and fetching refs/pull/23/head from where the project lives failed. Declare it again once that pull request shows ${update}; report it if the fetch keeps failing.`,
    );
    expect(at.tasks.get(at.task.id)?.delivery?.mergeAuthorization?.lineage).toEqual([]);
  });

  // Intent: INF-17445, seen on an outside pull request whose merge card was its saved-story
  // card: the captain's kept approval covered the crew's declared update, yet every merge was
  // refused as "The contributor's source or version changed". The goal: it merges, or joins its
  // batch, at that update with no further review.
  it.each(["alone", "in its batch"] as const)(
    "merges %s at the declared update when the captain approved it on its saved-story card",
    async (way) => {
      const { at, update, repair, story, lined } = await placedForkReview("story", way);
      expect(
        await at.service.checkTool.checkForCrew(at.task.id, { conflictRepair: repair }),
      ).toContain(`Repair accepted: the captain's kept merge approval now covers ${update}`);
      const guard: MergeGuard = {
        head: update,
        prNumber: 23,
        unattended: true,
        beforeDispatch: () => undefined,
      };

      const merged = await at.service.merges.merge(at.task.id, guard);

      const sent = at.forge.calls.filter((call) => call.startsWith("putIn"));
      if (way === "alone") {
        expect(merged, merged.text).toMatchObject({ ok: true, receipt: { head: update } });
        expect(sent).toEqual([`putIn fix-rail-reflow-loop ${update}`]);
      } else {
        expect(merged, merged.text).toMatchObject({ ok: false, stop: "queue" });
        expect(sent).toEqual([]);
        expect(lined).toMatchObject([{ number: 23, head: update, title: "fix: correct the typo" }]);
      }
      // The story's one comment is rewritten at the update, never posted again.
      expect(story?.writes).toEqual([
        "POST /repos/x/y/issues/23/comments",
        "PATCH /repos/x/y/issues/comments/41",
      ]);
    },
  );
});
