/**
 * The idle ladder's steers about the part under a task, for a task that
 * reviews a contributor's own pull request (INF-19175): the base-moved,
 * base-approval-ended and base-closed-unmerged steers follow the part its
 * working copy started on only while the pull request's branch holds that
 * part (`reviewHoldsNoPart`), as its merge card does (INF-18674). The case
 * drives a real CrewSupervisor through the crew harness on real git.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { endTurn, fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, minutes, settle } from "../../../tests/helpers/idleLadderHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import { answerHoldsNoPart } from "./baseFollow";
import { baseApprovalEndedWake, baseClosedUnmergedWake, baseMovedWake } from "./deliveryWakes";
import { renderWake } from "./wakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

vi.mock("./baseFollow", { spy: true });

fakeCrewTimersEachTest();

describe("a contributor's pull request review and the part its working copy started on", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  // INF-19175: a review of a contributor's own pull request, started in a working copy built on
  // an earlier review's approved version, hears nothing about that version moving, losing its
  // approval or closing while the pull request's branch holds none of its commits, as its
  // merge card follows no such part (INF-18674). Once the branch holds it, the steers come.
  it("tells a contributor's pull request review nothing about the part its working copy started on unless its branch holds that part", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = clockedSetup(crewmate);
    const repo = scratchDir("infinitary-review-own-base-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" })
        .toString()
        .trim();
    const commit = (file: string, subject: string) => {
      writeFileSync(join(repo, file), `${subject}\n`);
      git("add", file);
      git("commit", "-m", subject);
      return git("rev-parse", "HEAD");
    };
    git("init", "--initial-branch=main");
    git("config", "user.name", "Ada Crew");
    git("config", "user.email", "ada@example.com");
    commit("readme.md", "chore: start the meter");
    git("checkout", "-b", "earlier-review");
    const head = commit("badge.ts", "feat: show the badge");
    git("checkout", "-b", "contributor", "main");
    const outside = commit("pager.ts", "feat: open next");
    git("checkout", "-b", "carried", head);
    const carried = commit("pager.ts", "feat: open next on the badge");
    const newer = "7d1b3f5a9c2e4d6f8a1b3c5e7f9a2b4d6c8e1f3a";
    const base = seedTask(tasks, {
      id: "base",
      title: "Review the badge pull request",
      status: "completed",
      worktreeDir: "/work/base",
      sessionFile: "/tmp/base.jsonl",
    });
    const later = seedTask(tasks, {
      id: "later",
      title: "Review the pager pull request",
      status: "completed",
      repoDir: repo,
      worktreeDir: "/work/later",
      sessionFile: "/tmp/later.jsonl",
      shape: {
        kind: "implement",
        built_on: { task: base.key, branch: "earlier-review", head },
      },
    });
    const review = (headSha: string) =>
      seedDelivery(tasks, later.id, {
        checkTarget: {
          id: `review-${headSha}`,
          kind: "github",
          host: "github.com",
          owner: "example",
          name: "meter",
          number: 1419,
          headSha,
          headRepo: "contributor/meter",
          base: "main",
          branch: "new-pager",
          method: "squash",
          at: 1,
          title: "feat: open next",
        },
      });
    const approval = (approvedHead: string, status: "standing" | "revoked") =>
      seedDelivery(tasks, base.id, {
        mergeAuthorization: {
          version: 1,
          id: `approval-${approvedHead}-${status}`,
          generation: 1,
          issuer: "captain",
          at: 1,
          card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
          target: {
            repoId: "r1",
            host: "github.com",
            owner: "example",
            name: "meter",
            branch: "earlier-review",
            delivery: "direct-pr",
            method: "squash",
          },
          approvedHead,
          proceedWithOpen: false,
          status,
          lineage: [],
        },
      });
    const heard = () => [
      ...crewmate.promptCalls,
      ...vi.mocked(crewmate.steer).mock.calls.map(([text]) => String(text)),
    ];
    // The ladder asks git in the background and reads its answer at a later sweep, so each
    // step sweeps, waits for every git read it started, and sweeps again.
    const answers = async () =>
      Promise.all(vi.mocked(answerHoldsNoPart).mock.results.map((result) => result.value));
    const sweep = async () => {
      for (const _ of [1, 2]) {
        clock.now += minutes(30);
        await supervisor.watch.sweepGates(clock.now);
        await settle();
        await answers();
      }
    };
    const moved = renderWake(
      baseMovedWake({
        id: base.id,
        key: base.key,
        title: base.title,
        branch: "earlier-review",
        from: head,
        to: newer,
      }),
    );
    const ended = renderWake(
      baseApprovalEndedWake({ id: base.id, key: base.key, title: base.title, head }),
    );
    const closed = renderWake(
      baseClosedUnmergedWake({
        id: base.id,
        key: base.key,
        title: base.title,
        head,
        closed: "dropped",
      }),
    );

    review(outside);
    const told = heard().length;
    approval(newer, "standing");
    await sweep();
    approval(newer, "revoked");
    await sweep();
    expect(heard()).toHaveLength(told);
    expect(await answers()).toEqual([true]);

    review(carried);
    approval(newer, "standing");
    await sweep();
    expect(heard().filter((text) => text.includes(moved))).toHaveLength(1);
    expect(await answers()).toEqual([true, false]);
    await endTurn(crewmate, later.id, "Replayed onto the newer badge version.");
    approval(newer, "revoked");
    await sweep();
    expect(heard().filter((text) => text.includes(ended))).toHaveLength(1);

    await endTurn(crewmate, later.id, "Waiting for the badge to be approved again.");
    review(outside);
    const before = heard().length;
    tasks.close(base.id, { status: "dropped", reason: "cancelled", actor: "captain" });
    await sweep();
    expect(heard().filter((text) => text.includes(closed))).toHaveLength(0);
    expect(heard()).toHaveLength(before);
  });
});
