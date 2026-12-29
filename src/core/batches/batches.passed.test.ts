import { type BatchChange, repairTrialOf } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";

// Intent: the captain's fix 2 from the daily velocity review: "Merge a held batch once its
// version passes, even on a rerun, and send a test-only fix declared meanwhile to the next
// batch." The project and its host are `batchesHarness.ts`; the held batch is
// `batches.test.ts`'s, two changes whose checks failed.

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

/** A repair's own change, a test-only fix declared the held batch's fix. */
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "test(parser): wait for the date fixture before reading it",
  body: "- The parser's date test waits for its fixture.",
  at: 7_000,
};

/** Two approved changes combined as pull request #31, held on failed checks. */
async function heldBatch() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests"), failed("lint")]);
  await home.pass();
  return home;
}

describe("a held batch whose version passes on a rerun", () => {
  it("merges a held version whose failed checks pass on a rerun after its fix was approved, and the fix forms the next batch", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(await home.batches.declareFix(REPO, FIX.taskId)).toBeUndefined();
    await home.pass();
    expect(home.open().hold).toBeDefined();
    home.host.report([passed("build"), passed("unit-tests"), passed("lint")]);
    home.host.ready("clean");
    home.approve(FIX);
    await home.pass();
    expect(home.host.merges.map((merge) => merge.head)).toEqual([held.head]);
    expect(home.place(PARSER)).toMatchObject({ state: "merged" });
    expect(home.members()).toEqual(["t-fix"]);
    expect(home.record().repairSet?.fixes.map((f) => f.taskId)).toEqual([FIX.taskId]);
    expect(home.heard.combinedOn.at(-1)).toEqual([held.head]);
  });

  it("takes the approved fix at once when the held version's checks still fail, and wakes no repair again", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(await home.batches.declareFix(REPO, FIX.taskId)).toBeUndefined();
    // The repair ran the failed checks again; they are still running when the fix is approved.
    home.host.report([passed("build"), running("unit-tests"), running("lint")]);
    await home.pass();
    expect(home.open().hold).toBeUndefined();
    home.approve(FIX);
    home.host.report([passed("build"), failed("unit-tests"), passed("lint")]);
    await home.pass();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.open().head).not.toBe(held.head);
    expect(home.host.merges).toEqual([]);
    expect(home.heard.held).toHaveLength(1);
  });

  // The version passed on the project's own rerun of its failed tests, while the host still
  // reads the first attempt's jobs failed, so the repair declares it.
  it("merges a held version its repair declared passed on a rerun, and sends the fix declared with it to the next batch", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(
      await home.batches.declarePassed(REPO, held.head, FIX.taskId, FIX.taskId),
    ).toBeUndefined();
    expect(home.record().repairSet?.fixes.map((f) => f.taskId)).toEqual([FIX.taskId]);
    // The task that declared it is recorded as the hold's repair, which the Batches panel names.
    expect(home.open().repair).toBe(FIX.taskId);
    // The host still reads the failed jobs; a check still running is waited for.
    home.host.report([passed("build"), failed("unit-tests"), failed("lint"), running("journeys")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(home.open().hold).toBeUndefined();

    home.approve(FIX);
    home.host.report([passed("build"), failed("unit-tests"), failed("lint"), passed("journeys")]);
    await home.pass();
    expect(home.host.merges.map((merge) => merge.head)).toEqual([held.head]);
    expect(home.members()).toEqual(["t-fix"]);
    expect(home.record().repairSet?.fixes.map((f) => f.taskId)).toEqual([FIX.taskId]);
  });

  it("holds a version declared passed when a check it did not answer fails", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(await home.batches.declarePassed(REPO, held.head)).toBeUndefined();
    home.host.report([passed("build"), failed("unit-tests"), failed("lint"), failed("journeys")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(home.open().hold).toMatchObject({ head: held.head, checks: ["journeys"] });
  });

  // Intent: a bug being fixed (docs/forge.md, "A held batch"): a passed version held by a rule
  // of the default branch was combined again as soon as its fix was approved. The bounded check
  // in `batches.heldFix.bounded.test.ts` owns that it is kept and merges; these own what still
  // makes the held batch take the fix.
  it("keeps a passed version a branch rule holds with its fix approved, and takes the fix once a check it did not answer fails", async () => {
    const home = await heldBatch();
    const held = home.open();
    await home.batches.declarePassed(REPO, held.head, FIX.taskId, FIX.taskId);
    home.host.ready("blocked");
    await home.pass();
    expect(home.open().hold).toMatchObject({ reason: "rules", head: held.head });
    home.approve(FIX);
    await home.pass();
    await home.pass();
    expect(home.open().head).toBe(held.head);
    expect(home.record().line.map((change) => change.taskId)).toEqual([FIX.taskId]);

    home.host.report([passed("build"), failed("unit-tests"), failed("lint"), failed("journeys")]);
    await home.pass();
    expect(home.open().head).not.toBe(held.head);
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.host.merges).toEqual([]);
    expect(home.heard.held).toHaveLength(1);
  });

  // Intent: `BATCH_DECLARATION_WORDS.fixNext` names this way in for a rule that itself needs the
  // fix, such as a review that asks for it: the repair gets the fix in without waiting for
  // something else, such as a failed check or a moved default branch, to combine the batch.
  it("combines a passed version a branch rule holds with its approved fix once the batch is tried again", async () => {
    const home = await heldBatch();
    const held = home.open();
    await home.batches.declarePassed(REPO, held.head, FIX.taskId, FIX.taskId);
    home.host.ready("blocked");
    await home.pass();
    home.approve(FIX);
    await home.pass();
    expect(home.open()).toMatchObject({ head: held.head, hold: { reason: "rules" } });

    expect(
      await home.batches.answer(REPO, { action: "try-again", head: held.head }),
    ).toBeUndefined();
    expect(home.open().head).not.toBe(held.head);
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.record().line).toEqual([]);
  });

  it("takes an approved fix at once when the host refused the passed version's merge, which is never sent again", async () => {
    const home = await heldBatch();
    const held = home.open();
    await home.batches.declarePassed(REPO, held.head, FIX.taskId, FIX.taskId);
    home.host.ready("clean");
    home.host.refusal = "Commits must have verified signatures.";
    await home.pass();
    expect(home.open().hold).toMatchObject({ reason: "merge-way", head: held.head });
    home.approve(FIX);
    await home.pass();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.host.merges.map((merge) => merge.head)).toEqual([held.head]);
  });

  it("takes another repair's fix while a rule holds a version that still carries a change sent back", async () => {
    const other: BatchChange = {
      ...FIX,
      taskId: "t-other-fix",
      branch: "fm/task-other-fix",
      head: "b8e1f04a7c2d9e5b3f6a0c8d1e4b7a2f5c9d0e3b",
      at: 8_000,
    };
    const home = await heldBatch();
    const held = home.open();
    await home.batches.declarePassed(REPO, held.head);
    home.host.ready("blocked");
    await home.pass();
    expect(home.open().hold).toMatchObject({ reason: "rules" });
    await home.batches.answer(
      REPO,
      {
        action: "send-back",
        head: held.head,
        changes: [{ taskId: "t-parser", reason: "its date test fails" }],
      },
      FIX.taskId,
    );
    home.closedTasks.add(FIX.taskId);
    await home.pass();
    expect(home.open().head).toBe(held.head);

    await home.batches.declareFix(REPO, other.taskId, other.head);
    home.approve(other);
    await home.pass();
    expect(home.members()).toEqual(["t-export", "t-other-fix"]);
    expect(home.host.merges).toEqual([]);
  });

  it("refuses a passed declaration for another version, a batch not held for its checks, or one waiting for its fix after a send-back", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(await home.batches.declarePassed(REPO, PARSER.head)).toBe("other-version");
    await home.batches.answer(
      REPO,
      {
        action: "send-back",
        head: held.head,
        changes: [{ taskId: "t-parser", reason: "its date test fails" }],
      },
      FIX.taskId,
    );
    expect(await home.batches.declarePassed(REPO, held.head)).toBe("sent-back");
    expect(home.record().repairSet?.passed).toBeUndefined();
    const fresh = setup();
    fresh.approve(PARSER);
    fresh.approve(EXPORT);
    await fresh.pass();
    expect(await fresh.batches.declarePassed(REPO, fresh.open().head)).toBe("not-held");
  });

  // Intent: INF-9435 approved plan part 3 (absorbs INF-8069): batch.passed accepts the early
  // run's version as well as the held version, answers only the failed checks named there,
  // leaves the held version held, and lets the fix approved at that version merge that commit.
  it("credits a declared pass at the early run's version, leaves the held version held, and merges that commit when the fix is approved", async () => {
    const home = await heldBatch();
    const held = home.open();
    home.builtOn.set(FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();

    const trial = repairTrialOf(home.record());
    expect(trial).toBeDefined();
    const trialHead = trial?.head as string;
    expect(trialHead).not.toBe(held.head);

    // One check fails on the early run; the held version's own hold stays unchanged.
    home.host.report([passed("build"), passed("unit-tests"), failed("mac-test")]);
    home.host.ready("clean");
    await home.pass();
    expect(repairTrialOf(home.record())?.failed).toEqual(["mac-test"]);

    expect(
      await home.batches.declarePassed(REPO, trialHead, undefined, FIX.taskId),
    ).toBeUndefined();
    expect(home.record().repairSet?.passed).toEqual({ head: trialHead, checks: ["mac-test"] });
    // The held version stays held with its own failed checks; nothing merges before approval.
    expect(home.open().hold).toMatchObject({ head: held.head, checks: ["unit-tests", "lint"] });
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(home.open().hold).toMatchObject({ head: held.head, checks: ["unit-tests", "lint"] });
    expect(repairTrialOf(home.record())?.failed).toBeUndefined();
    expect(repairTrialOf(home.record())?.passed).toBe(true);

    // Approving the fix at the credited early run's version and words merges that exact commit.
    home.approve(FIX);
    await home.pass();
    expect(home.host.merges.map((merge) => merge.head)).toEqual([trialHead]);
    expect(home.record().open).toBeUndefined();
    expect(home.record().receipts.map((receipt) => receipt.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-fix",
    ]);
  });

  it("keeps the early run failed when a check it did not answer fails at the early run's version", async () => {
    const home = await heldBatch();
    const held = home.open();
    home.builtOn.set(FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();

    const trialHead = repairTrialOf(home.record())?.head as string;
    home.host.report([passed("build"), failed("mac-test"), running("windows-test")]);
    home.host.ready("clean");
    await home.pass();
    expect(repairTrialOf(home.record())?.failed).toEqual(["mac-test"]);

    expect(await home.batches.declarePassed(REPO, trialHead)).toBeUndefined();
    home.host.report([passed("build"), failed("mac-test"), failed("windows-test")]);
    await home.pass();

    expect(repairTrialOf(home.record())?.failed).toEqual(["windows-test"]);
    expect(repairTrialOf(home.record())?.passed).toBeUndefined();
    expect(home.open().hold).toMatchObject({ head: held.head, checks: ["unit-tests", "lint"] });
    expect(home.host.merges).toEqual([]);

    // Crediting the later failure at the same early-run commit unions with the first credited check
    // instead of dropping mac-test, so the run passes and merges when the fix is approved.
    expect(await home.batches.declarePassed(REPO, trialHead)).toBeUndefined();
    expect(home.record().repairSet?.passed).toEqual({
      head: trialHead,
      checks: ["mac-test", "windows-test"],
    });
    await home.pass();
    expect(repairTrialOf(home.record())?.failed).toBeUndefined();
    expect(repairTrialOf(home.record())?.passed).toBe(true);

    home.approve(FIX);
    await home.pass();
    expect(home.host.merges.map((merge) => merge.head)).toEqual([trialHead]);
  });

  it("refuses declarePassed when no failed checks are recorded yet at that version and unions repeated passes on the held version", async () => {
    const home = await heldBatch();
    const held = home.open();
    home.builtOn.set(FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();

    // Before the early run has any failed checks read, declaring passed there is refused.
    const trialHead = repairTrialOf(home.record())?.head as string;
    expect(await home.batches.declarePassed(REPO, trialHead)).toBe("no-failed-checks");
    expect(home.record().repairSet?.passed).toBeUndefined();

    // On the held version, a second pass after a later check fails unions with the earlier pass.
    const heldOnly = await heldBatch();
    const heldVersion = heldOnly.open();
    heldOnly.host.report([
      passed("build"),
      failed("unit-tests"),
      failed("lint"),
      failed("journeys"),
    ]);
    heldOnly.host.ready("clean");
    expect(await heldOnly.batches.declarePassed(REPO, heldVersion.head)).toBeUndefined();
    await heldOnly.pass();
    expect(heldOnly.open().hold).toMatchObject({ head: heldVersion.head, checks: ["journeys"] });

    expect(await heldOnly.batches.declarePassed(REPO, heldVersion.head)).toBeUndefined();
    expect(heldOnly.record().repairSet?.passed).toEqual({
      head: heldVersion.head,
      checks: ["unit-tests", "lint", "journeys"],
    });
    await heldOnly.pass();
    expect(heldOnly.host.merges.map((merge) => merge.head)).toEqual([heldVersion.head]);
  });

  it("accepts declarePassed at the early run's version after a send-back beside a fix while refusing the held version", async () => {
    const home = await heldBatch();
    const held = home.open();
    home.builtOn.set(FIX.head, held.head);
    expect(
      await home.batches.answer(
        REPO,
        {
          action: "send-back",
          head: held.head,
          changes: [{ taskId: "t-parser", reason: "its date test fails" }],
        },
        FIX.taskId,
        FIX.taskId,
        FIX.head,
      ),
    ).toBeUndefined();
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();

    const trialHead = repairTrialOf(home.record())?.head as string;
    home.host.report([passed("build"), failed("mac-test")]);
    home.host.ready("clean");
    await home.pass();

    expect(await home.batches.declarePassed(REPO, held.head)).toBe("sent-back");
    expect(await home.batches.declarePassed(REPO, trialHead)).toBeUndefined();
    home.approve(FIX);
    await home.pass();

    expect(home.host.merges.map((merge) => merge.head)).toEqual([trialHead]);
    expect(home.record().receipts.map((receipt) => receipt.taskId)).toEqual(["t-export", "t-fix"]);
  });
});

// Formal verification (INF-9435 approved plan part 3):
// Rule: A declared pass answers failed checks only at the version it names and never ends the
// held version's hold.
// Method: fixed-seed property test over declarePassed and follow across generated sequences of
// check states, early runs, declared passes, and fix approvals.
describe("property: a declared pass answers failed checks only at its named version and never ends the held version's hold", () => {
  const SEED = 0x9435;
  const CASES = 30;
  const STEPS = 10;
  const CHECKS = ["build", "unit-tests", "lint", "mac-test", "windows-test"] as const;

  function rng(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  it("holds across 30 seeded sequences of declarePassed, check readings, early runs, and approvals", async () => {
    const next = rng(SEED);
    for (let c = 0; c < CASES; c++) {
      const home = await heldBatch();
      const held = home.open();
      home.builtOn.set(FIX.head, held.head);
      expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
      await home.pass();

      let trialStarted = false;
      let fixApproved = false;
      let lastReport: ReturnType<typeof passed>[] = [
        passed("build"),
        failed("unit-tests"),
        failed("lint"),
      ];

      for (let s = 0; s < STEPS; s++) {
        if (!home.record().open) break;
        const where = `case ${c} step ${s}`;
        const roll = next();

        if (!trialStarted && roll < 0.35) {
          const { taskId, branch, head, title, body } = FIX;
          await home.batches.revise(REPO, { taskId, branch, head, title, body });
          await home.pass();
          trialStarted = Boolean(repairTrialOf(home.record()));
        } else if (roll < 0.6) {
          // Report a random combination of check states on the current PR head.
          const states = CHECKS.map((name) => {
            const r = next();
            return r < 0.55 ? passed(name) : r < 0.85 ? failed(name) : running(name);
          });
          lastReport = states;
          home.host.report(states);
          if (next() < 0.7) home.host.ready("clean");
        } else if (roll < 0.85) {
          // Declare passed at the held version, the early run's version, or an unrelated version.
          const trial = repairTrialOf(home.record());
          const targetRoll = next();
          const target =
            targetRoll < 0.45 && trial ? trial.head : targetRoll < 0.8 ? held.head : PARSER.head;
          const beforePassed = home.record().repairSet?.passed;
          const beforeHold = home.record().open?.hold;
          const refused = await home.batches.declarePassed(REPO, target);
          if (target === PARSER.head) {
            expect(refused, where).toBe(beforeHold ? "other-version" : "not-held");
            expect(home.record().repairSet?.passed, where).toEqual(beforePassed);
          } else if (refused === undefined && trial && target === trial.head) {
            // Declaring a pass at the early run's version must never end the held version's hold.
            expect(home.record().open?.hold, where).toEqual(beforeHold);
            expect(home.record().repairSet?.passed?.head, where).toBe(trial.head);
          }
        } else if (!fixApproved) {
          home.approve(FIX);
          fixApproved = true;
        }

        const beforePass = home.record();
        const trialBefore = repairTrialOf(beforePass);
        const passedBefore = beforePass.repairSet?.passed;
        await home.pass();
        const afterPass = home.record();
        const trialAfter = repairTrialOf(afterPass);

        // Invariant 1: a pass declared at the early run's version never ends the held version's
        // hold while the batch has not promoted and merged that early run.
        if (
          passedBefore &&
          trialBefore &&
          passedBefore.head === trialBefore.head &&
          afterPass.open &&
          afterPass.open.head === held.head
        ) {
          expect(afterPass.open.hold?.head, where).toBe(held.head);
        }

        // Invariant 2: any red check at the active head that is NOT answered by a declared pass
        // naming that exact head must never be treated as passing.
        const redNames = lastReport
          .filter((item) => item.state === "failure")
          .map((item) => item.name);
        if (trialBefore && trialAfter && trialAfter.head === trialBefore.head) {
          const answeredAtTrial = passedBefore?.head === trialAfter.head ? passedBefore.checks : [];
          const unanswered = redNames.filter((name) => !answeredAtTrial.includes(name));
          if (unanswered.length > 0) {
            expect(trialAfter.passed, where).toBeUndefined();
            expect(
              home.host.merges.some((m) => m.head === trialAfter.head),
              where,
            ).toBe(false);
          }
        }
        if (!trialBefore && afterPass.open?.head === held.head) {
          const answeredAtHeld = passedBefore?.head === held.head ? passedBefore.checks : [];
          const unanswered = redNames.filter((name) => !answeredAtHeld.includes(name));
          if (unanswered.length > 0) {
            expect(
              home.host.merges.some((m) => m.head === held.head),
              where,
            ).toBe(false);
          }
        }
      }
    }
  });
});
