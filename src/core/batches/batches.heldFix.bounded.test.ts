import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import {
  EVERY_WAY,
  failed,
  passed,
  REPO,
  running,
  setup,
} from "../../../tests/helpers/batchesHarness";

// Intent: two bugs being fixed, both a held batch running checks certain to fail because its
// repair was missing (docs/forge.md, "A held batch"). A send-back beside the fix during the
// fix's early run put the held version, which had failed, back on the batch's branch; and a
// batch the fix had joined was combined again without it while its next version was still in
// its own branch check. The rules, one sentence each:
//
// 1. Once a change was sent back from a held batch, or one of its members left or was
//    reworded, no later push puts a version whose checks already failed on its branch.
// 2. Once a declared fix joined a batch that held, every later push of that batch carries a
//    version of the fix, while the fix's task is open and its declaration stands.
//
// And a third bug: a pass declared with the fix withdrawn left the early run's commit on the
// branch. Its rule:
//
// 3. Once the held version is declared passed, that version is the one on its batch's branch and
//    the one that merges, whatever the fix's early run was doing and whether the declaration
//    keeps the fix or withdraws it, and however long a rule of the default branch or the
//    project's allowed merges hold it after its checks passed - while its members and the default
//    branch stand as they were, no check the declaration did not answer fails, the host has not
//    refused its merge and no one presses Try again. Where one of these does not hold, the batch
//    may be combined again. A fix approved meanwhile goes to the next batch.
//
// The last part of that rule is a fourth bug (docs/forge.md, "A held batch"): a passed version
// that a branch rule held was combined again with the fix as soon as the fix was approved.
//
// Bounded check: every combination of the events named below, each followed by a pass, run on
// the real Batches over its stand-in host (`batchesHarness.ts`).

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};
const FIX_NEXT: BatchChange = { ...FIX, head: "b8e1f04a7c2d9e5b3f6a0c8d1e4b7a2f5c9d0e3b" };
const REASON = "its export test fails on the batch's version";
const REWORDED = { ...EXPORT, body: "- A report exports as quoted CSV." };

type Home = ReturnType<typeof setup>;

/** Each version whose checks the host read failed, with how many pushes came before. */
type Failed = Map<string, number>;

function reportFailed(home: Home, failedAt: Failed) {
  home.host.report([passed("build"), failed("unit-tests")]);
  const head = home.host.batchHead();
  if (!failedAt.has(head)) failedAt.set(head, home.heard.pushes.length);
}

const membersOf = (home: Home) =>
  JSON.stringify(
    (home.record().open?.members ?? []).map(({ taskId, head, title, body }) => [
      taskId,
      head,
      title,
      body,
    ]),
  );

const MEMBER_CHANGES = [
  "the repair sends a change back beside the fix",
  "the repair sends a change back alone",
  "the repair sends a change back and withdraws the fix",
  "a member leaves",
  "a member is reworded",
] as const;
const THEN = [
  "another pass",
  "the fix is approved",
  "the batch's checks fail",
  "the repair withdraws the fix",
  "the app restarts",
] as const;
type EarlyRunEvent = (typeof MEMBER_CHANGES)[number] | (typeof THEN)[number];

/** Two approved changes held on a failed check, a third in line, and the fix's early run. */
async function heldWithEarlyRun(failedAt: Failed) {
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  reportFailed(home, failedAt);
  await home.pass();
  home.approve(LEGEND);
  await home.pass();
  const held = home.open();
  home.builtOn.set(FIX.head, held.head);
  await home.batches.declareFix(REPO, FIX.taskId, FIX.head);
  await home.pass();
  const { taskId, branch, head, title, body } = FIX;
  await home.batches.revise(REPO, { taskId, branch, head, title, body });
  await home.pass();
  home.host.report([passed("build"), running("unit-tests")]);
  return { home, held: held.head };
}

