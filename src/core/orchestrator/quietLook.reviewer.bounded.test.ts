import type { LiveValidation } from "@shared/liveValidation";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { mergeApproval } from "../../../tests/helpers/mergeApproval";
import { DeviceOutOfReachError } from "../connection/connection";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import type { CacheReading } from "../storage/usageStore";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { type QuietLookHost, quietLookDue, quietLookFacts } from "./quietLook";
import { Reviews, type ReviewsHost } from "./reviews";

/**
 * The rule (issue #2533's approved plan; docs/report-sort.md, "The quiet
 * look"): inside the look's window, a reviewer gets a look exactly while its
 * builder owes it something - an answer to findings, an answer to a block, or
 * the live proof of a passed code - and none before a first verdict, for a
 * finding only the captain settles, while a card of either task is up, once
 * the merge is approved, while either task is stopped, in the backlog or
 * closed, or once the builder handed its work back or a handoff waits.
 *
 * A bounded check: every combination of the states below, read by the host's
 * own `Reviews.builderWait`, `quietLookFacts` and `quietLookDue`. The answer
 * expected of each is worked out from the rule's sentence.
 */

const MINUTE = 60_000;
/** Dec 9, 2026, 6:00 PM UTC: when the reviewer's last request began. */
const START = Date.UTC(2026, 11, 9, 18, 0);
const HEAD = "4e2b9c1d7a6f5e3b2c1d0e9f8a7b6c5d4e3f2a1b";
const NEWER = "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b";
const VERDICT_AT = START + 20_000;
const MINI = "studio-mac-mini";

const VERDICTS = ["none", "findings", "blocked", "proof-owed", "proof-accepted", "no-scenarios"];
const ASKS = [false, true];
const CARDS = ["none", "review-finding", "reviewer", "builder", "merge"];
const MERGES = ["none", "before-verdict", "after-verdict", "consumed", "revoked"];
const BUILDERS = ["active", "backlog", "stopped", "interrupted", "closing", "done", "dropped"];
const REVIEWERS = ["active", "backlog", "stopped", "interrupted", "closing"];
const HANDOFFS = [
  "none",
  "newer-version",
  "newer-evidence",
  "newer-state",
  "same-version-answer",
  "waits-for-computer",
  "on-the-lane",
];

type Case = {
  verdict: string;
  asks: boolean;
  card: string;
  merge: string;
  builder: string;
  reviewer: string;
  handoff: string;
};

/** What the rule's sentence says the builder owes in a case that gets a look. */
function owed(c: Case): string | undefined {
  const nothingElse =
    !c.asks &&
    c.card === "none" &&
    (c.merge === "none" || c.merge === "revoked") &&
    c.builder === "active" &&
    c.reviewer === "active" &&
    c.handoff === "none";
  if (!nothingElse) return undefined;
  if (c.verdict === "findings" || c.verdict === "blocked") return c.verdict;
  return c.verdict === "proof-owed" ? "proof" : undefined;
}

function validation(c: Case): LiveValidation | undefined {
  if (c.verdict === "none") return undefined;
  const proof = noSurfaceProof(HEAD, "review");
  const code =
    c.verdict === "findings" || c.verdict === "blocked"
      ? (c.verdict as "findings" | "blocked")
      : ("clear" as const);
  return {
    ...proof,
    ...(c.verdict === "proof-accepted" ? {} : { runs: [] }),
    ...(c.verdict === "no-scenarios" ? { plans: [], scenarioRevision: 0 } : {}),
    reviews: proof.reviews.map((review) => ({
      ...review,
      code,
      ...(c.asks
        ? {
            findings: [
              {
                id: "F1",
                severity: "warning" as const,
                file: "src/meter.ts",
                line: 30,
                text: "Whether the meter shows a stale reading or none is the captain's call.",
                action: "ask-user" as const,
              },
            ],
          }
        : {}),
    })),
  };
}

function approval(merge: string): MergeAuthorization | undefined {
  if (merge === "none") return undefined;
  const status = merge === "consumed" || merge === "revoked" ? merge : "standing";
  return {
    ...mergeApproval("r1", [HEAD], status),
    at: merge === "before-verdict" ? VERDICT_AT - MINUTE : VERDICT_AT + MINUTE,
  };
}

function record(id: string, state: string, over: Partial<TaskRecord>): TaskRecord {
  return {
    id,
    key: id === "builder" ? "MET-7" : "MET-8",
    kind: "work",
    status: state === "done" || state === "dropped" ? state : "active",
    activity: state === "interrupted" ? "interrupted" : "idle",
    backlogSince: state === "backlog" ? START : null,
    ...(state === "closing" ? { pendingSettle: { action: "merge" } } : {}),
    ...over,
  } as unknown as TaskRecord;
}

const READING: CacheReading = {
  provider: CLAUDE_PROVIDER_ID,
  input: 6,
  cacheRead: 61_240,
  cacheWrite: 412,
  cacheLifetime: "1h",
  requestStartedAt: START,
  quietLook: null,
  at: START + 20_000,
};

const ANSWERED = `review-answer:review:${VERDICT_AT}`;

