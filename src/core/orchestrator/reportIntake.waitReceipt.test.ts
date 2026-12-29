/**
 * Formal verification (bounded check, issue #2004, from its accepted fix: "A
 * report declaring a wait on the captain with no card up wakes the first mate
 * even while a row 3 witness moves, except when guidance on its lane or a
 * captured settle will start the crewmate again ... receipt and sort must
 * agree in every case").
 * Rule: "What a crewmate is told of its wait on the captain with no card up
 * is what its turn's end does: told that the first mate is woken, they are;
 * told that nobody is, nobody is; and only guidance or a settle that starts
 * its next turn first is the named exception."
 *
 * The first describe runs every combination of the sort's facts that can meet
 * such a wait through the real sort and the real receipt, against the rule
 * worked out here from the facts. The second drives the real supervisor: the
 * receipt the crewmate read, then the wakes its turn's end sent.
 */
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
} from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, minutes, settle } from "../../../tests/helpers/idleLadderHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import type { WatchedReading } from "./checkWatch";
import type { CrewmateSpec } from "./crewSession";
import { unseenWaitReceipt } from "./reportIntake";
import { type ReportSortFacts, sortReport } from "./reportSort";

const WOKEN = /the first mate (is woken to ask them|reads this wait with your needs_firstmate)/;
const NOBODY = /this wait wakes nobody when your turn ends/;