async function earlyRunEvent(home: Home, held: string, event: EarlyRunEvent, failedAt: Failed) {
  const sendBack = {
    action: "send-back" as const,
    head: held,
    changes: [{ taskId: EXPORT.taskId, reason: REASON }],
  };
  if (event === "the repair sends a change back beside the fix")
    await home.batches.answer(REPO, sendBack, FIX.taskId);
  if (event === "the repair sends a change back alone") await home.batches.answer(REPO, sendBack);
  if (event === "the repair sends a change back and withdraws the fix")
    await home.batches.answer(REPO, sendBack, { withdraw: FIX.taskId });
  if (event === "a member leaves") await home.batches.withdraw(REPO, PARSER.taskId);
  if (event === "a member is reworded") await home.batches.revise(REPO, REWORDED);
  if (event === "the fix is approved") await home.approve(FIX);
  if (event === "the batch's checks fail") reportFailed(home, failedAt);
  if (event === "the repair withdraws the fix") await home.batches.withdrawFix(REPO, FIX.taskId);
  if (event === "the app restarts") await home.restart();
  await home.pass();
}

const EARLY_RUN_AT = ["still runs", "passed", "failed"] as const;
const PASS_DECLARED = [
  "leaving the fix as it is",
  "declaring the fix beside it",
  "withdrawing the fix beside it",
] as const;
const AFTER_THE_PASS = [
  ["another pass"],
  ["the fix is approved"],
  ["the app restarts"],
  ["the fix is approved", "the app restarts"],
] as const;
/** What keeps the version from merging as those events come, each ended by the host alone. */
const KEPT_FROM_MERGING = [
  "a check that still runs",
  "a rule of the default branch",
  "a project that allows only squash merges",
] as const;
/** The hold each leaves on the batch once its answered checks are read. */
const HELD_FOR = {
  "a check that still runs": undefined,
  "a rule of the default branch": "rules",
  "a project that allows only squash merges": "merge-way",
} as const;

const JOINED_EVENTS = [
  "the fix's approval moves to its next version",
  "the fix's story is confirmed at its next version",
  "the fix's next version is approved",
  "a member leaves",
  "the batch's checks fail",
] as const;
type JoinedEvent = (typeof JOINED_EVENTS)[number];

/** Two approved changes held on a failed check, and the declared fix joined at its approval. */
async function heldWithFixJoined() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
  await home.batches.declareFix(REPO, FIX.taskId);
  await home.approve(FIX);
  await home.pass();
  home.host.report([passed("build"), running("unit-tests")]);
  return home;
}

async function joinedEvent(home: Home, event: JoinedEvent) {
  if (event === "the fix's approval moves to its next version")
    home.approvals.set(FIX.taskId, FIX_NEXT.head);
  if (event === "the fix's story is confirmed at its next version") {
    const { taskId, branch, head, title, body } = FIX_NEXT;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
  }
  if (event === "the fix's next version is approved") await home.approve(FIX_NEXT);
  if (event === "a member leaves") await home.batches.withdraw(REPO, PARSER.taskId);
  if (event === "the batch's checks fail")
    home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
}

