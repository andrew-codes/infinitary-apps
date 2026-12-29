import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RequestJob } from "../scripts/affected-phone";
import {
  coversRequest,
  type PhoneRequest,
  type PhoneRuns,
  replacedRequests,
  replaceOlderVersions,
} from "../scripts/phone-older-version";
import { checkJobFailures } from "../scripts/phone-request-jobs";
import type { PhoneJob } from "../scripts/phone-test-plan";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

/**
 * DOP-543's approved piece, "a newer phone request replaces older versions": the older request is canceled only when
 * the newer one still covers every part the older one would have run; when last_pass counts on the older run, or the
 * two name different parts or devices, the older stays (docs/testing.md, "What a task branch requests").
 */
type Recorded = {
  run: number;
  head: string;
  ref: string;
  inputs: Record<string, unknown>;
  lastPass: string;
  jobs: RequestJob[];
};
// Requests of Dec 26 and 27, 2026: each run's saved inputs, and the jobs its saved choice dealt.
const recorded = JSON.parse(
  readFileSync("tests/fixtures/phone-older-version/requests.json", "utf8"),
) as Recorded[];
const request = (run: number) => {
  const found = recorded.find((each) => each.run === run);
  if (!found) throw new Error(`no recorded request ${run}`);
  return found;
};

type Live = Recorded & { status?: string; attempt?: number; chosen?: boolean };
/** The step as run `own` runs it, against GitHub's answers for these runs; returns the runs it cancels, in order. */
const step = async (own: number, live: Live[]) => {
  const cancelled: number[] = [];
  const files = new Map<number, unknown>();
  const runs: PhoneRuns = {
    read: async <T>(path: string) => {
      if (path.startsWith("/actions/workflows/phone.yml/runs?"))
        return {
          workflow_runs: live.map((each) => ({
            id: each.run,
            head_sha: each.head,
            status: each.status ?? "queued",
            run_attempt: each.attempt ?? 1,
          })),
        } as T;
      const [, id, page] =
        /^\/actions\/runs\/(\d+)\/artifacts\?per_page=100&page=(\d+)$/.exec(path) ?? [];
      const each = live.find(({ run }) => run === Number(id));
      if (!each) throw new Error(`no recorded answer for ${path}`);
      files.set(each.run * 10, { ref: each.ref, inputs: each.inputs });
      files.set(each.run * 10 + 1, { since: each.lastPass || undefined, jobs: each.jobs });
      // A run whose jobs saved their logs lists its first two artifacts on a later page.
      const artifacts = [
        ...Array.from({ length: 100 }, (_, at) => ({ id: at, name: `phone-logs-job-${at}` })),
        ...(each.chosen === false ? [] : [{ id: each.run * 10 + 1, name: "phone-placement" }]),
        { id: each.run * 10, name: `phone-request-${"5".repeat(64)}` },
      ];
      return { artifacts: artifacts.slice((Number(page) - 1) * 100, Number(page) * 100) } as T;
    },
    artifact: async <T>(id: number) => files.get(id) as T,
    cancel: async (run) => void cancelled.push(run),
  };
  await replaceOlderVersions(
    { BRANCH: "a-branch", LEAVE_OUT: "task reason priority", GITHUB_RUN_ID: String(own) },
    runs,
  );
  return cancelled;
};