describe("the receipt and the sort of a wait with no card up", () => {
  /** What still moves the task while it owes no turn to anybody: none puts a card up. */
  const MOVING = [
    "jobsRunning",
    "checksWatched",
    "timedWait",
    "mergeInLine",
    "accountHeld",
    "outOfReach",
    "waitsOnUnderway",
  ] as const;
  const STARTS = ["deliverable", "pendingSettle"] as const;
  /** What an earlier rule than the owed card's answers with nobody woken. */
  const QUIET = ["threadAwaitingAuthor", "inBacklog", "putOff", "programPart"] as const;
  /** What wakes the first mate without an owed card, recovery only once nothing moves. */
  const WAKES = ["needsFirstmate", "waitedOn", "filedFollowups", "recovery"] as const;
  const FLAGS = [...MOVING, ...STARTS, ...QUIET, ...WAKES] as const;

  it("agree on every combination of seventeen facts", () => {
    const wrong: string[] = [];
    for (let mask = 0; mask < 1 << FLAGS.length; mask += 1) {
      const on = (flag: (typeof FLAGS)[number]) => (mask & (1 << FLAGS.indexOf(flag))) !== 0;
      const facts: ReportSortFacts = {
        decisionCardOpen: false,
        captainGateOwed: true,
        declaresWait: true,
        waitsOnUnstarted: false,
        workObservable: true,
        ...(Object.fromEntries(FLAGS.map((flag) => [flag, on(flag)])) as Record<
          Exclude<(typeof FLAGS)[number], "putOff">,
          boolean
        >),
        putOff: on("putOff") ? "wait" : undefined,
      };
      const sort = sortReport(facts);
      const receipt = unseenWaitReceipt(sort, on("needsFirstmate"));

      // Asked outright, or a reply of the captain's still to answer, comes before all else.
      const nobody =
        on("threadAwaitingAuthor") ||
        (!on("needsFirstmate") &&
          ((on("inBacklog") && !on("filedFollowups")) ||
            (!on("waitedOn") && !on("filedFollowups") && (on("putOff") || on("programPart")))));
      const asked = on("needsFirstmate") || on("waitedOn") || on("filedFollowups");
      const startsAgain = !nobody && !asked && (on("deliverable") || on("pendingSettle"));

      const ok = nobody
        ? !sort.wake && NOBODY.test(receipt) && !WOKEN.test(receipt)
        : startsAgain
          ? !sort.wake && /unless .* guidance or a settle/.test(receipt)
          : sort.wake && WOKEN.test(receipt) && !NOBODY.test(receipt);
      if (!ok) wrong.push(`${FLAGS.filter(on).join("+")}: ${sort.rule}, "${receipt}"`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});

describe("a wait with no card up, from its receipt to its turn's end", () => {
  fakeCrewTimersEachTest();
  const { clock, stopped } = idleLadderHarness();
  const HEAD = "4f1c2a9e7b3d5c8a0e6f2b1d9c7a5e3f1b0d8c6a";
  const WORDS = "The captain has to choose the plan's owner.";
  type Harness = Awaited<ReturnType<typeof stopped>>;

  const CHECKS_RUN: WatchedReading = {
    kind: "pending",
    change: "#12",
    head: HEAD,
    pending: [{ name: "Unit tests", state: "pending" }],
  };
  /** Checks count as watched only in a supervisor that can read them. */
  const watching = () => stopped({ readCheckWatch: async () => CHECKS_RUN });

  const watchChecks = ({ tasks, taskId }: Harness) =>
    seedDelivery(tasks, taskId, {
      headSha: HEAD,
      ciWatch: { head: HEAD, since: clock.now, nextAt: clock.now + minutes(1), tries: 0 },
    });

  const goOn = async ({ supervisor, taskId }: Harness) => {
    await supervisor.steer.steerCrewmate(taskId, "Go on.");
    await settle();
  };

  /** A question card of the crewmate's, up once the turn that wrote it ended. */
  async function asks(harness: Harness, actions: Record<string, unknown>[]): Promise<string> {
    const { supervisor, crewmate, taskId, specs } = harness;
    await goOn(harness);
    await bindTool(EMIT_CARD_TOOL, specs.at(-1) as CrewmateSpec).run({
      id: "owner",
      title: "Who owns the plan?",
      body: "<p>The plan names no owner yet.</p>",
      actions,
    });
    await endTurn(crewmate, taskId, "The question is up.");
    const card = supervisor.cards.snapshot().find((entry) => entry.taskId === taskId);
    if (!card) throw new Error("the question is not up");
    return card.id;
  }

  /** One turn, opened by `opens`, that declares the wait, with `beside` played before the call and `after` before its end. */
  async function declares(
    harness: Harness,
    { opens = goOn, beside, after, needsFirstmate }: Case,
  ): Promise<{ receipt: string; wakes: string[]; rule?: string }> {
    const { crewmate, taskId, specs, ops, sorts } = harness;
    await opens(harness);
    await settle();
    await beside?.(harness);
    const from = ops.length;
    const receipt = String(
      await specs[0]?.onReport?.(WORDS, undefined, {
        wait: { reason: "choose the plan's owner" },
        ...(needsFirstmate ? { needsFirstmate } : {}),
      }),
    );
    await after?.(harness);
    await endTurn(crewmate, taskId, "Reported.");
    return {
      receipt,
      wakes: ops.slice(from).filter((op) => op.includes(WORDS)),
      rule: sorts.at(-1)?.rule,
    };
  }

  type Case = {
    opens?: (harness: Harness) => unknown;
    beside?: (harness: Harness) => unknown;
    after?: (harness: Harness) => unknown;
    needsFirstmate?: string;
  };

  it.each<[string, Case, string]>([
    ["nothing else moves", {}, "captain-gate"],
    ["its checks are watched", { beside: watchChecks }, "captain-gate"],
    [
      "it asks the first mate too",
      { beside: watchChecks, needsFirstmate: "put the choice on a card" },
      "needs-firstmate",
    ],
  ])("while %s", async (_name, given, rule) => {
    const told = await declares(await watching(), given);
    expect(told.rule).toBe(rule);
    expect(told.wakes).toHaveLength(1);
    expect(told.receipt).toMatch(WOKEN);
  });

  it("while a job runs", async () => {
    let running = false;
    const harness = await stopped({ hasRunningJobs: () => running });
    const told = await declares(harness, {
      beside: () => {
        running = true;
      },
    });
    expect(told).toMatchObject({ rule: "captain-gate", wakes: [expect.stringContaining(WORDS)] });
    expect(told.receipt).toMatch(WOKEN);
  });

  it("while guidance waits for its next turn, wakes nobody and names that exception", async () => {
    const harness = await stopped({}, fakeQueuedSteerCrewmate());
    const { supervisor, taskId } = harness;
    const told = await declares(harness, {
      after: () => supervisor.steer.steerCrewmate(taskId, "The plan's owner is on leave."),
    });
    expect(told).toMatchObject({ rule: "still-moving", wakes: [] });
    expect(told.receipt).toContain(
      "guidance or a settle waiting on your task starts your next turn",
    );
  });

  it.each<[string, (harness: Harness) => unknown, string]>([
    [
      "its task is in the backlog",
      async (harness) => {
        harness.supervisor.hostOps.moveToBacklog(harness.taskId, {
          actor: "firstmate",
          via: "tool",
          decision: null,
        });
        await settle();
        await goOn(harness);
      },
      "in-backlog",
    ],
    [
      "the captain put its card off",
      async (harness) => {
        const card = await asks(harness, [
          { id: "mine", label: "I own it", default: true },
          { id: "later", label: "Not until I say so", until: { kind: "word" } },
        ]);
        harness.supervisor.cardActions.act(card, "later");
      },
      "put-off",
    ],
  ])("while %s, wakes nobody and says so", async (_name, opens, rule) => {
    const told = await declares(await stopped(), { opens });
    expect(told).toMatchObject({ rule, wakes: [] });
    expect(told.receipt).toMatch(NOBODY);
  });

  // A replied-under card stays on the captain's screen, so this wait has its card up.
  it("while the captain's reply on its card still waits for an answer, wakes nobody and promises no wake", async () => {
    const told = await declares(await stopped(), {
      opens: async (harness) => {
        const card = await asks(harness, [
          { id: "mine", label: "I own it", default: true },
          { id: "yours", label: "You choose" },
        ]);
        harness.supervisor.cardActions.replyToCard(card, "Who owned the last one?");
      },
    });
    expect(told).toMatchObject({ rule: "thread-unanswered", wakes: [] });
    expect(told.receipt).toContain("Your task now waits on the captain");
    expect(told.receipt).not.toMatch(WOKEN);
  });

  // The fix's "no new wake for a routine report": a reviewer's question card its
  // turn has not closed out yet holds the builder's gate, and the builder asked nothing.
  it("leaves a routine report quiet while its reviewer still writes a question card", async () => {
    const harness = await watching();
    const { supervisor, crewmate, tasks, taskId, specs, ops, sorts } = harness;
    seedTask(tasks, {
      id: "review-1",
      title: "Review",
      status: "idle",
      parentId: taskId,
      shape: { kind: "review", kind_source: "host:review", basis: taskId },
    });
    supervisor.cards.emitCrewmateCard(
      "review-1",
      {
        id: "owner",
        title: "Review: who owns the plan?",
        body: "<p>The plan names no owner yet.</p>",
        actions: [
          { id: "send", label: "Send my answer", default: true },
          { id: "not-now", label: "Not now", declines: true },
        ],
      },
      "m",
    );
    expect(supervisor["ladder"].witnesses(taskId, clock.now).captainGateOwed).toBe(true);
    await goOn(harness);
    watchChecks(harness);
    const from = ops.length;
    await specs[0]?.onReport?.("Pushed the plan; its checks run.");
    await endTurn(crewmate, taskId, "Reported.");
    expect(sorts.at(-1)).toMatchObject({ taskId, rule: "still-moving" });
    expect(ops.slice(from)).toEqual([]);
  });
});
