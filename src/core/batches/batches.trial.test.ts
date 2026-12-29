import {
  type BatchChange,
  type BatchRecord,
  repairFixesOf,
  repairTrialOf,
  waitingUntilWords,
} from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, id, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";
import { stub } from "../../../tests/helpers/githubForgeStub";
import { BATCH_WORDS } from "./batches";
import { LEFT_OUT_WORDS } from "./combine";
import { BATCH_DESCRIPTION_WORDS } from "./description";
import { builtOnVersions } from "./line";

// Intent: the captain's approved plan for a held batch's declared fix (docs/forge.md, "A held
// batch"): once the fix's story is confirmed on its own branch, the batch runs its own checks
// at the held version plus the fix; at the fix's approval, a passed run at that same version
// merges that exact commit, otherwise the held changes combine with the approved fixes alone
// (the captain's pick on INF-7598's card); and changes waiting in line then wait for the
// project's batch gap (the captain's answer). The project and its host are `batchesHarness.ts`.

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
/** The repair's own change, declared the held batch's fix and built on its held version. */
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};
/** Another task's fix for the same held batch. */
const OTHER_FIX: BatchChange = {
  taskId: "t-quotes",
  branch: "fm/task-quotes",
  head: "7e8f9a0b1c2d3e4f5061728394a5b6c7d8e9f0a1",
  title: "fix(export): quote dates that hold a comma",
  body: "- A date with a comma stays in its column.",
  at: 7_500,
};
const FIX_AGAIN: BatchChange = { ...FIX, head: "b8e1f04a7c2d9e5b3f6a0c8d1e4b7a2f5c9d0e3b" };
const HOURS_3 = 3 * 60 * 60 * 1000;

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Two approved changes held on a failed check, a third waiting in line, and a fix
 * declared and built on the held version, its story not confirmed yet.
 */
async function heldWithFix() {
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
  home.approve(LEGEND);
  await home.pass();
  const held = home.open();
  home.builtOn.set(FIX.head, held.head);
  home.builtOn.set(FIX_AGAIN.head, held.head);
  expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
  await home.pass();
  return { home, held };
}

/** The fix's crewmate confirms its story at its version on its own branch. */
async function confirm(home: ReturnType<typeof setup>, change: BatchChange) {
  await home.confirm(change);
  await home.pass();
}