describe("a phone request for an older version of its branch", () => {
  // One branch rebuilt on three batch versions, each its request's base: all three chose the same 32 parts.
  const first = request(52040130809);
  const second = request(52059230146);
  const third = request(52078795268);

  it("is canceled once a newer one that differs only in its base covers it, whichever run looks last", async () => {
    expect(await step(third.run, [first, second, third])).toEqual([first.run, second.run]);
    expect(await step(first.run, [first, second, third])).toEqual([second.run, first.run]);
  });

  it("stays when the newer one runs fewer parts", async () => {
    // The newer one's edits since the same last pass reach one part of the older one's 27.
    const [wide, narrow] = [request(52019979209), request(52027421755)];
    expect(await step(narrow.run, [wide, narrow])).toEqual([]);
  });

  it("stays when a newer one counts on its pass", async () => {
    const counting = { ...third, lastPass: first.head };
    expect(await step(third.run, [first, counting])).toEqual([]);
    // The newest covers the older but another request that stays still counts on it.
    const oneDevice = {
      ...second,
      inputs: { ...second.inputs, device: "iphone", last_pass: first.head },
      lastPass: "",
      chosen: false,
    };
    expect(await step(third.run, [first, oneDevice, third])).toEqual([]);
  });

  it("stays beside a request of other inputs, one at its own version, a rerun and one not chosen yet", async () => {
    const kept: [string, Live, Live][] = [
      ["one device", first, { ...third, inputs: { ...third.inputs, device: "iphone" } }],
      ["named parts", first, { ...third, inputs: { ...third.inputs, parts: "rest" } }],
      ["another branch", first, { ...third, ref: "refs/heads/inf/another" }],
      ["its own version", first, { ...third, head: first.head }],
      ["an older rerun", { ...first, attempt: 2 }, third],
      ["a newer rerun", first, { ...third, attempt: 2 }],
      ["a newer one that ended", first, { ...third, status: "completed" }],
      ["a newer one not chosen yet", first, { ...third, chosen: false }],
      ["an older one that dealt no job", { ...first, jobs: [] }, third],
    ];
    for (const [why, older, newer] of kept)
      expect(await step(newer.run, [older, newer]), why).toEqual([]);
  });

  it("is covered by a priority, task or reason of its own", async () => {
    const inputs = { ...third.inputs, priority: "urgent", task: "INF-1", reason: "a rebuild" };
    expect(await step(third.run, [first, { ...third, inputs }])).toEqual([first.run]);
  });
});

describe("phone.yml's replace-older-version job", () => {
  type Job = {
    name: string;
    if: string;
    steps: { env?: Record<string, string>; with?: Record<string, string> }[];
  };
  const { jobs } = loadYamlFile(".github/workflows/phone.yml") as { jobs: Record<string, Job> };
  const named = (name: string) => {
    const found = jobs[name];
    if (!found) throw new Error(`phone.yml has no ${name} job`);
    return found;
  };
  const job = named("replace-older-version");

  it("runs for a first request on a branch that dealt a job, never on main, a rerun or a release's call", () => {
    const runs = (github: Record<string, string>, dealt = '[{"key":"job-1"}]') =>
      workflowValue(job.if, {
        github: { workflow: "phone", ref: "refs/heads/inf/a-change", run_attempt: "1", ...github },
        needs: { request: { outputs: { jobs: dealt } } },
      });
    expect(runs({})).toBe(true);
    expect(runs({}, "[]")).toBe(false);
    expect(runs({}, "")).toBe(false);
    expect(runs({ ref: "refs/heads/main" })).toBe(false);
    expect(runs({ run_attempt: "2" })).toBe(false);
    expect(runs({ workflow: "ios-release" })).toBe(false);
  });

  it("leaves out the inputs the same-selection job leaves out, and its failure is no failed part", () => {
    const leaveOut = named("replace-older-request").steps.map((step) => step.with?.["leave-out"]);
    expect(job.steps.map((step) => step.env?.LEAVE_OUT).filter(Boolean)).toEqual(
      leaveOut.filter(Boolean),
    );
    expect(checkJobFailures("phone", [{ name: job.name, conclusion: "failure" }])).toEqual([]);
  });
});