let at: { c: Case; builder: TaskRecord; review: TaskRecord } | undefined;
const now = () => {
  if (!at) throw new Error("no case is set");
  return at;
};
const cardsOf = (id: string) => {
  const { card } = now().c;
  const owner = card === "review-finding" || card === "reviewer" ? "review" : "builder";
  if (card === "none" || owner !== id) return [];
  return [{ taskId: id, ...(card === "review-finding" ? { reviewTaskId: "builder" } : {}) }];
};
const inbox = {
  woken: (_id: string, once: string) =>
    now().c.handoff === "same-version-answer" && once === ANSWERED,
  allFor: (id: string) =>
    id === "review" && now().c.handoff === "on-the-lane"
      ? [{ id: 4, facts: { kind: "review-handoff", head: NEWER, stage: "reread" } }]
      : [],
};
const options = {
  inbox,
  tasks: {
    get: (id: string) => (id === "builder" ? now().builder : now().review),
    note: () => {},
    graph: { openChildren: () => [now().review], verdictReviewOf: () => now().review },
  },
} as unknown as CrewSupervisorOptions;
const reviewsHost = {
  cards: {
    values: () => [...cardsOf("review"), ...cardsOf("builder")],
    openCardsFor: cardsOf,
    openMergeAction: () => (now().c.card === "merge" ? {} : undefined),
  },
  reviewBuilderOf: () => now().builder,
  stopped: (id: string) => (id === "builder" ? now().c.builder : now().c.reviewer) === "stopped",
} as unknown as ReviewsHost;

const reviews = new Reviews(options, reviewsHost);
/** The reviews whose builder's return waits for its computer. */
const waiting = new Reviews(options, reviewsHost);

const lookHost = {
  inbox,
  readings: () => [READING],
  runtime: () => undefined,
  laneHeld: () => false,
  rests: () => false,
  bypassesSupervision: () => true,
  builderWait: (review: TaskRecord) =>
    (now().c.handoff === "waits-for-computer" ? waiting : reviews).builderWait(review),
} as unknown as QuietLookHost;

function set(c: Case): void {
  const typed = validation(c);
  const newer = (kind: string) => c.handoff === kind;
  const verdict =
    typed && (c.verdict === "findings" || c.verdict === "blocked" ? c.verdict : "pass");
  const merge = approval(c.merge);
  at = {
    c,
    builder: record("builder", c.builder, {
      delivery: {
        headSha: HEAD,
        ...(typed ? { liveValidation: typed, reviewVerdict: verdict, reviewedAt: VERDICT_AT } : {}),
        ...(merge ? { mergeAuthorization: merge } : {}),
      },
    } as Partial<TaskRecord>),
    review: record("review", c.reviewer, {
      parentId: "builder",
      shape: { kind: "review", kind_source: "host:review" },
      delivery: {
        headSha: newer("newer-version") ? NEWER : HEAD,
        validationAssignment: {
          head: HEAD,
          revision: newer("newer-evidence") ? 2 : 1,
          scenarioRevision: 1,
          stateRevision: newer("newer-state") ? 1 : 0,
          effects: [],
        },
      },
    } as unknown as Partial<TaskRecord>),
  };
}

function every(): Case[] {
  const cases: Case[] = [];
  for (const verdict of VERDICTS)
    for (const asks of ASKS)
      for (const card of CARDS)
        for (const merge of MERGES)
          for (const builder of BUILDERS)
            for (const reviewer of REVIEWERS)
              for (const handoff of HANDOFFS) {
                // Without a verdict there is no finding, and only findings are answered at their own version.
                if (verdict === "none" && asks) continue;
                if (verdict !== "findings" && handoff === "same-version-answer") continue;
                cases.push({ verdict, asks, card, merge, builder, reviewer, handoff });
              }
  return cases;
}

describe("a quiet look on a reviewer, over every state it and its builder can be in", () => {
  it("goes exactly while the builder owes it an answer or a proof and nothing else decides", () => {
    set({
      verdict: "findings",
      asks: false,
      card: "none",
      merge: "none",
      builder: "active",
      reviewer: "active",
      handoff: "waits-for-computer",
    });
    expect(
      waiting.waitForLostReturn(
        now().builder,
        new DeviceOutOfReachError(undefined, { deviceId: MINI }),
        async () => {},
      ),
    ).toEqual({ kind: "waiting" });

    const wrong: string[] = [];
    const looks: Record<string, number> = {};
    const cases = every();
    for (const c of cases) {
      set(c);
      const facts = quietLookFacts(lookHost, now().review);
      const due = quietLookDue(facts, START + 54 * MINUTE);
      const got =
        due === "look" && facts.wait?.kind === "builder"
          ? `${facts.wait.builder} ${facts.wait.owes}`
          : due;
      const owes = owed(c);
      const want = owes ? `MET-7 ${owes}` : "wait";
      if (owes) looks[owes] = (looks[owes] ?? 0) + 1;
      if (got !== want && wrong.length < 5)
        wrong.push(`${JSON.stringify(c)}: ${got}, expected ${want}`);
    }
    expect(wrong).toEqual([]);
    // One look per wait, with no merge approval and with one taken back.
    expect(looks).toEqual({ findings: 2, blocked: 2, proof: 2 });
    expect(cases).toHaveLength(5 * 5 * 7 * 5 * (6 + 2 * 7 + 4 * 2 * 6));
  });
});
