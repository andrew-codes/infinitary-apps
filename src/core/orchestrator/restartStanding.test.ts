/**
 * Outside request #1523's rule, as the restart's words render it over every
 * way a task's conversation is replaced (`CrewmateRestart`): given the task's
 * standing now, the first turn of the conversation that replaces the earlier
 * one carries its current Already allowed list after the brief its first turn
 * read, with its current policies, and never a list the brief carried as if
 * it stood now (docs/delivery-rigor.md, "What the captain already allowed").
 * A bounded check: every restart kind, crossed with every shape of list,
 * brief and policies below, rendered by the real restart row and renderer.
 * That the turns serving a restart read the standing now is the core tests'
 * part (`taskMoves.restartYeses.test.ts`, the waited restart in
 * `crewSessions.leftModel.test.ts`).
 */
import {
  type AlreadyAllowed,
  alreadyAllowedWords,
  NOTHING_ALREADY_ALLOWED,
} from "@shared/captainAllowances";
import type { EffectiveTaskPolicies } from "@shared/taskPolicies";
import { describe, expect, it } from "vitest";
import type { InboxRow } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewmateRestart } from "./crewSession";
import { foldStandingWords, restartStanding, rowsWithStanding } from "./restartStanding";
import { conversationRestartWake } from "./turnWakes";
import { laneTurnText } from "./wakes";

const FROM = "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";

/** One of each `CrewmateRestart` kind, the computer move's three ways included. */
const KINDS: readonly CrewmateRestart[] = [
  { from: FROM, changed: "moved", to: "Codex (gpt-6.1-sol)" },
  { from: FROM, changed: ["prompt"], parts: { update: true } },
  { from: FROM, changed: ["instructions"] },
  { from: FROM, changed: "unopenable" },
  { from: FROM, changed: "context" },
  { from: FROM, changed: "refused" },
  { from: FROM, changed: "crashed" },
  { from: FROM, changed: "repair", level: "normal", head: "4be1c0d9a7f3", at: 1_765_000_000_000 },
  { from: FROM, changed: "computer", to: "Studio Mac" },
  {
    from: FROM,
    changed: "computer",
    to: "Studio Mac",
    leftBehind: { on: "Travel laptop", head: "9c2e71aa04b1" },
  },
  { from: FROM, changed: "computer", to: "Studio Mac", joined: true },
];

const GIVEN = {
  words: 'You chose "Allow for this task" on "May I use the staging database?"',
  covers: "run the meter's live check against the staging database, for the rest of this task",
  card: "card-staging-consent",
  at: 1_765_000_100_000,
};
const TAKEN = {
  words: 'You chose "Yes, once" on "May I post on the issue?"',
  covers: "post one comment on the issue thread",
  card: "card-issue-comment",
  at: 1_765_000_050_000,
};
const OVERRIDE = {
  words: "Merge it even though the checks failed",
  holds: ["checks" as const],
  until: "task" as const,
};

/** What can stand now: nothing, a yes, the standing override, or both. */
const NOW: readonly AlreadyAllowed[] = [
  { allowances: [] },
  { allowances: [GIVEN] },
  { override: OVERRIDE, allowances: [] },
  { override: OVERRIDE, allowances: [GIVEN] },
];

const POLICIES: EffectiveTaskPolicies = {
  delivery: { value: "queue-pr", source: "project" },
  autonomy: { value: false, source: "project" },
  rigor: { value: "reviewed", source: "task", requested: "reviewed" },
  revision: 2,
};

const GOAL = "Change the meter's export so old readers still open it.";
/** The brief as its first turn read it: none recorded, one with no list, one whose list held a yes since taken back. */
const BRIEFS: readonly (string | undefined)[] = [
  undefined,
  `${GOAL}\n\nCurrent task policies: {"delivery":{"value":"direct-pr","source":"project"}}.`,
  `${GOAL}\n\n${alreadyAllowedWords({ allowances: [TAKEN] }, "crewmate", "infinitary-forge-axi write")}`,
];

