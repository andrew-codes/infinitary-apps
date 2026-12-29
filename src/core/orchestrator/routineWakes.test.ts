import { describe, expect, it } from "vitest";
import type { InboxRow } from "../storage/inboxStore";
import { mayWait } from "./routineWakes";
import type { WakeFacts } from "./wakes";

/**
 * Which queued wakes may wait for the first mate's next turn (outside request
 * #1748, the approved plan of INF-18611, part 1). The cases are the kinds of
 * wake a busy first mate got in 22 hours on 24-25 December 2026, with how
 * many of each; the captain chose that an answer the first mate asked for
 * comes at once. `routineWakes.crew.test.ts` reads the same facts off the
 * real sort.
 */

type Report = Extract<WakeFacts, { kind: "report" }>;

const TASK = { id: "479823ee", title: "Restructure the wakes file" };
const HELD = { id: "d8f35ffa", key: "INF-595", title: "Fix the task board's Escape" };

const report = (facts: Partial<Report> = {}): Report => ({
  kind: "report",
  task: TASK,
  crewmate: "crewmate 61",
  excerpt: "The guardrails merged; the split is next.",
  filed: [],
  cards: [],
  reportCall: 4,
  ...facts,
});

const FILED = [{ key: "INF-2760", title: "Continue: split wakes.ts", blocks: false }];
const PROOF = { runId: "run-1", head: "0123456" } as unknown as NonNullable<Report["proofUnread"]>;
const CAREFUL = { head: "0123456" } as unknown as NonNullable<Report["carefulUnreviewed"]>;
const findings = { key: "INF-2800", verdict: "findings" } as unknown as NonNullable<
  Report["review"]
>;
const blocked = { ...findings, verdict: "blocked" } as NonNullable<Report["review"]>;

const WAITS: [string, WakeFacts][] = [
  ["270 reports on a task other started work waits on", report({ waiting: [HELD] })],
  ["11 reports on open review findings", report({ review: findings })],
  ["166 stops with nothing running", report({ stopped: true })],
  [
    "a stop on a task the first mate held, with reports it has not heard",
    report({
      stopped: true,
      endedHold: { until: 1, reason: "the vendor answers" } as unknown as NonNullable<
        Report["endedHold"]
      >,
      ci: { state: "green" } as unknown as NonNullable<Report["ci"]>,
    }),
  ],
  [
    "122 reviewers' notes after their verdict",
    {
      kind: "review-unstated",
      task: { id: "r1", title: "Review: Restructure the wakes file" },
      builder: TASK,
      crewmate: "crewmate 62",
      excerpt: "Standing by for the new head.",
      afterVerdict: true,
    },
  ],
];

const AT_ONCE: [string, WakeFacts][] = [
  ["351 asks for the first mate", report({ needsFirstmate: "start its review" })],
  ["69 reports that filed follow-ups", report({ filed: FILED })],
  ["7 of them on a task other work waits on", report({ waiting: [HELD], filed: FILED })],
  [
    // The user's ask that a high follow-up always reaches the first mate, from a reviewer too.
    "a reviewer's note after its verdict that filed a high follow-up",
    {
      kind: "review-unstated",
      task: { id: "r1", title: "Review: Restructure the wakes file" },
      builder: TASK,
      crewmate: "crewmate 62",
      excerpt: "Standing by for the new head.",
      afterVerdict: true,
      filed: [{ key: "INF-2761", title: "Fix the crash on save", blocks: false, priority: 1 }],
    },
  ],
  ["101 step results", report({ step: true })],
  ["10 of them on a task other work waits on", report({ waiting: [HELD], step: true })],
  ["7 with a proof nobody has read", report({ waiting: [HELD], proofUnread: PROOF })],
  ["12 with a Careful version nobody reviews", report({ carefulUnreviewed: CAREFUL })],
  ["5 of finished work", report({ waiting: [HELD], finished: true })],
  ["2 of an answer still up for the captain", report({ answerUp: "saved" })],
  [
    "a wait on the captain with no card up",
    report({ waiting: [HELD], captainWait: "choose the owner" }),
  ],
  ["a card the first mate owes", report({ review: findings, cardOwed: true })],
  [
    "a wait on work nobody started",
    report({
      waiting: [HELD],
      waits: [{ key: "INF-12", title: "Move the lock", state: "not-started" }],
    }),
  ],
  ["a stall", report({ waiting: [HELD], stall: {} as unknown as NonNullable<Report["stall"]> })],
  ["a blocking verdict still open on its task", report({ waiting: [HELD], review: blocked })],
  ["a report none of whose facts lets it wait", report()],
  [
    "167 answers the first mate asked for",
    {
      kind: "requested-response",
      requestId: "rq-41",
      responseId: "rs-7",
      taskId: "INF-2696",
      contributorTask: "INF-2697",
      status: "answered",
      question: "Which split keeps the replay numbers still?",
      excerpt: "The family split: no served word moves.",
    },
  ],
  [
    "a reviewer that stopped without the verdict it owes",
    {
      kind: "review-unstated",
      task: { id: "r1", title: "Review: Restructure the wakes file" },
      builder: TASK,
      crewmate: "crewmate 62",
      excerpt: "Reading the change.",
    },
  ],
  [
    "a review whose builder is gone",
    { kind: "review-orphan", task: TASK, crewmate: "crewmate 62", excerpt: "Passed." },
  ],
];

describe("which wakes may wait for the first mate's next turn", () => {
  it.each(WAITS)("lets wait: %s", (_name, facts) => {
    expect(mayWait(facts)).toBe(true);
  });

  it.each(AT_ONCE)("sends at once: %s", (_name, facts) => {
    expect(mayWait(facts)).toBe(false);
  });

  it("sends at once a wake or a fact this build does not know, and a line with no facts", () => {
    const later = { ...report({ waiting: [HELD] }), laterFact: { any: "thing" } };
    expect(mayWait(later as InboxRow["facts"])).toBe(false);
    expect(mayWait({ kind: "later-kind", stopped: true } as unknown as InboxRow["facts"])).toBe(
      false,
    );
    expect(mayWait(undefined as InboxRow["facts"])).toBe(false);
  });
});