describe("one request's jobs covering another's", () => {
  const job = (passes: PhoneJob[], packageTests?: string[]): RequestJob => ({
    key: "job-1",
    label: "iPhone",
    passes,
    ...(packageTests ? { packageTests } : {}),
  });
  const rest: PhoneJob = { device: "iphone", part: "rest", round: 1 };
  const words = "InfinitaryKitTests/PhoneMessagesTests";
  const record = "InfinitaryKitTests/PhoneRecordRulesTests";

  it("reads package tests and edited tool tests, not only parts", () => {
    // Any request that runs a pass runs every package test in its first job (docs/testing.md).
    expect(coversRequest([job([rest])], [job([], [words])])).toBe(true);
    expect(coversRequest([job([], [words])], [job([], [words, record])])).toBe(false);
    expect(coversRequest([job([], [words, record])], [job([], [words])])).toBe(true);
    expect(coversRequest([job([], [words])], [job([rest])])).toBe(false);
    const tool = { ...rest, tools: ["InfinitaryUITests/PhoneWaitsTests"] };
    expect(coversRequest([job([rest])], [job([tool])])).toBe(false);
    expect(coversRequest([job([tool])], [job([rest])])).toBe(true);
  });
});

/**
 * Formal verification, a bounded check: every branch of three phone requests, over seven choices of passes, two
 * selections, every pattern of versions and every last pass, run on the real rule. `runs` says by hand what each choice
 * runs, so the expected answer never comes from the code under test.
 */
describe("every order of three requests", () => {
  const pass = (device: PhoneJob["device"], round = 1, tests?: string[]): PhoneJob => ({
    device,
    part: "cards-form",
    round,
    ...(tests ? { tests } : {}),
  });
  const choices: { passes: PhoneJob[]; runs: string[] }[] = [
    { passes: [], runs: [] },
    { passes: [pass("iphone")], runs: ["iphone 1"] },
    { passes: [pass("ipad")], runs: ["ipad 1"] },
    { passes: [pass("iphone"), pass("ipad")], runs: ["iphone 1", "ipad 1"] },
    { passes: [pass("iphone"), pass("iphone", 2, ["a"])], runs: ["iphone 1", "iphone 2 a"] },
    {
      passes: [pass("iphone"), pass("iphone", 2, ["a", "b"])],
      runs: ["iphone 1", "iphone 2 a", "iphone 2 b"],
    },
    {
      passes: [pass("iphone"), pass("iphone", 2)],
      runs: ["iphone 1", "iphone 2 a", "iphone 2 b", "iphone 2 the rest"],
    },
  ];
  const each = (run: number, heads: string[], lastPasses: string[]) =>
    heads.flatMap((head) =>
      ["every device", "iphone"].flatMap((mark) =>
        choices.flatMap((choice) =>
          lastPasses.map((lastPass) => ({
            runs: choice.runs,
            request: {
              run,
              head,
              mark,
              lastPass,
              jobs: choice.passes.length
                ? [{ key: "job-1", label: "", passes: choice.passes }]
                : [],
            } satisfies PhoneRequest,
          })),
        ),
      ),
    );

  it("cancels a request exactly when a newer one that stays covers it and none that stays counts on it", () => {
    let cases = 0;
    let canceled = 0;
    const wrong: unknown[] = [];
    for (const one of each(1, ["v1"], [""]))
      for (const two of each(2, ["v1", "v2"], ["", "v1"]))
        for (const three of each(3, ["v1", "v2", "v3"], ["", "v1", "v2"])) {
          const all = [one, two, three];
          const gone = replacedRequests(all.map((item) => item.request)).map((item) => item.run);
          const staying = all.filter((item) => !gone.includes(item.request.run));
          for (const older of all) {
            const newer = staying.filter((item) => item.request.run > older.request.run);
            const covered = newer.some(
              (item) =>
                item.request.head !== older.request.head &&
                item.request.mark === older.request.mark &&
                older.runs.every((name) => item.runs.includes(name)),
            );
            const counted = newer.some((item) => item.request.lastPass === older.request.head);
            const expected = older.runs.length > 0 && covered && !counted;
            if (gone.includes(older.request.run) !== expected) wrong.push({ all, gone });
            if (expected) canceled++;
          }
          cases++;
        }
    expect(wrong.slice(0, 1)).toEqual([]);
    expect(cases).toBe(14 * 56 * 126);
    expect(canceled).toBeGreaterThan(1000);
  });
});
