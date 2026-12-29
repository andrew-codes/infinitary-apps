/**
 * The quiet look on a reviewer that waits for its builder (docs/report-sort.md,
 * "The quiet look"), under a real supervisor. From issue #2533's approved
 * plan: "The quiet look also goes to a reviewer waiting on its builder", for
 * both waits the captain picked - a verdict of findings or blocked, or a
 * passed code whose live proof is owed - and "A look leaves the review as it
 * was": no newer assignment, no verdict settled and no wake to the first mate.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ValidationScenario } from "@shared/liveValidation";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  tick,
  typedReview,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { idleLadderHarness, minutes, settle } from "../../../tests/helpers/idleLadderHarness";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { SUPERVISOR_STEER } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import { STALL_WAKE_MS } from "./idleLadder";
import { IDLE_NUDGE_TEXT } from "./idleWakes";
import { quietLookOnce } from "./quietLook";
import { REVIEW_HANDOFF_NEXT } from "./reportWakes";
import { renderWake } from "./wakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// A case on a real working copy starts about 200 git programs (`reviews.version.test.ts`).
vi.setConfig({ testTimeout: 15_000 });

fakeCrewTimersEachTest();

const LOOK_WORDS = "Nothing new has arrived; this message only keeps your conversation ready.";
const FIX = {
  id: "F1",
  severity: "warning" as const,
  file: "src/meter.ts",
  line: 12,
  text: "The meter reads the cache before the flush, so its first reading is stale.",
  action: "auto-fix" as const,
};
const ASK = {
  id: "F2",
  severity: "warning" as const,
  file: "src/meter.ts",
  line: 30,
  text: "Whether the meter shows a stale reading or none is the captain's call.",
  action: "ask-user" as const,
};
const SCENARIO: ValidationScenario = {
  id: "first-reading",
  source: "Fix the meter's first reading",
  importance: "required",
  action: "Open the meter after a flush.",
  expected: "The first reading is the flushed one.",
  adverse: "The first reading is the one from before the flush.",
  environment: "The app on this computer.",
  signal: "The meter shows a reading.",
  boundary: "The running app",
};

type Verdict = "none" | "findings" | "ask" | "blocked" | "proof";

describe("the quiet look on a reviewer waiting for its builder", () => {
  const { clock, hostClock, clockedSetup } = idleLadderHarness();

  /**
   * One model request of a turn; a look's is `warm`, since it reads what the turn before it wrote.
   * With `startHeard` false the app never hears it begin, so its row holds only when it ended.
   */
  function request(crewmate: FakeCrewmate, taskId: string, warm = false, startHeard = true) {
    if (startHeard) crewmate.emit({ type: "request_started" });
    return () =>
      crewmate.emit({
        type: "turn_end",
        taskId,
        usage: {
          input: 6,
          output: 38,
          cacheRead: warm ? 41_200 : 0,
          cacheWrite: warm ? 212 : 41_200,
          cacheLifetime: "1h",
        },
      });
  }

  type Options = { card?: boolean; reviewing?: boolean; builderStartsHeard?: boolean };

  /**
   * A Careful change whose Claude reviewer ended its turn with the given verdict at `start`,
   * or still reads (`reviewing`). Its builder is on Claude too, its last request at `start`.
   */
  async function reviewed(verdict: Verdict, options: Options = {}) {
    const repo = gitRepo();
    const model = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
    const builder = fakeCrewmate({ model });
    const reviewer = fakeCrewmate({ model });
    const h = clockedSetup(builder, {
      realWorkspace: true,
      crewmates: [reviewer],
      usageLedger: { at: hostClock },
    });
    const { supervisor, tasks, repos, specs, cardStore } = h;
    const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
    repos.configure(view.id, { delivery: "direct-pr" });
    const { taskId, started } = await supervisor.intake.commission({
      title: "Fix the meter's first reading",
      intent: intentOf("Fix the meter's first reading"),
      repoId: view.id,
      shape: { rigor_ask: "reviewed" },
    });
    await started;
    await tick();
    const worktree = tasks.get(taskId)?.worktreeDir ?? "";
    const git = (dir: string, ...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    const commit = (text: string) => {
      writeFileSync(join(worktree, "meter.ts"), text);
      git(worktree, "add", "meter.ts");
      git(worktree, "commit", "-m", "fix: read the meter after the flush");
      return git(worktree, "rev-parse", "HEAD");
    };
    const head = commit("await flush();\n");
    if (verdict === "proof")
      await specs[0]?.onReport?.("Planned the proof.", undefined, {
        validation: {
          kind: "plan",
          previousRevision: 0,
          reason: "The reading shows in the running app.",
          scenarios: [SCENARIO],
        },
      });
    request(builder, taskId, false, options.builderStartsHeard)();
    await reportTurn(builder, taskId, "The meter reads after the flush.");
    const { taskId: reviewId, started: opened } = await supervisor.intake.commission({
      title: "Review",
      intent: intentOf("Fix the meter's first reading"),
      shape: { review_of: taskId },
    });
    await opened;
    await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1));
    const start = clock.now;
    const ended = request(reviewer, reviewId);
    if (options.card)
      await bindTool(EMIT_CARD_TOOL, specs[1] as CrewmateSpec).run({
        title: "Review of the meter's first reading",
        body: "<p>Which reading should the meter show?</p>",
        actions: [
          { id: "stale", label: "The stale one", default: true },
          { id: "none", label: "None" },
        ],
      });
    if (verdict !== "none")
      await specs[1]?.onReport?.("My verdict is on the record.", undefined, {
        validation: typedReview(tasks, reviewId, {
          code: verdict === "proof" ? "clear" : verdict === "ask" ? "findings" : verdict,
          ...(verdict === "findings" ? { findings: [FIX] } : {}),
          ...(verdict === "ask" ? { findings: [FIX, ASK] } : {}),
          ...(verdict === "proof"
            ? {
                coverageReason: "The one scenario is planned and not run yet.",
                verdict: "inconclusive" as const,
                reason: "The live proof runs after the code pass.",
              }
            : {}),
        }),
      });
    if (!options.reviewing) {
      ended();
      await endTurn(reviewer, reviewId);
    }
    await settle();
    // The host asks its reviewer to put this finding on a card: that turn ends with none up.
    if (verdict === "ask") {
      await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(2));
      request(reviewer, reviewId, true)();
      await endTurn(reviewer, reviewId, "I will put it on a card.");
      await settle();
      expect(tasks.get(reviewId)?.activity).toBe("idle");
    }
    const looks = () => reviewer.promptCalls.filter((text) => text.includes(LOOK_WORDS));
    return {
      ...h,
      repo,
      builder,
      reviewer,
      taskId,
      reviewId,
      head,
      start,
      commit,
      looks,
      /** Whether a look for the reviewer's last request reached its lane, before any prompt. */
      lookQueued: (request = 0) => h.inbox.woken(reviewId, quietLookOnce(start + request)),
      /** Starts a turn by a steer, `at` this long after `start`. */
      turnAt: async (id: string, crewmate: FakeCrewmate, at: number) => {
        clock.now = start + at;
        const turns = crewmate.promptCalls.length;
        await supervisor.steer.steerCrewmate(id, "Say where the finding stands.");
        await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(turns + 1));
        expect(tasks.get(id)?.activity).toBe("running");
      },
      /** The Stop button on a running turn, which then ends. */
      stop: async (id: string, crewmate: FakeCrewmate) => {
        await supervisor.sessions.interruptCrewmate(id, "interrupt", {
          actor: "captain",
          via: "task-card",
          decision: null,
        });
        await endTurn(crewmate, id);
        await settle();
        expect(tasks.get(id)?.activity).toBe("idle");
      },
      cardsUp: () => cardStore.listOpen(),
      /** The commit the reviewer's own working copy has checked out. */
      copyHead: () => git(tasks.get(reviewId)?.worktreeDir ?? "", "rev-parse", "HEAD"),
      /** What a look must leave on the review and its builder. */
      kept: () => ({
        assignment: tasks.get(reviewId)?.delivery?.validationAssignment,
        assigned: tasks.get(reviewId)?.delivery?.headSha,
        verdict: tasks.get(taskId)?.delivery?.reviewVerdict,
        reviewedAt: tasks.get(taskId)?.delivery?.reviewedAt,
        reviewIdleSince: tasks.get(reviewId)?.idleSince,
      }),
      lookAt: async (at: number) => {
        clock.now = start + at;
        supervisor.watch.sendQuietLooks();
        await settle();
        await settle();
      },
      answerLook: async (text = "Waiting.") => {
        request(reviewer, reviewId, true)();
        await endTurn(reviewer, reviewId, text);
        await settle();
      },
    };
  }

  type Reviewed = Awaited<ReturnType<typeof reviewed>>;

  async function withReview(
    verdict: Verdict,
    run: (h: Reviewed) => Promise<void>,
    options: Options = {},
  ) {
    const h = await reviewed(verdict, options);
    try {
      await run(h);
    } finally {
      h.repo.dispose();
    }
  }

  it.each(["findings", "blocked", "proof"] as const)(
    "goes after a verdict of %s, names the builder and what it owes, and leaves the review as it was",
    async (owes) => {
      await withReview(owes, async (h) => {
        expect(h.tasks.get(h.reviewId)?.status).toBe("active");
        // The builder commits part of its answer while the reviewer waits.
        const unfinished = h.commit("await flush();\n// the second reading comes next\n");
        expect(unfinished).not.toBe(h.head);
        const before = h.kept();
        expect(before.assigned).toBe(h.head);
        const ops = h.ops.length;
        const sorts = h.sorts.length;

        await h.lookAt(minutes(49));
        expect(h.looks()).toEqual([]);
        await h.lookAt(minutes(54));
        expect(h.looks()).toHaveLength(1);
        expect(h.lookQueued()).toBe(true);
        const key = h.tasks.get(h.taskId)?.key || h.taskId;
        expect(h.looks()[0]).toContain(
          renderWake({
            facts: { kind: "quiet-look", wait: { kind: "builder", builder: key, owes } },
          }),
        );
        expect(h.looks()[0]).not.toContain(unfinished);
        await h.answerLook();

        expect(h.kept()).toEqual(before);
        expect(h.copyHead()).toBe(h.head);
        expect(h.ops).toHaveLength(ops);
        expect(h.sorts).toHaveLength(sorts);
      });
    },
  );

  it("ends once the builder hands its work back, which the reviewer then reads at the new version", async () => {
    await withReview("findings", async (h) => {
      const fixed = h.commit("await flush();\nread();\n");
      await h.lookAt(minutes(54));
      await h.answerLook();
      expect(h.kept().assigned).toBe(h.head);
      clock.now = h.start + minutes(70);
      await reportTurn(h.builder, h.taskId, "F1 is fixed: the reading waits for the flush.");
      await vi.waitFor(() =>
        expect(h.reviewer.promptCalls.at(-1)).toContain(REVIEW_HANDOFF_NEXT.reread),
      );
      expect(h.kept().assigned).toBe(fixed);
      expect(h.copyHead()).toBe(fixed);
      // Its turn ends with no new verdict: the builder owes it nothing more.
      request(h.reviewer, h.reviewId)();
      await endTurn(h.reviewer, h.reviewId, "I am still reading the fix.");
      await h.lookAt(minutes(70 + 54));
      expect(h.looks()).toHaveLength(1);
    });
  });

  it("wakes nobody when the reviewer answers a look with a plain report, and still settles a verdict typed in one", async () => {
    await withReview("findings", async (h) => {
      const before = h.kept();
      const ops = h.ops.length;
      await h.lookAt(minutes(54));
      expect(h.looks()).toHaveLength(1);
      request(h.reviewer, h.reviewId, true)();
      h.specs[1]?.onReport?.("Standing by for the fix.");
      await endTurn(h.reviewer, h.reviewId);
      await settle();
      expect(h.ops.slice(ops)).toEqual([]);
      expect(h.kept().assigned).toBe(before.assigned);
      expect(h.kept().reviewedAt).toBe(before.reviewedAt);

      await h.lookAt(minutes(54 + 54));
      expect(h.looks()).toHaveLength(2);
      request(h.reviewer, h.reviewId, true)();
      await h.specs[1]?.onReport?.("On a second reading the change is blocked.", undefined, {
        validation: typedReview(h.tasks, h.reviewId, { code: "blocked" }),
      });
      await endTurn(h.reviewer, h.reviewId);
      await settle();
      expect(h.kept().verdict).toBe("blocked");
    });
  });

  it("still tells the first mate what a reviewer asks of it in a look", async () => {
    await withReview("findings", async (h) => {
      const ops = h.ops.length;
      await h.lookAt(minutes(54));
      const ask = "F1 names a file another open change also edits; tell its builder.";
      h.specs[1]?.onReport?.(ask, undefined, { needsFirstmate: ask });
      await endTurn(h.reviewer, h.reviewId);
      await settle();
      expect(h.ops.slice(ops).filter((line) => line.includes(ask))).toHaveLength(1);
    });
  });

  // docs/report-sort.md: a high filing wakes the first mate from a report the app takes itself.
  it("still wakes the first mate for a high follow-up a reviewer files in a look", async () => {
    await withReview("findings", async (h) => {
      const before = h.kept();
      const ops = h.ops.length;
      await h.lookAt(minutes(54));
      h.specs[1]?.onFollowup?.({
        title: "Exports lose the last page",
        goal: "Export keeps every page.",
        why: "The person loses the last page of each export.",
        priority: "high",
      });
      h.specs[1]?.onReport?.("Filed one thing I saw beside the change.");
      await endTurn(h.reviewer, h.reviewId);
      await settle();
      const woken = h.ops.slice(ops);
      expect(woken).toHaveLength(1);
      expect(woken[0]).toContain("Exports lose the last page");
      expect(h.kept().reviewedAt).toBe(before.reviewedAt);
    });
  });

  it("holds back no nudge from an idle builder while its reviewer answers a look", async () => {
    await withReview("findings", async (h) => {
      // The builder ends its fix turn at 46 minutes with nothing handed back.
      clock.now = h.start + minutes(46);
      await endTurn(h.builder, h.taskId);
      await settle();
      await h.lookAt(minutes(54));
      expect(h.looks()).toHaveLength(1);
      expect(h.tasks.get(h.reviewId)?.activity).toBe("running");
      clock.now = (h.tasks.get(h.taskId)?.idleSince ?? 0) + STALL_WAKE_MS;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
      expect(h.builder.promptCalls.at(-1)).toContain(IDLE_NUDGE_TEXT);
    });
  });

  it("takes the builder's newest version when a new conversation opens with the look", async () => {
    await withReview("findings", async (h) => {
      const newer = h.commit("await flush();\nread();\n");
      h.inbox.enqueueWake(
        h.reviewId,
        {
          facts: {
            kind: "conversation-restart",
            restart: { from: "s-77", changed: ["prompt"] },
            taskKey: "INF-8",
          },
        },
        "supervision",
        h.reviewId,
      );
      await h.supervisor.steer.steerInternal(
        h.reviewId,
        {
          facts: {
            kind: "quiet-look",
            wait: { kind: "builder", builder: "INF-7", owes: "findings" },
          },
        },
        SUPERVISOR_STEER,
      );
      await settle();
      await vi.waitFor(() => expect(h.looks()).toHaveLength(1));
      expect(h.kept().assigned).toBe(newer);
    });
  });

  const NO_LOOK: [string, Verdict, ((h: Reviewed) => Promise<void> | void)?, { card: true }?][] = [
    ["before its first verdict", "none"],
    ["for a finding only the captain settles", "ask"],
    [
      "with its own card up",
      "findings",
      (h) => expect(h.cardsUp()).toHaveLength(1),
      { card: true },
    ],
    [
      "with a card of its builder up",
      "findings",
      async (h) => {
        await bindTool(EMIT_CARD_TOOL, h.specs[0] as CrewmateSpec).run({
          title: "Which reading the meter shows",
          body: "<p>The flush can take a second.</p>",
          actions: [
            { id: "wait", label: "Wait for it", default: true },
            { id: "old", label: "Show the old one" },
          ],
        });
        await endTurn(h.builder, h.taskId);
        await settle();
        expect(h.cardsUp().map((card) => card.taskId)).toEqual([h.taskId]);
      },
    ],
    [
      "after an approved merge",
      "findings",
      (h) =>
        void seedDelivery(h.tasks, h.taskId, {
          mergeAuthorization: standingApproval({ approvedHead: h.head, at: clock.now + 1 }),
        }),
    ],
    [
      "after a merge approved before the verdict",
      "findings",
      (h) =>
        void seedDelivery(h.tasks, h.taskId, {
          mergeAuthorization: standingApproval({ approvedHead: h.head, at: h.start - 1 }),
        }),
    ],
    [
      "with its builder in the backlog",
      "findings",
      (h) => void h.tasks.starts.setQueued(h.taskId, "unqueue-task", { actor: "captain" }),
    ],
    [
      "with its builder closed",
      "findings",
      (h) =>
        void h.tasks.close(h.taskId, { status: "dropped", reason: "cancelled", actor: "captain" }),
    ],
    [
      "with its builder's turn cut by the app's quit",
      "findings",
      (h) => h.tasks.turns.setActivity(h.taskId, "interrupted"),
    ],
    [
      "with its own turn cut by the app's quit",
      "findings",
      (h) => h.tasks.turns.setActivity(h.reviewId, "interrupted"),
    ],
    [
      "with a handoff waiting on its lane",
      "findings",
      (h) =>
        void h.inbox.enqueueWake(
          h.reviewId,
          {
            facts: {
              kind: "review-handoff",
              from: "INF-7",
              head: h.head,
              stage: "reread",
              excerpt: "F1 is fixed.",
              round: 2,
            },
          },
          "supervision",
          h.reviewId,
        ),
    ],
  ];

  it.each(NO_LOOK)("does not go %s", async (_when, verdict, arrange, options) => {
    await withReview(
      verdict,
      async (h) => {
        await arrange?.(h);
        await h.lookAt(minutes(54));
        expect(h.lookQueued()).toBe(false);
        expect(h.looks()).toEqual([]);
      },
      options,
    );
  });

  // The plan: no look "when either task was stopped"; a stopped running turn rests as idle.
  // The runtime keeps the last start it heard for later rows, so the builder's are unheard from its first request.
  it("does not go once its builder's running turn was stopped, until the builder's next request", async () => {
    await withReview(
      "findings",
      async (h) => {
        // The verdict's findings started its fix turn.
        clock.now = h.start + minutes(20);
        expect(h.tasks.get(h.taskId)?.activity).toBe("running");
        await h.stop(h.taskId, h.builder);
        await h.lookAt(minutes(51));
        expect(h.lookQueued()).toBe(false);

        await h.turnAt(h.taskId, h.builder, minutes(52));
        request(h.builder, h.taskId, true, false)();
        await endTurn(h.builder, h.taskId);
        await h.lookAt(minutes(54));
        expect(h.lookQueued()).toBe(true);
      },
      { builderStartsHeard: false },
    );
  });

  it("does not go once its own running turn was stopped, until its next request", async () => {
    await withReview("findings", async (h) => {
      await h.turnAt(h.reviewId, h.reviewer, minutes(10));
      const ended = request(h.reviewer, h.reviewId, true);
      clock.now += minutes(1);
      ended();
      await h.stop(h.reviewId, h.reviewer);
      await h.lookAt(minutes(10 + 54));
      expect(h.lookQueued(minutes(10))).toBe(false);

      await h.turnAt(h.reviewId, h.reviewer, minutes(66));
      request(h.reviewer, h.reviewId, true)();
      await endTurn(h.reviewer, h.reviewId);
      await h.lookAt(minutes(66 + 54));
      expect(h.lookQueued(minutes(66))).toBe(true);
    });
  });

  it("never goes to the builder whose review runs", async () => {
    await withReview(
      "none",
      async (h) => {
        expect(h.tasks.get(h.reviewId)?.activity).toBe("running");
        const turns = h.builder.promptCalls.length;
        await h.lookAt(minutes(54));
        expect(h.builder.promptCalls).toHaveLength(turns);
      },
      { reviewing: true },
    );
  });
});
