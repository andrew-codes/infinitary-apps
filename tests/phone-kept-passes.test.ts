import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  chooseRequest,
  failedRequestPasses,
  keptPasses,
  type PartReach,
  requestJobs,
  requestPasses,
} from "../scripts/affected-phone";
import { AFFECTED_REQUEST_TITLE, lastFailure, type PhoneRun } from "../scripts/phone-last-pass";
import {
  PHONE_PART_TIMES,
  PHONE_PARTS,
  type PhoneJob,
  phonePassName,
} from "../scripts/phone-test-plan";

// Fix 2 of the phone queue review, the captain's "a request after a failed one keeps the parts that passed, when
// edits since reach none of them" (docs/testing.md, "A retry after a failed phone request").

const TIMES = JSON.parse(readFileSync(PHONE_PART_TIMES, "utf8"));
const names = (passes: readonly PhoneJob[]) => passes.map(phonePassName).sort();

describe("a phone request finding the failed request before it", () => {
  // The App Store link branch's requests: 46974709317 passed at 9f74931a, 46991048859 failed at 30cb6fda and
  // 46991078644, the request after it at the same version, passed; 47020608648 is the request now running.
  const run = (
    id: number,
    sha: string,
    conclusion: string | null,
    title = AFFECTED_REQUEST_TITLE,
  ): PhoneRun => ({
    id,
    head_sha: sha,
    display_title: title,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
  });
  const failed = run(46991048859, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "failure");
  const runs = [
    run(47020608648, "c1e1f0f040dcbfc34d07019786d34b313f3ca604", null),
    run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success"),
    failed,
    run(46974709317, "9f74931a814210031e75483074bfb30113b22f1d", "success"),
  ];

  // A failed request's jobs as GitHub lists them: run 51214190918 failed in one iPhone job, and run 51427902621, a
  // repeat the guard refused (scripts/phone-repeat-request.ts), failed only in its request job.
  const partFailed = [
    {
      name: "Manual request · Replace an older request of the same phone check",
      conclusion: "success",
    },
    { name: "Manual request · Check phone check request", conclusion: "success" },
    { name: "Manual request · Phone checks (job 6 of 14: iPhone)", conclusion: "failure" },
  ];
  const refused = [
    {
      name: "Manual request · Replace an older request of the same phone check",
      conclusion: "success",
    },
    { name: "Manual request · Check phone check request", conclusion: "failure" },
  ];
  const jobsOf = (table: Record<number, typeof partFailed>) => async (id: number) =>
    table[id] ?? partFailed;

  it("takes the newest earlier request when it failed, and none when it passed", async () => {
    expect(await lastFailure(runs, 46991078644, jobsOf({}))).toEqual({
      commit: failed.head_sha,
      run: failed.id,
    });
    expect(await lastFailure(runs, 47020608648, jobsOf({}))).toBeUndefined();
    expect(await lastFailure(runs.slice(3), 47020608648, jobsOf({}))).toBeUndefined();
  });

  it("passes over a cancelled request and a run of named parts, and takes a whole request's failure", async () => {
    const newer = [
      run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "cancelled"),
      run(46991078000, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success", "phone"),
    ];
    expect(await lastFailure([...newer, failed], 47020608648, jobsOf({}))).toEqual({
      commit: failed.head_sha,
      run: failed.id,
    });
    const whole = { ...failed, display_title: "phone · whole request", conclusion: "timed_out" };
    expect(await lastFailure([whole], 47020608648, jobsOf({}))).toEqual({
      commit: failed.head_sha,
      run: failed.id,
    });
    expect(
      await lastFailure([{ ...failed, display_title: "phone" }], 47020608648, jobsOf({})),
    ).toBeUndefined();
  });

  it("passes over a repeat the guard refused, so the failure before it keeps its passes", async () => {
    // Fix 3 of the Dec 23 daily velocity review refuses a repeat at the same version on any branch; the refused run
    // ran no part, so the request after it keeps the passes of the failed request it repeated.
    const repeat = run(46991060000, failed.head_sha, "failure");
    expect(
      await lastFailure([repeat, failed], 47020608648, jobsOf({ [repeat.id]: refused })),
    ).toEqual({ commit: failed.head_sha, run: failed.id });
    expect(
      await lastFailure([repeat], 47020608648, jobsOf({ [repeat.id]: refused })),
    ).toBeUndefined();
  });
});