describe("a held batch's repair (bounded check)", () => {
  it("never puts a version that failed on the branch again once its members changed during the fix's early run, for every member change and each next event", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: string[] = [];
    let cases = 0;
    for (const change of MEMBER_CHANGES)
      for (const then of THEN) {
        cases++;
        const failedAt: Failed = new Map();
        const { home, held } = await heldWithEarlyRun(failedAt);
        const from = home.heard.pushes.length;
        const before = membersOf(home);
        await earlyRunEvent(home, held, change, failedAt);
        if (membersOf(home) === before) {
          broken.push(`${change}: changed no member`);
          continue;
        }
        await earlyRunEvent(home, held, then, failedAt);
        const again = home.heard.pushes.flatMap((push, at) => {
          const failedBefore = failedAt.get(push.head);
          return at >= from && failedBefore !== undefined && failedBefore <= at ? [push.head] : [];
        });
        if (again.length) broken.push(`${change} / ${then}: pushed ${again.join(", ")} again`);
      }
    vi.restoreAllMocks();
    expect(cases).toBe(25);
    expect(broken).toEqual([]);
  }, 120_000);

  it.each(KEPT_FROM_MERGING)(
    "merges the held version once it is declared passed and %s kept it, for every state of the fix's early run, every way to declare it and each next event",
    async (kept) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const broken: string[] = [];
      let cases = 0;
      for (const run of EARLY_RUN_AT)
        for (const declared of PASS_DECLARED)
          for (const then of AFTER_THE_PASS) {
            cases++;
            const at = `early run ${run} / declared ${declared} / ${then}`;
            const failedAt: Failed = new Map();
            const { home, held } = await heldWithEarlyRun(failedAt);
            const branch = home.open().branch;
            if (run === "passed") home.host.report([passed("build"), passed("unit-tests")]);
            if (run === "failed") reportFailed(home, failedAt);
            await home.pass();
            if (home.host.branches.get(branch) === held) {
              broken.push(`${at}: no early run sat on the branch`);
              continue;
            }
            const fix =
              declared === "declaring the fix beside it"
                ? FIX.taskId
                : declared === "withdrawing the fix beside it"
                  ? { withdraw: FIX.taskId }
                  : undefined;
            const answered = [passed("build"), failed("unit-tests")];
            const checksDone = [...answered, passed("journeys")];
            const stillRuns = kept === "a check that still runs";
            home.host.checks.set(held, stillRuns ? [...answered, running("journeys")] : checksDone);
            home.host.ready(kept === "a rule of the default branch" ? "blocked" : "clean");
            if (kept === "a project that allows only squash merges")
              home.host.ways = { squash: true, rebase: false, merge: false };
            const refused = await home.batches.declarePassed(REPO, held, fix, FIX.taskId);
            if (refused) broken.push(`${at}: refused as ${refused}`);
            // The pass that reads it passed holds it for the rule or the setting, so the events
            // below meet a hold that is no longer for its checks.
            await home.pass();
            const reason = home.open().hold?.reason;
            if (reason !== HELD_FOR[kept]) broken.push(`${at}: held for ${reason}`);
            for (const event of then) {
              await earlyRunEvent(home, held, event, failedAt);
              const on = home.host.branches.get(branch);
              if (on !== held) broken.push(`${at}: the branch holds ${on} after ${event}`);
            }
            home.host.checks.set(held, checksDone);
            home.host.ready("clean");
            home.host.ways = EVERY_WAY;
            await home.pass();
            await home.pass();
            const merged = home.host.merges.map((merge) => merge.head);
            if (merged.length !== 1 || merged[0] !== held)
              broken.push(`${at}: merged ${merged.join(", ") || "nothing"}`);
            const approved = then.some((event) => event === "the fix is approved");
            const next = [...(home.record().open?.members ?? []), ...home.record().line].map(
              (change) => change.taskId,
            );
            if (next.includes(FIX.taskId) !== approved)
              broken.push(`${at}: the next batch and line carry ${next.join(", ") || "nothing"}`);
          }
      vi.restoreAllMocks();
      expect(cases).toBe(36);
      expect(broken).toEqual([]);
    },
    120_000,
  );

  it("carries the joined fix in every later push of its batch, over every sequence of two events", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: string[] = [];
    let cases = 0;
    for (const first of JOINED_EVENTS)
      for (const second of JOINED_EVENTS) {
        cases++;
        const home = await heldWithFixJoined();
        const from = home.heard.pushes.length;
        await joinedEvent(home, first);
        await joinedEvent(home, second);
        const without = home.heard.pushes
          .slice(from)
          .filter(
            (push) =>
              !(home.host.carried.get(push.head) ?? []).some(
                (commit) => commit.title === FIX.title,
              ),
          );
        if (without.length)
          broken.push(
            `${first} / ${second}: pushed ${without.map((push) => push.head).join(", ")} without the fix`,
          );
      }
    vi.restoreAllMocks();
    expect(cases).toBe(25);
    expect(broken).toEqual([]);
  }, 120_000);
});