describe("a held batch's early run with its declared fix", () => {
  it("runs the batch's checks at the held version plus the fix once its story is confirmed, keeping the line out", async () => {
    const { home, held } = await heldWithFix();
    const pushes = home.heard.pushes.length;

    await confirm(home, FIX);

    const trial = repairTrialOf(home.record());
    expect(trial).toMatchObject({ task: FIX.taskId, version: FIX.head, base: held.base });
    expect(trial?.members.map((member) => member.taskId)).toEqual([
      "t-parser",
      "t-export",
      "t-fix",
    ]);
    expect(trial?.members.at(-1)?.heldBase).toBe(held.head);
    // Pushed to the batch's own branch, where its pull request runs the checks.
    expect(home.heard.pushes.slice(pushes)).toEqual([
      { branch: held.branch, head: trial?.head, expected: held.head },
    ]);
    expect(home.host.pulls.get(31)?.head).toBe(trial?.head);
    expect([...home.host.pulls.keys()]).toEqual([31]);
    // The batch stays held at its version: nothing merged, the line still waits.
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.members()).toEqual(["t-parser", "t-export"]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
    expect(home.host.merges).toEqual([]);
    // The pull request's description names the fix its commit carries, not approved yet.
    expect(home.host.pulls.get(31)?.body).toContain(BATCH_DESCRIPTION_WORDS.trial(FIX.title));
    expect(home.heard.notes).toContainEqual(BATCH_WORDS.trial("meter", "#31"));
    expect(home.heard.taskNotes).toContainEqual({
      taskId: FIX.taskId,
      text: BATCH_WORDS.trialTask("#31"),
    });

    // The same story confirmed again starts nothing new.
    await confirm(home, FIX);
    expect(home.heard.pushes).toHaveLength(pushes + 1);
  });

  // INF-19761: a write goes through "while a batch pass runs long", and the run's own turn, asked
  // beside the passes, combines for as long.
  it("lets an approval in at once while the run combines, and starts that run once", async () => {
    const { home, held } = await heldWithFix();
    const pushes = home.heard.pushes.length;
    const combines = home.heard.combinedOn.length;
    const letGo = home.slowRead("combine");
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await settle();
    expect(home.heard.combinedOn).toHaveLength(combines + 1);

    const axis = { ...LEGEND, taskId: "t-axis", branch: "fm/task-axis", head: id("axis") };
    let approved = false;
    void home.approve(axis).then(() => {
      approved = true;
    });
    await settle();
    expect(approved).toBe(true);

    letGo();
    await home.pass();
    const trial = repairTrialOf(home.record());
    expect(trial).toMatchObject({ task: FIX.taskId, version: FIX.head });
    expect(home.heard.combinedOn).toHaveLength(combines + 1);
    expect(home.heard.pushes.slice(pushes)).toEqual([
      { branch: held.branch, head: trial?.head, expected: held.head },
    ]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend", "t-axis"]);
  });

  // Outside issue #355, INF-10303's plan spec 1: the early run reads an empty reading by the
  // batch's own rule, so a run where no check ran passes only under the project's record that
  // it runs none, a minute after the run's push.
  it("passes a run where no check ran only under the project's record, a minute after its push", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([]);
    home.host.ready("clean");
    home.advance(2 * 60 * 60_000);
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBeUndefined();
    // The record stands from now: the run, pushed long ago, counts as no checks at once.
    home.repos.configure(REPO, { requireChecks: false });
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBe(true);
  });

  it("waits a minute after the run's push before its reading where no check ran counts as no checks", async () => {
    const { home } = await heldWithFix();
    home.repos.configure(REPO, { requireChecks: false });
    await confirm(home, FIX);
    home.host.report([]);
    home.host.ready("clean");
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBeUndefined();
    home.advance(60_000);
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBe(true);
  });

  // Intent: the bug INF-19710 fixes. Batch run 52045133278 ended in success with one job failed,
  // its "Watch for a stop", which its workflow lets fail and whose runner was lost. The names,
  // ids and answers are that run's, as GitHub gave them.
  it("merges an approved run by itself once GitHub ends it in success with a job its workflow lets fail", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    const trial = repairTrialOf(home.record());
    await home.approve(FIX);
    home.host.ready("clean");
    const change = {
      number: 3001,
      url: null,
      branch: "infinitary-batch/53dde658",
      headSha: "c2b33fe32ea925cca72398eb6665b220fcb42f21",
    };
    const at = `/repos/octo/meter/commits/${change.headSha}`;
    const check = (checkId: number, name: string, conclusion: string) => ({
      id: checkId,
      name: `Merge batch · Batch checks / Merge batch · ${name}`,
      status: "completed",
      conclusion,
      check_suite: { id: 140704732620 },
      app: { slug: "github-actions" },
      pull_requests: [{ number: 3001 }],
    });
    let run: { status: string; conclusion: string | null } = {
      status: "in_progress",
      conclusion: null,
    };
    const { forge } = await stub({
      [`GET ${at}/check-runs`]: () => ({
        json: {
          check_runs: [
            check(160925141689, "Watch for a stop", "failure"),
            check(160925142033, "Desktop checks", "success"),
          ],
        },
      }),
      [`GET ${at}/status`]: () => ({ json: { statuses: [] } }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: {
          total_count: 1,
          workflow_runs: [
            {
              id: 52045133278,
              name: "batch",
              ...run,
              check_suite_id: 140704732620,
              workflow_id: 424213309,
              event: "pull_request",
              run_number: 1566,
              run_attempt: 1,
              head_branch: change.branch,
              head_repository: { full_name: "octo/meter" },
              pull_requests: [{ number: 3001 }],
            },
          ],
        },
      }),
      "GET /repos/octo/meter/actions/jobs/160925141689": () => ({
        json: { id: 160925141689, run_id: 52045133278, conclusion: "failure" },
      }),
      "GET /repos/octo/meter/pulls/3001": () => ({ json: { number: 3001, base: { ref: "main" } } }),
      "GET /repos/octo/meter/rules/branches/main": () => ({ json: [] }),
      "GET /repos/octo/meter/branches/main": () => ({
        json: { name: "main", protection: { required_status_checks: { contexts: [] } } },
      }),
    });

    // The run still goes, so GitHub has not said yet that the failed job may fail.
    home.host.report((await forge.checks(change)).items);
    await home.pass();
    expect(repairTrialOf(home.record())?.failed).toEqual([
      "Merge batch · Batch checks / Merge batch · Watch for a stop",
    ]);
    expect(home.host.merges).toEqual([]);

    run = { status: "completed", conclusion: "success" };
    home.host.report((await forge.checks(change)).items);
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: trial?.head })]);
  });

  it("merges the run's exact commit once the fix is approved at that version and the run passed, and the line waits for the gap", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const trial = repairTrialOf(home.record());
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();
    // Passed but not approved: it waits for the approval and merges nothing.
    expect(home.host.merges).toEqual([]);
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).not.toMatchObject({ kind: "failed" });

    await home.approve(FIX);
    await home.pass();

    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: trial?.head })]);
    // Approved, the merged pull request no longer names the fix as not approved yet.
    expect(home.host.pulls.get(31)?.body).toContain(FIX.title);
    expect(home.host.pulls.get(31)?.body).not.toContain(BATCH_DESCRIPTION_WORDS.trial(FIX.title));
    for (const change of [PARSER, EXPORT, FIX])
      expect(home.place(change)).toMatchObject({ state: "merged" });
    expect(home.heard.settled.flat()).toEqual(
      expect.arrayContaining(["t-parser", "t-export", "t-fix"]),
    );
    expect(repairFixesOf(home.record())).toEqual([]);
    // The line did not join, and waits for the project's batch gap from when the held batch formed.
    expect(home.record().open).toBeUndefined();
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
    expect(home.batches.status(REPO, LEGEND.taskId, LEGEND.head)).toEqual({
      kind: "waiting",
      words: waitingUntilWords((held.since as number) + HOURS_3, "served"),
      startsAt: (held.since as number) + HOURS_3,
    });
    home.advance(HOURS_3);
    await home.pass();
    expect(home.members()).toEqual(["t-legend"]);
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next": an approval at the run's version and words while the run still runs
  // waits for that run, since combining again would check the same content from the start.
  it("waits for the run when the fix is approved while it still runs, and merges it as it is once it passes", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const trial = repairTrialOf(home.record());
    const pushes = home.heard.pushes.length;
    home.host.report([passed("build"), running("unit-tests")]);

    await home.approve(FIX);
    await home.pass();

    expect(repairTrialOf(home.record())).toEqual(trial);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.host.merges).toEqual([]);

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: trial?.head })]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next".
  it("stays held when the fix is approved while the run still runs and the run then fails", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), running("unit-tests")]);
    await home.approve(FIX);
    await home.pass();

    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.members()).toEqual(["t-parser", "t-export"]);
    expect(home.heard.trialFailed).toEqual([{ task: FIX.taskId, failed: ["unit-tests"] }]);
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next".
  it("combines the held changes with the fix alone when it is approved at another version than the run's", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();

    await home.approve(FIX_AGAIN);
    await home.pass();

    expect(home.host.merges).toEqual([]);
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
    expect(home.open().members.find((member) => member.taskId === "t-fix")?.head).toBe(
      FIX_AGAIN.head,
    );
    expect(repairTrialOf(home.record())).toBeUndefined();
  });

  // INF-17016: a change approved on the early run's version, rebuilt after the batch was combined
  // again, was read from the default branch, since the record no longer named that version.
  it("keeps naming the held version and the early run as versions a waiting change may sit on once the batch is combined again", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const run = home.heard.pushes.at(-1)?.head;
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();

    await home.approve(FIX_AGAIN);
    await home.pass();

    expect(home.open().head).not.toBe(run);
    const earlier = home.open().earlier ?? [];
    expect(earlier).toHaveLength(2);
    expect(earlier).toEqual(
      expect.arrayContaining([
        {
          head: held.head,
          members: [
            { taskId: PARSER.taskId, head: PARSER.head },
            { taskId: EXPORT.taskId, head: EXPORT.head },
          ],
        },
        {
          head: run,
          members: [
            { taskId: PARSER.taskId, head: PARSER.head },
            { taskId: EXPORT.taskId, head: EXPORT.head },
            { taskId: FIX.taskId, head: FIX.head },
          ],
        },
      ]),
    );
    // The change waiting in line may have sat on either; the fix may not read its own
    // difference from a version that carried it.
    expect(builtOnVersions(home.record(), LEGEND.taskId)).toEqual(
      expect.arrayContaining([held.head, run]),
    );
    expect(builtOnVersions(home.record(), FIX.taskId)).not.toContain(run);
  });

  // The independent review of INF-17016: the version a change was carried in was kept without
  // that change once it left the batch, and then named as the change's own base.
  it("keeps a version with every change it carried once one leaves the batch, and never names it as that change's own base", async () => {
    const home = setup();
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    // Each approval asks for a pass of its own: this one ends after the last of them.
    await home.pass();
    const first = home.open().head;
    const carried = {
      head: first,
      members: [
        { taskId: PARSER.taskId, head: PARSER.head },
        { taskId: EXPORT.taskId, head: EXPORT.head },
      ],
    };

    // The export's next version is built on the batch that carries its first one: its approval
    // takes the first out, and the batch stands on that version until it is combined again.
    const exportAgain = { ...EXPORT, head: "e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4" };
    home.builtOn.set(exportAgain.head, first);
    let left: BatchRecord | undefined;
    home.whileCombining(() => {
      left = home.record();
    });
    await home.approve(exportAgain);
    await home.pass();

    expect(left?.open).toMatchObject({ head: first, stale: true, earlier: [carried] });
    expect(left?.open?.members.map((member) => member.taskId)).toEqual(["t-parser"]);
    expect(home.open().head).not.toBe(first);
    expect(home.open().earlier).toEqual([carried]);
    for (const record of [left as BatchRecord, home.record()]) {
      expect(builtOnVersions(record, EXPORT.taskId)).not.toContain(first);
      expect(builtOnVersions(record, LEGEND.taskId)).toContain(first);
    }
  });

  it("keeps the hold when the run fails, tells the fix's crewmate once, and stays held when that version is approved anyway", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    await home.pass();

    expect(home.heard.trialFailed).toEqual([{ task: FIX.taskId, failed: ["unit-tests"] }]);
    expect(home.heard.notes).toContainEqual(
      BATCH_WORDS.trialFailed("meter", "#31", { checks: ["unit-tests"], notRun: [] }),
    );
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).toMatchObject({ kind: "failed" });

    await home.approve(FIX);
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.members()).toEqual(["t-parser", "t-export"]);
    expect(home.heard.trialFailed).toHaveLength(1);
  });

  // Intent: the approved plan's rule that each check that did not pass shows as failed or as
  // cancelled, and as failed when it did both. GitHub's reading can stop part way, and the next
  // pass reads the rest.
  it("corrects which checks failed once a reading that stopped part way is whole", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([failed("unit-tests"), { name: "journeys", state: "cancelled" }]);
    home.host.checksProblem = "GitHub could not provide all check runs: 502";
    await home.pass();
    const partial = repairTrialOf(home.record());
    expect(partial?.failed).toEqual(["unit-tests", "journeys"]);
    expect(partial).not.toHaveProperty("notRun");

    home.host.checksProblem = undefined;
    await home.pass();
    expect(repairTrialOf(home.record())).toMatchObject({
      failed: ["unit-tests", "journeys"],
      notRun: ["journeys"],
      firstFailed: "unit-tests",
    });
    // The fix's crewmate heard of the failed run once.
    expect(home.heard.trialFailed).toHaveLength(1);
  });

  it("starts a new run for a new version of the fix in place of the earlier one", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const first = repairTrialOf(home.record())?.head;
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();

    await confirm(home, FIX_AGAIN);

    const trial = repairTrialOf(home.record());
    expect(trial).toMatchObject({ version: FIX_AGAIN.head });
    expect(trial?.head).not.toBe(first);
    expect(trial?.failed).toBeUndefined();
    expect(home.heard.pushes.at(-1)).toEqual({
      branch: held.branch,
      head: trial?.head,
      expected: first,
    });
    expect(home.open().hold).toMatchObject({ head: held.head });
  });

  it("leaves the batch held, merging nothing, once the fix's task closed", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), running("unit-tests")]);
    await home.pass();
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    home.closedTasks.add(FIX.taskId);
    await home.pass();
    await home.pass();

    expect(home.host.merges).toEqual([]);
    // Its checks are still read (INF-9564 part 2: "a check still runs" holds only while one
    // does): the run's last check finished after the fix's task closed.
    expect(home.batches.checksReading(REPO)).toMatchObject({
      head: repairTrialOf(home.record())?.head,
      running: 0,
    });
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.members()).toEqual(["t-parser", "t-export"]);
  });

  it("drops the run and combines as before when a held member's approval ends", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");

    await home.batches.withdraw(REPO, EXPORT.taskId);
    await home.pass();

    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.host.merges).toEqual([]);
    expect(home.members()).not.toContain("t-export");
    expect(home.open().head).not.toBe(held.head);
  });

  it("starts no run for a fix built on an older held version, beside a rerun declared passed, or on a batch held for a rule", async () => {
    const older = await heldWithFix();
    older.home.builtOn.set(FIX.head, "e4d3c2b1a0f9e8d7c6b5a4938271605f4e3d2c1b");
    const olderPushes = older.home.heard.pushes.length;
    await confirm(older.home, FIX);
    expect(repairTrialOf(older.home.record())).toBeUndefined();
    expect(older.home.heard.pushes).toHaveLength(olderPushes);

    // A rerun declared passed for the failed check, while another check fails at that version.
    const rerun = await heldWithFix();
    expect(await rerun.home.batches.declarePassed(REPO, rerun.held.head)).toBeUndefined();
    rerun.home.host.report([failed("unit-tests"), failed("lint")]);
    await rerun.home.pass();
    expect(rerun.home.open().hold).toMatchObject({ reason: "checks", checks: ["lint"] });
    const rerunPushes = rerun.home.heard.pushes.length;
    await confirm(rerun.home, FIX);
    expect(repairTrialOf(rerun.home.record())).toBeUndefined();
    expect(rerun.home.heard.pushes).toHaveLength(rerunPushes);

    const home = setup();
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    home.host.report([passed("build")]);
    home.host.ready("blocked");
    await home.pass();
    expect(home.open().hold).toMatchObject({ reason: "rules" });
    home.builtOn.set(FIX.head, home.open().head);
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    const pushes = home.heard.pushes.length;
    await confirm(home, FIX);
    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.heard.pushes).toHaveLength(pushes);
  });

  it.each([
    ["body", { body: "- A report exports as CSV, quoted." }],
    ["title", { title: "Export reports as quoted CSV" }],
  ])(
    "drops the run when a held member's %s is reworded, and combines the batch again as before, without the fix",
    async (_part, words) => {
      const { home, held } = await heldWithFix();
      await confirm(home, FIX);
      const trial = repairTrialOf(home.record());

      await home.batches.revise(REPO, { ...EXPORT, ...words });
      await home.pass();

      expect(repairTrialOf(home.record())).toBeUndefined();
      expect(home.members()).toEqual(["t-parser", "t-export"]);
      expect(home.open().members.at(-1)).toMatchObject(words);
      expect([held.head, trial?.head]).not.toContain(home.open().head);
      expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
      expect(home.host.merges).toEqual([]);
    },
  );

  // Intent: the captain's approved plan for the outside request #1080 (INF-19800): a new title
  // alone writes no new commit, so the early run stands, and the newest titles are the ones its
  // pull request shows and its batch merges with.
  it("keeps the run through new titles of a held member and of the fix, and merges its commit under them", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const run = repairTrialOf(home.record())?.head;
    const pushes = home.heard.pushes.length;
    const exportNow = { title: "Export reports as CSV", squashSubject: EXPORT.title };
    const fixNow = { title: "Read exported dates correctly", squashSubject: FIX.title };

    const { at: _exported, ...exporting } = EXPORT;
    const { at: _fixed, ...fixing } = FIX;
    expect(await home.batches.revise(REPO, { ...exporting, ...exportNow })).toEqual({});
    expect(await home.batches.revise(REPO, { ...fixing, ...fixNow })).toEqual({});
    await home.pass();

    expect(repairTrialOf(home.record())?.head).toBe(run);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    const body = home.host.pulls.get(31)?.body;
    expect(body).toContain(`- ${PARSER.title}\n- ${exportNow.title}\n- ${fixNow.title}`);
    expect(body).toContain(BATCH_DESCRIPTION_WORDS.trial(fixNow.title));

    home.host.report([passed("build"), passed("unit-tests")]);
    await home.approve({ ...FIX, ...fixNow });
    await home.pass();

    expect(home.open().head).toBe(run);
    expect(home.open().members.map((member) => member.title)).toEqual([
      PARSER.title,
      exportNow.title,
      fixNow.title,
    ]);
    expect(home.heard.pushes).toHaveLength(pushes);
  });

  // Intent: a bug being fixed: a send-back beside the fix during its early run dropped the run
  // and pushed the held version back on the branch, so the batch ran checks it had already
  // failed. The fix's story stays confirmed, so the batch owes it a run without the change sent
  // back (docs/forge.md, "A held batch").
  it.each([
    ["once that run passed", true],
    ["before that run starts", false],
  ])(
    "never puts the held version back when a send-back beside the fix drops the run, and carries the rest with the fix approved %s",
    async (_when, runs) => {
      const { home, held } = await heldWithFix();
      await confirm(home, FIX);
      const trial = repairTrialOf(home.record()) as NonNullable<ReturnType<typeof repairTrialOf>>;
      home.host.report([passed("build"), running("unit-tests")]);
      const pushes = home.heard.pushes.length;

      const answered = home.batches.answer(
        REPO,
        {
          action: "send-back",
          head: held.head,
          changes: [
            { taskId: EXPORT.taskId, reason: "its export test fails on the batch's version" },
          ],
        },
        FIX.taskId,
      );
      if (!runs) home.approve(FIX);
      expect(await answered).toBeUndefined();
      await home.pass();
      await home.pass();

      const pushed = home.heard.pushes.slice(pushes);
      expect(pushed).toEqual([
        { branch: held.branch, head: expect.any(String), expected: trial.head },
      ]);
      expect(pushed[0]?.head).not.toBe(held.head);
      if (runs) {
        const next = repairTrialOf(home.record());
        expect(next?.head).toBe(pushed[0]?.head);
        expect(next?.members.map((member) => member.taskId)).toEqual(["t-parser", "t-fix"]);
        expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
        home.host.report([passed("build"), passed("unit-tests")]);
        home.host.ready("clean");
        await home.approve(FIX);
        await home.pass();
        expect(home.host.merges).toEqual([
          expect.objectContaining({ number: 31, head: pushed[0]?.head }),
        ]);
        return;
      }
      expect(repairTrialOf(home.record())).toBeUndefined();
      expect(home.members()).toEqual(["t-parser", "t-fix"]);
      expect(home.open().head).toBe(pushed[0]?.head);
    },
  );

  // Intent: a bug being fixed, read in a review: while an approved fix waited for its own run,
  // confirming a second task's fix started a run over it, and the next pass dropped that one and
  // combined the approved fix, so its checks started over (docs/forge.md, "A held batch").
  it("leaves the run an approved fix waits for in place when another task's fix is confirmed, and says why", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), running("unit-tests")]);
    await home.approve(FIX);
    await home.pass();
    const waited = repairTrialOf(home.record());
    const pushes = home.heard.pushes.length;
    home.builtOn.set(OTHER_FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, OTHER_FIX.taskId, OTHER_FIX.head)).toBeUndefined();

    const answer = await home.confirm(OTHER_FIX);
    await home.pass();
    await home.pass();

    expect(answer).toEqual({ noRun: BATCH_WORDS.trialBlocked["another-approved"] });
    expect(home.batches.earlyRun(REPO, OTHER_FIX.taskId)).toEqual({
      version: OTHER_FIX.head,
      noRun: BATCH_WORDS.trialBlocked["another-approved"],
    });
    expect(repairTrialOf(home.record())).toEqual(waited);
    expect(home.heard.pushes).toHaveLength(pushes);

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: waited?.head })]);
  });

  // Intent: a held batch that waits for one fix after a send-back combines nothing until that fix is
  // approved, then once with the remaining changes and the approved fixes (docs/forge.md, "A held
  // batch"). Another task's approved fix used to end the awaited fix's run and join before it.
  it("keeps the run of the fix a send-back waits for while another approved fix waits in line, then combines both", async () => {
    const { home, held } = await heldWithFix();
    home.builtOn.set(OTHER_FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, OTHER_FIX.taskId, OTHER_FIX.head)).toBeUndefined();
    await confirm(home, OTHER_FIX);
    home.host.report([passed("build"), running("unit-tests")]);
    await home.approve(OTHER_FIX);
    expect(
      await home.batches.answer(
        REPO,
        {
          action: "send-back",
          head: held.head,
          changes: [
            { taskId: EXPORT.taskId, reason: "its export test fails on the batch's version" },
          ],
        },
        FIX.taskId,
      ),
    ).toBeUndefined();

    expect(await home.confirm(FIX)).toEqual({});
    // The confirmation answers while the send-back's pass still reads, so before its run starts.
    await home.pass();
    const run = repairTrialOf(home.record());
    expect(run).toMatchObject({ task: FIX.taskId, version: FIX.head });
    const pushes = home.heard.pushes.length;
    await home.pass();
    await home.pass();

    expect(repairTrialOf(home.record())?.head).toBe(run?.head);
    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
    expect(home.record().line.map((change) => change.taskId)).toContain(OTHER_FIX.taskId);

    await home.approve(FIX);
    await home.pass();

    expect(repairTrialOf(home.record())).toBeUndefined();
    expect([...home.members()].sort()).toEqual(["t-parser", FIX.taskId, OTHER_FIX.taskId].sort());
    expect(home.heard.pushes).toHaveLength(pushes + 1);
  });

  // Intent: the same review finding's other side: a fix the batch refused joins no combine, so
  // it neither ends nor stops the run of the fix that answers for it (`otherFixWaits`).
  it("runs a fix while another approved one stands refused in line, with one push for one run", async () => {
    const { home, held } = await heldWithFix();
    home.conflicting.add(OTHER_FIX.taskId);
    home.builtOn.set(OTHER_FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, OTHER_FIX.taskId, OTHER_FIX.head)).toBeUndefined();
    await home.approve(OTHER_FIX);
    await home.pass();
    expect(home.heard.repairRefused).toContainEqual(
      expect.objectContaining({ kind: "fix", taskId: OTHER_FIX.taskId }),
    );
    const pushes = home.heard.pushes.length;

    await confirm(home, FIX);
    await home.pass();
    await home.pass();

    expect(repairTrialOf(home.record())).toMatchObject({ task: FIX.taskId, version: FIX.head });
    expect(home.heard.pushes).toHaveLength(pushes + 1);

    // Approved while its run still goes, the fix waits in line for it beside the refused one.
    home.host.report([passed("build"), running("unit-tests")]);
    await home.approve(FIX);
    await home.pass();
    expect(repairTrialOf(home.record())).toMatchObject({ task: FIX.taskId, version: FIX.head });
    expect(home.heard.pushes).toHaveLength(pushes + 1);
  });

  // Intent: the ask that a late declaration starts the run: a fix declared last takes the place
  // of another fix's run that nobody approved, as one confirmed last does.
  it("runs the fix declared last in place of another fix's run", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.builtOn.set(OTHER_FIX.head, held.head);
    await confirm(home, OTHER_FIX);
    expect(repairTrialOf(home.record())).toMatchObject({ task: FIX.taskId });

    expect(await home.batches.declareFix(REPO, OTHER_FIX.taskId, OTHER_FIX.head)).toBeUndefined();
    await home.pass();
    await home.pass();

    expect(repairTrialOf(home.record())).toMatchObject({
      task: OTHER_FIX.taskId,
      version: OTHER_FIX.head,
    });
  });

  // Intent: the ask's limit: the run answers for a fix of this hold. A held change's own task may
  // declare a repair while its confirmed story still names the version that failed, and a fix may
  // be committed again after its story was confirmed (docs/forge.md, "A held batch").
  it("starts no run by itself with the version that failed, nor with an earlier story than the commit declared, unless that story is built on the held version", async () => {
    const own = await heldWithFix();
    await own.home.confirm(EXPORT);
    const ownPushes = own.home.heard.pushes.length;
    const repaired = { ...EXPORT, head: "6d5c4b3a29180f7e6d5c4b3a29180f7e6d5c4b3a" };
    await own.home.batches.declareFix(REPO, EXPORT.taskId, repaired.head);
    await own.home.pass();
    expect(repairTrialOf(own.home.record())).toBeUndefined();
    expect(own.home.heard.pushes).toHaveLength(ownPushes);
    expect(own.home.batches.earlyRun(REPO, EXPORT.taskId)).toBeUndefined();

    for (const onHeld of [false, true]) {
      const { home, held } = await heldWithFix();
      home.builtOn.set(OTHER_FIX.head, onHeld ? held.head : id("an earlier version"));
      await home.confirm(OTHER_FIX);
      const later = id("committed after the story was confirmed");
      expect(await home.batches.declareFix(REPO, OTHER_FIX.taskId, later)).toBeUndefined();
      await home.pass();
      await home.pass();
      expect(repairTrialOf(home.record())?.version).toBe(onHeld ? OTHER_FIX.head : undefined);
      expect(home.heard.trialNotStarted).toEqual([]);
    }
  });

  it("merges the held version as it is when a rerun is declared passed during the run, with the fix left for the next batch", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.ready("clean");

    expect(await home.batches.declarePassed(REPO, held.head)).toBeUndefined();
    await home.pass();
    await home.pass();

    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: held.head })]);
    expect(home.place(EXPORT)).toMatchObject({ state: "merged" });
    expect(repairFixesOf(home.record())).toEqual([FIX.taskId]);
  });

  it("takes a generated commit the checks add on the run as the run's commit, and merges it at the fix's approval", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    const ran = repairTrialOf(home.record())?.head as string;
    const branch = home.open().branch;
    const pushedByChecks = id("generated by the checks");
    home.host.generated.set(pushedByChecks, { parent: ran, title: "chore: regenerate files" });
    home.host.branches.set(branch, pushedByChecks);

    await home.pass();

    const trial = repairTrialOf(home.record());
    expect(trial?.generated).toBeDefined();
    expect(trial?.head).toBe(trial?.generated);
    // The project's batches regenerate from now on (docs/forge.md, "A clash only in generated files").
    expect(home.record().regenerated).toEqual(expect.any(Number));
    expect(home.host.branches.get(branch)).toBe(trial?.head);
    expect(home.open().hold).toMatchObject({ head: home.open().head });

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.approve(FIX);
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: trial?.head })]);
    expect(home.place(FIX)).toMatchObject({ state: "merged" });
  });

  // Intent: the captain's pick on INF-7598's card, "Only the held changes and its fix; waiting changes go next".
  it("combines the held changes with the fix alone when it is approved at a passed run the host reads behind", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("behind");

    await home.approve(FIX);
    await home.pass();

    expect(home.host.merges).toEqual([]);
    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
  });

  it("ends a failed run's failure once its checks pass when run again, and merges it at the fix's approval", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    const trial = repairTrialOf(home.record());
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).toMatchObject({ kind: "failed" });

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();
    expect(repairTrialOf(home.record())?.failed).toBeUndefined();
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).not.toMatchObject({ kind: "failed" });

    await home.approve(FIX);
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head: trial?.head })]);
  });

  it("takes a fix approved after its run failed when Try again comes before any pass reads it", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    // The captain's merge click on the failed version records only the approval, and Try
    // again comes before the next pass.
    home.approvals.set(FIX.taskId, FIX.head);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);

    expect(
      await home.batches.answer(REPO, { action: "try-again", head: held.head }),
    ).toBeUndefined();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
    expect(home.open().hold).toBeUndefined();
  });

  it("puts a fix approved after its run failed in line, so Try again combines it with the held changes", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    // The captain's merge click on the failed version: its merge reads failed and puts nothing
    // in line itself (`ChangeMerge.mergeInBatch`), so only the approval is recorded here.
    home.approvals.set(FIX.taskId, FIX.head);
    await home.pass();

    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend", "t-fix"]);
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).toMatchObject({ kind: "failed" });
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });

    expect(
      await home.batches.answer(REPO, { action: "try-again", head: held.head }),
    ).toBeUndefined();
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    expect(home.record().line.map((change) => change.taskId)).toEqual(["t-legend"]);
    expect(home.open().hold).toBeUndefined();
  });

  // Intent: INF-9435 approved plan part 2 (absorbs INF-5323): startTrial records the same
  // refusal instead of returning silently when the confirmed fix cannot be carried.
  it("records a refusal and wakes once instead of returning silently when startTrial cannot carry the fix", async () => {
    const { home, held } = await heldWithFix();
    home.conflicting.add(FIX.taskId);
    const pushesBefore = home.heard.pushes.length;

    await confirm(home, FIX);
    await confirm(home, FIX);

    expect(home.heard.pushes).toHaveLength(pushesBefore);
    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.open().hold?.head).toBe(held.head);
    expect(
      home.record().repairSet?.fixes.find((f) => f.taskId === FIX.taskId)?.refusal,
    ).toMatchObject({
      head: FIX.head,
      reason: expect.stringContaining("no longer combines"),
    });
    expect(home.batches.status(REPO, FIX.taskId, FIX.head)).toMatchObject({
      kind: "failed",
      words: expect.stringContaining("Could not be carried in the held batch"),
    });
    expect(home.heard.repairRefused).toHaveLength(1);
    expect(home.heard.repairRefused[0]).toMatchObject({
      kind: "fix",
      taskId: FIX.taskId,
      head: FIX.head,
      trial: true,
    });
  });

  // Intent: outside request #978, a bug being fixed: a held change whose branch moved was left out,
  // the fix that edits its file clashed without it, and only the fix was refused and told to
  // rebuild. The held change is named, and the fix keeps no refusal.
  it("names the held change it could not carry, and leaves the fix that clashed without it unrefused", async () => {
    const { home, held } = await heldWithFix();
    home.conflicting.add(EXPORT.taskId);
    home.conflicting.add(FIX.taskId);
    const pushesBefore = home.heard.pushes.length;

    await confirm(home, FIX);

    expect(home.heard.pushes).toHaveLength(pushesBefore);
    expect(home.open().hold?.head).toBe(held.head);
    expect(home.heard.repairRefused.map(({ kind, taskId }) => ({ kind, taskId }))).toEqual([
      { kind: "member", taskId: "t-export" },
    ]);
    const { members, fixes } = home.record().repairSet ?? {};
    expect(members?.filter((m) => m.refusal).map((m) => m.taskId)).toEqual(["t-export"]);
    expect(fixes?.filter((f) => f.refusal)).toEqual([]);
  });

  // When a held member's approval ends while an early run is running, a passing
  // run with the fix approved must not promote and silently drop that member.
  it("keeps the batch held without promoting when a held member's approval ended during an early run", async () => {
    const { home, held } = await heldWithFix();
    await confirm(home, FIX);
    const pushesAfterTrial = home.heard.pushes.length;

    // Member's approval ends while the early run is running; then the run passes and FIX is approved.
    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    expect(
      home.record().repairSet?.members.find((m) => m.taskId === EXPORT.taskId)?.refusal?.cause,
    ).toBe("approval");

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.approve(FIX);
    await home.pass();

    expect(home.host.merges).toEqual([]);
    expect(home.heard.pushes).toHaveLength(pushesAfterTrial);
    expect(home.open().hold?.head).toBe(held.head);
    expect(home.open().members.map((m) => m.taskId)).toEqual(["t-parser", "t-export"]);

    // Re-approving the held member clears the approval refusal and lets the passing run promote and merge.
    await home.approve(EXPORT);
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.record().receipts.map((r) => r.taskId)).toEqual(["t-parser", "t-export", "t-fix"]);
  });

  // When a joined fix holds an active combine refusal (batch held after a moved
  // default branch), confirming a new fix version must not start an early run (which would
  // combine the old and new fix versions together and move the refusal, causing a second wake).
  it("skips an early run and keeps the hold when a new fix version is confirmed while a joined fix refusal stands", async () => {
    const { home, held } = await heldWithFix();
    // Approve FIX so it joins and releases the hold, then main moves and FIX conflicts.
    await home.approve(FIX);
    await home.pass();
    expect(home.open().hold).toBeUndefined();
    const headWithFix = home.open().head;

    home.conflicting.add(FIX.taskId);
    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("behind");
    await home.pass();
    expect(home.open().hold?.head).toBe(headWithFix);
    expect(home.heard.repairRefused).toHaveLength(1);
    const pushesAfterStop = home.heard.pushes.length;

    // Confirm a rebuilt version of FIX on the original held base: startTrial must do nothing.
    const rebuilt: BatchChange = {
      ...FIX,
      head: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
    };
    home.builtOn.set(rebuilt.head, held.head);
    await confirm(home, rebuilt);
    await home.pass();

    expect(home.heard.pushes).toHaveLength(pushesAfterStop);
    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.open().hold?.head).toBe(headWithFix);
    expect(home.record().repairSet?.fixes.find((f) => f.taskId === FIX.taskId)?.refusal?.head).toBe(
      FIX.head,
    );
    expect(home.heard.repairRefused).toHaveLength(1);
  });

  // Intent: INF-9435 approved plan part 3 (absorbs INF-8069): a confirm that would replace a
  // passed early run with the same files says so, while identical words, changed files, or an
  // unpassed run do not.
  it("reports replacedPassedTrial when confirming new words with the same files after an early run passed", async () => {
    const { home } = await heldWithFix();
    await confirm(home, FIX);
    const firstHead = repairTrialOf(home.record())?.head as string;

    // While checks are still running (not passed), rewording does not report a passed-run replacement.
    const whileRunning = await home.batches.revise(REPO, {
      taskId: FIX.taskId,
      branch: FIX.branch,
      head: FIX.head,
      title: FIX.title,
      body: "- Updated while running.",
    });
    expect(whileRunning.replacedPassedTrial).toBeUndefined();
    await home.pass();
    const secondHead = repairTrialOf(home.record())?.head as string;
    expect(secondHead).not.toBe(firstHead);

    // Once the early run passes, trial.passed is recorded.
    home.host.report([passed("build"), passed("unit-tests")]);
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBe(true);

    // Identical title and body do not restart or warn.
    const sameWords = await home.batches.revise(REPO, {
      taskId: FIX.taskId,
      branch: FIX.branch,
      head: FIX.head,
      title: FIX.title,
      body: "- Updated while running.",
    });
    expect(sameWords.replacedPassedTrial).toBeUndefined();

    // Changed files (different commit where sameFiles is false) do not emit the same-files warning.
    const changedFiles = await home.batches.revise(
      REPO,
      {
        taskId: FIX.taskId,
        branch: FIX.branch,
        head: FIX_AGAIN.head,
        title: FIX.title,
        body: "- Different files.",
      },
      () => false,
    );
    expect(changedFiles.replacedPassedTrial).toBeUndefined();
    await home.pass();

    // Pass the new run, then reword What changed at the same commit: replacedPassedTrial names it.
    const passedHead = repairTrialOf(home.record())?.head as string;
    home.host.report([passed("build"), passed("unit-tests")]);
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBe(true);

    const reworded = await home.batches.revise(REPO, {
      taskId: FIX.taskId,
      branch: FIX.branch,
      head: FIX_AGAIN.head,
      title: FIX.title,
      body: "- Reworded What changed with identical files.",
    });
    expect(reworded.replacedPassedTrial).toEqual({
      head: passedHead,
      cause: "words",
      version: FIX_AGAIN.head,
    });
    await home.pass();

    // Pass the run again, then confirm a new commit with identical files (sameFiles true):
    // replacedPassedTrial names the run with cause "version" and the earlier commit.
    const thirdPassedHead = repairTrialOf(home.record())?.head as string;
    home.host.report([passed("build"), passed("unit-tests")]);
    await home.pass();
    expect(repairTrialOf(home.record())?.passed).toBe(true);

    const newCommitSameFiles = await home.batches.revise(
      REPO,
      {
        taskId: FIX.taskId,
        branch: FIX.branch,
        head: FIX.head,
        title: FIX.title,
        body: "- Reworded What changed with identical files.",
      },
      () => true,
    );
    expect(newCommitSameFiles.replacedPassedTrial).toEqual({
      head: thirdPassedHead,
      cause: "version",
      version: FIX_AGAIN.head,
    });
  });
});