function firstTurn(
  restart: CrewmateRestart,
  brief: string | undefined,
  now: AlreadyAllowed,
  policies?: EffectiveTaskPolicies,
): string {
  const wake = conversationRestartWake({
    restart,
    taskKey: "INF-1523",
    ...(brief ? { brief } : {}),
    earlier: "/work/crewmates/s-old.jsonl",
  });
  const row = { id: 1, cuts: 0, facts: wake.facts } as unknown as InboxRow;
  return laneTurnText(rowsWithStanding([row], { allowed: now, ...(policies ? { policies } : {}) }));
}

describe("#1523: every replacing conversation reads the task's current list", () => {
  const cases = KINDS.flatMap((restart) =>
    BRIEFS.flatMap((brief) =>
      NOW.flatMap((now) =>
        [undefined, POLICIES].map((policies) => ({ restart, brief, now, policies })),
      ),
    ),
  );

  it(`holds for all ${KINDS.length * BRIEFS.length * NOW.length * 2} cases`, () => {
    expect(cases).toHaveLength(264);
    for (const { restart, brief, now, policies } of cases) {
      const text = firstTurn(restart, brief, now, policies);
      const label = JSON.stringify({
        restart: restart.changed,
        brief: BRIEFS.indexOf(brief),
        now,
        policies: !!policies,
      });
      const briefEnd = brief ? text.indexOf(brief) + brief.length : 0;
      if (brief) expect(text.indexOf(brief), label).toBeGreaterThan(-1);
      const after = text.slice(briefEnd);
      const back = after.indexOf("The message that brought you back follows.");
      expect(back, label).toBeGreaterThan(-1);
      const served = after.slice(0, back);
      // A yes or override standing now is served after the brief.
      if (now.allowances.length > 0) expect(served, label).toContain(GIVEN.covers);
      if (now.override) expect(served, label).toContain(OVERRIDE.words);
      // A yes the brief carried that no longer stands is never served as current.
      expect(served, label).not.toContain(TAKEN.covers);
      const nothingNow = now.allowances.length === 0 && !now.override;
      const briefListed = brief === BRIEFS[2];
      expect(served.includes(NOTHING_ALREADY_ALLOWED), label).toBe(nothingNow && briefListed);
      expect(served.includes('Current task policies: {"delivery":{"value":"queue-pr"'), label).toBe(
        policies !== undefined,
      );
      const anything = !nothingNow || briefListed || policies !== undefined;
      expect(served.includes("they replace any Already allowed list or task policies"), label).toBe(
        anything,
      );
    }
  });

  it("adds nothing to a review's restart, whose assignment carries its builder's list", () => {
    const tasks = {
      get: () => undefined,
      byKey: () => undefined,
      graph: { escalatedFrom: () => [] },
      capture: { handedOver: () => [] },
      policiesOf: () => POLICIES,
    };
    const review = { id: "t-review", shape: { kind: "review" } } as unknown as TaskRecord;
    const now = restartStanding(tasks, review);
    expect(now).toBeUndefined();
    const brief = BRIEFS[2] as string;
    const restart = conversationRestartWake({
      restart: KINDS[0] as CrewmateRestart,
      taskKey: "INF-1523",
      brief,
      reviewRest: true,
    });
    const text = laneTurnText(
      rowsWithStanding([{ id: 1, cuts: 0, facts: restart.facts } as unknown as InboxRow], now),
    );
    expect(text).not.toContain("as they stand now");
    expect(text).not.toContain(NOTHING_ALREADY_ALLOWED);
  });

  it("serves a fold's list only after a fold the host heard, never on the may-have-folded line", () => {
    const yes: AlreadyAllowed = { allowances: [GIVEN] };
    expect(foldStandingWords("folded", { allowed: yes })).toContain(GIVEN.covers);
    expect(foldStandingWords("folded", { allowed: { allowances: [] } })).toBe(
      NOTHING_ALREADY_ALLOWED,
    );
    expect(foldStandingWords("maybe", { allowed: yes })).toBeUndefined();
    expect(foldStandingWords("folded", undefined)).toBeUndefined();
  });
});