describe("the passes a failed request's records hold", () => {
  const folder = () => {
    const made = mkdtempSync(join(tmpdir(), "phone-kept-passes-"));
    onTestFinished(() => rmSync(made, { recursive: true, force: true }));
    return made;
  };
  const record = (root: string, artifact: string, passed: unknown) => {
    mkdirSync(join(root, artifact), { recursive: true });
    writeFileSync(join(root, artifact, "passes.json"), JSON.stringify({ passed }));
  };

  it("joins every job's record and the passes the request kept, each in its artifact's folder", () => {
    const root = folder();
    record(root, "phone-passes-job-1", ["ipad join-read", "ipad cards-files"]);
    record(root, "phone-passes-job-2", ["iphone rest", "iphone rest round 2"]);
    record(root, "phone-passes-kept", ["duo fold", "ipad join-read"]);
    expect(failedRequestPasses(root)).toEqual([
      "duo fold",
      "ipad cards-files",
      "ipad join-read",
      "iphone rest",
      "iphone rest round 2",
    ]);
  });

  it("holds no pass when nothing was downloaded, and refuses a record it cannot read", () => {
    expect(failedRequestPasses(join(folder(), "failed-passes"))).toEqual([]);
    const root = folder();
    record(root, "phone-passes-job-1", "iphone rest");
    expect(() => failedRequestPasses(root)).toThrow(/does not list the passes/);
  });
});

describe("a request after a failed one", () => {
  // The scenario run on this branch: the failed request's version edited CardSoundStrip.swift (task-files and
  // cards-media) and CharacterCalm.swift (rest), both app screens; the repair since edits CardSoundStrip.swift alone.
  const reach: PartReach[] = [
    { part: "task-files", distance: 1, why: "owns CardSoundStrip.swift" },
    { part: "cards-media", distance: 1, why: "owns CardSoundStrip.swift" },
    { part: "rest", distance: 1, why: "owns CharacterCalm.swift" },
  ];
  const selection = chooseRequest(["task-files", "cards-media", "rest"], reach, { screens: true });
  const plan = requestPasses(selection);
  const passed = names(plan).filter((name) => name !== "iphone cards-media");

  it("runs again only the failed pass and the passes of parts the edits since reach", () => {
    const kept = keptPasses(plan, passed, ["task-files", "cards-media"]);
    const jobs = requestJobs(selection, TIMES, kept);
    expect(names(jobs.flatMap((job) => job.passes))).toEqual([
      "ipad task-files",
      "iphone cards-media",
      "iphone task-files",
    ]);
    expect(jobs).toHaveLength(1);
    expect(names(kept)).toContain("iphone rest");
    expect(names(kept)).toContain("ipad rest");
  });

  it("runs every pass when the edits since reach every part, and none when they reach none and all passed", () => {
    expect(
      keptPasses(plan, passed, [
        "task-files",
        "cards-media",
        "rest",
        ...PHONE_PARTS.map((p) => p.name),
      ]),
    ).toEqual([]);
    expect(requestJobs(selection, TIMES, keptPasses(plan, names(plan), []))).toEqual([]);
  });

  // Formal verification, property: for any request a chooser selection deals, any passes the failed request passed and
  // any parts the edits since reach, the dealt jobs hold each pass of the plan exactly once unless that pass passed and
  // its part is not reached, and nothing else. Each case varies the kept parts and their distances, the app screen
  // rule, the passed names (some from outside the plan) and the reached parts. Seed 20261222, 300 cases.
  it("keeps exactly the passes that passed on parts the edits since do not reach", () => {
    let seed = 20261222;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const every = PHONE_PARTS.map((part) => part.name);
    for (let index = 0; index < 300; index++) {
      const parts = every.filter(() => random() < 0.3);
      if (!parts.length) continue;
      const caseReach = parts.map(
        (part): PartReach => ({ part, distance: random() < 0.2 ? 0 : 1, why: "case" }),
      );
      const caseSelection = chooseRequest(parts, caseReach, { screens: random() < 0.3 });
      const casePlan = requestPasses(caseSelection);
      const casePassed = [
        ...names(casePlan).filter(() => random() < 0.7),
        ...every.filter(() => random() < 0.05).map((part) => `iphone ${part} round 3`),
      ];
      const reached: string[] = every.filter(() => random() < 0.2);
      const dealt = names(
        requestJobs(caseSelection, TIMES, keptPasses(casePlan, casePassed, reached)).flatMap(
          (job) => job.passes,
        ),
      );
      const expected = casePlan
        .filter((pass) => reached.includes(pass.part) || !casePassed.includes(phonePassName(pass)))
        .map(phonePassName)
        .sort();
      expect(dealt, JSON.stringify({ index, parts, reached })).toEqual(expected);
    }
  });
});
