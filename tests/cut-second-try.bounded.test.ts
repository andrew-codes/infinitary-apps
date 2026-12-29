import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { cutFailures, SECOND_TRIES, SECOND_TRY } from "../scripts/batch-stop.mjs";
import {
  githubScript,
  hookedClient,
  jobStarts,
  loadYamlFile,
  root,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";

/**
 * The approved plan's rule for one-off failures that hold alpha cuts: a cut
 * publishes only when the last try of every check passed, and no check runs
 * more than twice in one attempt of a cut.
 *
 * A bounded check on the workflows' own conditions and the reader's own script:
 * every mix of how two x64 package checks, one arm64 package check, the signed
 * Mac test copies and the update check can end, for an alpha and a stable,
 * with the rest of the cut passed or failed. Only each job's ending is given;
 * GitHub's own rules for a job's result are worked out in `call` below.
 */
vi.setConfig({ testTimeout: 120_000 });

/** How a check's tries can end: `P` passed, `F` failed, `T` timed out, `C` cancelled. A second try's `C` is its own. */
const ENDS = ["P", "FP", "FF", "FC", "TP", "C"] as const;
type Ends = (typeof ENDS)[number];
const CONCLUSION = { P: "success", F: "failure", T: "timed_out", C: "cancelled" } as const;
const FAILED = ["failure", "timed_out"];

type Step = { id?: string; with?: Record<string, string> };
type Job = {
  if?: string;
  name: string;
  needs?: string | string[];
  strategy?: { matrix: { include: string | Record<string, string>[] } };
  outputs?: Record<string, string>;
  "continue-on-error"?: string;
  steps: Step[];
};
type Workflow = { jobs: Record<string, Job> };
const workflow = (file: string) => loadYamlFile(`.github/workflows/${file}`) as Workflow;
const release = workflow("release.yml").jobs as unknown as Record<
  string,
  { if: string; with?: Record<string, string> }
>;

const trigger = "Automatic alpha";
const github = {
  event_name: "workflow_dispatch",
  repository: "infinitary-labs/infinitary-apps",
  ref: "refs/heads/main",
  sha: "a".repeat(40),
  workflow_ref: "infinitary-labs/infinitary-apps/.github/workflows/release.yml@refs/heads/main",
  run_id: "7",
  run_attempt: "1",
};

type Listed = { name: string; status: string; conclusion: string; completed_at: string };
const CALLS = {
  linux: {
    file: "linux-packages.yml",
    checks: [
      SECOND_TRIES["linux-x64"][0]!.name,
      SECOND_TRIES["linux-x64"][7]!.name,
      SECOND_TRIES["linux-arm64"][5]!.name,
    ],
  },
  "signed-installer": {
    file: "mac-installer.yml",
    checks: [SECOND_TRIES["mac-installer"][0]!.name],
  },
  update: { file: "mac-update.yml", checks: [SECOND_TRIES["mac-update"][0]!.name] },
} as const;
type Call = keyof typeof CALLS;
type Channel = "alpha" | "stable";
type World = {
  channel: Channel;
  /** Another job of the cut failed before the reader read. */
  otherFailed?: boolean;
  /** GitHub refuses the reader's reading. */
  refused?: boolean;
  /** What a tolerated job that was cancelled gives the jobs behind it, which GitHub's documents leave open. */
  toleratedCancel?: "cancelled" | "success";
};

/** One call as GitHub runs it when its checks end as given: its result, and every job it listed. */
async function call(id: Call, ends: readonly Ends[], world: World) {
  const { file, checks } = CALLS[id];
  const { jobs } = workflow(file);
  const inputs = {
    trigger,
    ref: github.sha,
    reuse: "",
    second_try: workflowValue(release[id]!.with!.second_try!, {
      needs: { resolve: { outputs: { channel: world.channel } } },
    }),
  };
  const listed: Listed[] = [];
  const list = (name: string, conclusion: string) =>
    listed.push({ name, status: "completed", conclusion, completed_at: `${listed.length}` });
  const results: Record<string, { result: string; outputs: Record<string, string> }> = {};
  const standing: string[] = [];

  /** How a job named `name` ends: a check's as given, every other one's a pass. */
  const ending = (name: string) => {
    const again = name.startsWith(SECOND_TRY);
    const at = checks.indexOf(name.replace(SECOND_TRY, ""));
    if (at < 0) return "success";
    const end = ends[at]![again ? 1 : 0];
    if (!end) throw new Error(`${name} ran although its first try ended ${ends[at]}`);
    return CONCLUSION[end as keyof typeof CONCLUSION];
  };

  const left = new Set(Object.keys(jobs));
  while (left.size) {
    const next = [...left].find((job) =>
      [jobs[job]!.needs ?? []].flat().every((need) => !left.has(need)),
    )!;
    left.delete(next);
    const job = jobs[next]!;
    const needs = Object.fromEntries([job.needs ?? []].flat().map((need) => [need, results[need]]));
    const contexts = { github, inputs, needs, vars: {} };
    const passedSoFar = Object.values(needs).every((need) => need?.result === "success");
    const starts = jobStarts(job.if ?? "success()", contexts, {
      success: passedSoFar,
      failure: Object.values(needs).some((need) => need?.result === "failure"),
      always: true,
      cancelled: false,
    });
    if (!starts) {
      results[next] = { result: "skipped", outputs: {} };
      continue;
    }
    const include = job.strategy?.matrix.include ?? [{}];
    const rows = (
      typeof include === "string" ? workflowValue(include, contexts) : include
    ) as Record<string, string>[];
    const tolerated = workflowValue(job["continue-on-error"] ?? "false", contexts) === true;
    const outputs: Record<string, string> = {};
    const conclusions: string[] = [];
    for (const matrix of rows) {
      const full = workflowString(job.name, { ...contexts, matrix });
      const name = full.split(" · ").at(-1)!;
      let conclusion = ending(name);
      const script = job.steps.find((step) => step.id === "read")?.with?.script;
      if (script) {
        const others = world.otherFailed
          ? [
              {
                name: `${trigger} · Shared card page`,
                status: "completed",
                conclusion: "failure",
                completed_at: "0",
              },
            ]
          : [];
        try {
          await githubScript(script, ["github", "context", "core", "process", "require"])(
            hookedClient({
              rest: { actions: { listJobsForWorkflowRunAttempt: async () => [] } },
              paginate: async () => {
                if (world.refused) throw Object.assign(new Error("Forbidden"), { status: 403 });
                return [...listed, ...others];
              },
            }),
            { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, runId: 7 },
            {
              info: () => {},
              warning: () => {},
              setOutput: (key: string, value: string) => {
                outputs[key] = value;
              },
            },
            {
              ...process,
              env: { ...process.env, GITHUB_WORKSPACE: root, GITHUB_RUN_ATTEMPT: "1" },
            },
            createRequire(import.meta.url),
          );
        } catch {
          conclusion = "failure";
        }
      }
      list(full, conclusion);
      conclusions.push(
        !tolerated || conclusion === "success"
          ? conclusion
          : conclusion === "cancelled"
            ? (world.toleratedCancel ?? "cancelled")
            : "success",
      );
    }
    const result = conclusions.some((each) => FAILED.includes(each))
      ? "failure"
      : conclusions.includes("cancelled")
        ? "cancelled"
        : "success";
    standing.push(result);
    results[next] = {
      result,
      outputs: Object.fromEntries(
        Object.entries(job.outputs ?? {}).map(([key, value]) => [
          key,
          value.includes("steps.read.")
            ? workflowString(value, { steps: { read: { outputs } } })
            : "",
        ]),
      ),
    };
  }
  const result = standing.includes("failure")
    ? "failure"
    : standing.includes("cancelled")
      ? "cancelled"
      : "success";
  return { result, listed };
}

/** Every mix of `length` checks' endings. */
const mixes = (length: number): Ends[][] =>
  length === 0 ? [[]] : mixes(length - 1).flatMap((mix) => ENDS.map((end) => [...mix, end]));

/** Whether the last try of a check passed: an alpha's failed first try has a second, a stable's none. */
const lastPassed = (ends: Ends, channel: Channel) =>
  channel === "alpha" ? ends.at(-1) === "P" : ends === "P";

const worlds: World[] = [
  { channel: "stable" },
  ...[false, true].flatMap((otherFailed) =>
    (["cancelled", "success"] as const).map((toleratedCancel) => ({
      channel: "alpha" as const,
      otherFailed,
      toleratedCancel,
    })),
  ),
  { channel: "alpha", refused: true },
];

/** Whether release.yml uploads and publishes when its three calls ended with `results` and every other job passed. */
function publishes(results: Record<Call, string>, channel: Channel) {
  const needs: Record<string, object> = Object.fromEntries(
    ["notes", "verify", "windows", "phone", "release", "share-page"].map((id) => [
      id,
      { result: "success" },
    ]),
  );
  Object.assign(needs, {
    resolve: {
      result: "success",
      outputs: { channel, verify_required: "true", installer_source: github.sha },
    },
    ...Object.fromEntries(Object.entries(results).map(([id, result]) => [id, { result }])),
  });
  const status = { success: false, failure: true, always: true, cancelled: false };
  const uploads = jobStarts(release.upload!.if, { needs }, status);
  needs.upload = { result: uploads ? "success" : "skipped" };
  const published = jobStarts(release.publish!.if, { needs }, status);
  expect(published).toBe(uploads);
  return published;
}

it("publishes a cut only when the last try of every check passed, and runs no check more than twice", async () => {
  let mixed = 0;
  for (const world of worlds) {
    const ended = {} as Record<Call, { good: boolean; result: string }[]>;
    for (const id of Object.keys(CALLS) as Call[]) {
      ended[id] = [];
      for (const ends of mixes(CALLS[id].checks.length)) {
        const label = `${JSON.stringify(world)} ${id} ${ends.join(" ")}`;
        const { result, listed } = await call(id, ends, world);
        const good = ends.every((end) => lastPassed(end, world.channel));
        // A second try starts only for a check that failed, and only where the
        // reader could read a cut nothing else stopped and nothing cancelled.
        const tried = ends.map((_, at) => {
          const name = CALLS[id].checks[at]!;
          return listed.filter((job) => job.name.endsWith(` · ${name}`)).length === 1
            ? 1 + listed.filter((job) => job.name.endsWith(` · ${SECOND_TRY}${name}`)).length
            : 0;
        });
        const seconds =
          world.channel === "alpha" && !world.otherFailed && !world.refused && !ends.includes("C");
        expect(tried, label).toEqual(ends.map((end) => (seconds && end.length === 2 ? 2 : 1)));
        // Without a reading, or in a cut that stops, a first failure stands.
        const passes = world.refused
          ? false
          : world.otherFailed
            ? ends.every((end) => end === "P")
            : good;
        expect(result === "success", label).toBe(passes);
        // An alpha's cancelled first try fails the call, whatever GitHub calls that try's result.
        if (world.channel === "alpha" && ends.includes("C")) expect(result, label).toBe("failure");
        // The watch stops the cut exactly when a failure is left standing.
        expect(cutFailures(listed, world.channel === "alpha").length > 0, label).toBe(
          result === "failure",
        );
        ended[id].push({ good, result });
      }
    }
    // What the upload reads of the three calls is their results alone.
    const known = new Map<string, boolean>();
    for (const linux of ended.linux)
      for (const installer of ended["signed-installer"])
        for (const update of ended.update) {
          const results = {
            linux: linux.result,
            "signed-installer": installer.result,
            update: update.result,
          };
          const key = Object.values(results).join(" ");
          if (!known.has(key)) known.set(key, publishes(results, world.channel));
          const good = linux.good && installer.good && update.good;
          const label = `${JSON.stringify(world)} ${key}`;
          if (!good) expect(known.get(key), label).toBe(false);
          // Every try of a readable cut that nothing else stopped answers for itself.
          if (!world.otherFailed && !world.refused) expect(known.get(key), label).toBe(good);
          mixed += 1;
        }
  }
  expect(mixed).toBe(worlds.length * ENDS.length ** 5);
});