// Intent: INF-9970. A held batch whose members include a change built on a task that merged with
// an earlier batch starts its early run once the fix's story is confirmed, because the run reads
// what the batch's own combine reads; and a confirmed fix whose run cannot start hears why.
describe("a held batch's early run reading what the batch's own combine reads", () => {
  const EARLIER = "t-earlier";
  const EARLIER_APPROVED = "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00";
  /** The commit that landed the earlier task's work on the default branch. */
  const EARLIER_LANDED = "d00dfeedd00dfeedd00dfeedd00dfeedd00dfeed";
  /** Built on the earlier task's approved version, then brought up to date once it merged. */
  const PANEL: BatchChange = {
    taskId: "t-panel",
    branch: "fm/task-panel",
    head: "6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b",
    title: "feat(export): show the CSV export in the report panel",
    body: "- The report panel offers the CSV export.",
    at: 2_500,
    base: "fm/task-earlier",
    after: EARLIER,
  };

  /** A batch of the parser change and `member`, held on a failed check, with the fix declared. */
  async function held(home: ReturnType<typeof setup>, member: BatchChange) {
    home.approve(PARSER);
    home.approve(member);
    await home.pass();
    expect(home.members()).toEqual(["t-parser", member.taskId]);
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    const open = home.open();
    expect(open.hold).toMatchObject({ head: open.head });
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    await home.pass();
    return open;
  }

  it("carries a member built on a task that merged since, and runs the checks with the fix", async () => {
    const home = setup();
    home.closedTasks.add(EARLIER);
    home.mergedTasks.set(EARLIER, EARLIER_APPROVED);
    home.broughtUp.add(PANEL.head);
    home.mergedBases.set(PANEL.taskId, { versions: [EARLIER_APPROVED], landed: EARLIER_LANDED });
    const open = await held(home, PANEL);
    home.builtOn.set(FIX.head, open.head);
    const pushes = home.heard.pushes.length;

    await confirm(home, FIX);

    const trial = repairTrialOf(home.record());
    expect(trial?.members.map((member) => member.taskId)).toEqual(["t-parser", "t-panel", "t-fix"]);
    expect(trial?.members.at(-1)?.heldBase).toBe(open.head);
    expect(home.heard.pushes.slice(pushes)).toEqual([
      { branch: open.branch, head: trial?.head, expected: open.head },
    ]);
    // No held member is refused, so nothing stops the combine at the fix's approval.
    expect(home.heard.repairRefused).toEqual([]);
    expect(home.record().repairSet?.members.every((member) => !member.refusal)).toBe(true);
    expect(home.heard.trialNotStarted).toEqual([]);
    expect(home.heard.taskNotes).toContainEqual({
      taskId: FIX.taskId,
      text: BATCH_WORDS.trialTask("#31"),
    });
  });

  it("leaves an outside pull request out of the run once the project stops allowing merge commits, as the batch's own combine does", async () => {
    const home = setup();
    const outside: BatchChange = { ...EXPORT, number: 111, fork: "lin/meter" };
    const open = await held(home, outside);
    home.builtOn.set(FIX.head, open.head);
    home.host.ways = { squash: true, rebase: true, merge: false };
    await home.batches.readWays(REPO);
    const pushes = home.heard.pushes.length;

    await confirm(home, FIX);

    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.heard.repairRefused).toEqual([
      expect.objectContaining({
        kind: "member",
        taskId: outside.taskId,
        reason: LEFT_OUT_WORDS.outsideNoMergeCommit,
        trial: true,
      }),
    ]);
  });

  // Intent: outside request #978, never refusing a good fix over a moved branch: a joined fix's next
  // version moves its own branch, so a run beside the version that joined refused that one, and a
  // rerun that passed no longer ended the hold.
  it("refuses nothing when a fix that joined confirms its next version, and a rerun that passes still ends the hold", async () => {
    const { home } = await heldWithFix();
    await home.approve(FIX);
    await home.pass();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    const joined = home.open();
    expect(joined.hold?.head).toBe(joined.head);
    expect(home.members()).toEqual(["t-parser", "t-export", "t-fix"]);
    const pushes = home.heard.pushes.length;
    // The joined version can no longer be carried: its branch now holds the next one.
    home.conflicting.add(FIX.taskId);

    await confirm(home, FIX_AGAIN);
    await confirm(home, FIX_AGAIN);

    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.heard.repairRefused).toEqual([]);
    expect(home.record().repairSet?.fixes.filter((fix) => fix.refusal)).toEqual([]);
    expect(home.heard.trialNotStarted).toEqual([
      {
        taskId: FIX.taskId,
        head: FIX_AGAIN.head,
        reason: BATCH_WORDS.trialReplaces(joined.head, FIX.head),
      },
    ]);

    home.host.report([passed("build"), passed("unit-tests")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.merges).toEqual([expect.objectContaining({ head: joined.head })]);
  });

  // Intent: the same bug: what the crewmate hears then, that its approval puts the next version in.
  it("puts a joined fix's next version in the joined one's place once it is approved", async () => {
    const { home } = await heldWithFix();
    await home.approve(FIX);
    await home.pass();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    await confirm(home, FIX_AGAIN);

    await home.approve(FIX_AGAIN);
    await home.pass();

    expect(home.open().members.map(({ taskId, head }) => [taskId, head])).toEqual([
      ["t-parser", PARSER.head],
      ["t-export", EXPORT.head],
      ["t-fix", FIX_AGAIN.head],
    ]);
    expect(home.open().hold).toBeUndefined();
  });

  it("tells the fix's task once why a fix not built on the held version starts no run, and runs a version built on it", async () => {
    const home = setup();
    const open = await held(home, EXPORT);
    const pushes = home.heard.pushes.length;

    await confirm(home, FIX);
    await confirm(home, FIX);

    expect(repairTrialOf(home.record())).toBeUndefined();
    expect(home.heard.pushes).toHaveLength(pushes);
    const reason = BATCH_WORDS.trialOffHeld(open.head);
    expect(home.heard.taskNotes.filter((note) => note.taskId === FIX.taskId)).toEqual([
      { taskId: FIX.taskId, text: BATCH_WORDS.trialNotStartedTask("#31", reason) },
    ]);
    expect(home.heard.trialNotStarted).toEqual([{ taskId: FIX.taskId, head: FIX.head, reason }]);
    // Nothing refuses the fix: its approval still combines it with the held changes.
    expect(home.heard.repairRefused).toEqual([]);
    expect(
      home.record().repairSet?.fixes.find((fix) => fix.taskId === FIX.taskId)?.refusal,
    ).toBeUndefined();

    home.builtOn.set(FIX_AGAIN.head, open.head);
    await confirm(home, FIX_AGAIN);

    expect(repairTrialOf(home.record())).toMatchObject({ version: FIX_AGAIN.head });
    expect(home.heard.pushes).toHaveLength(pushes + 1);
    expect(home.heard.trialNotStarted).toHaveLength(1);
  });
});
