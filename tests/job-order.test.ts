import { describe, expect, it } from "vitest";
import { jobOrderProblems } from "../scripts/check-job-order.ts";
import { calledStandIn, STAND_INS, standIn } from "../scripts/generate-job-order.ts";
import { JOB, jobOrderParts, proves, SCRIPTS } from "../scripts/job-order-status.ts";
import { jobStarts, read } from "./helpers/releaseWorkflows";

// INF-17868, part of the captain-approved plan of INF-17854 ("how can we
// prevent them moving forward"): a stand-in of each release and batch job
// order runs on GitHub, so its conditions must decide as the source's do.

type Job = { needs?: string | string[]; if?: string };
type Result = "success" | "failure" | "skipped";

const require = (await import("node:module")).createRequire(import.meta.url);
const yaml = require(
  require.resolve("js-yaml", { paths: [require.resolve("electron-builder/package.json")] }),
) as { load: (input: string) => { jobs: Record<string, Job> } };

const needsOf = (job: Job) => [job.needs ?? []].flat();

/** A seeded generator (mulberry32), so every run tries the same cases. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 17868;
const CASES = 1000;

describe.each(STAND_INS)("the stand-in of $source", ({ source }) => {
  const text = read(`.github/workflows/${source}`);
  const real = yaml.load(text).jobs;
  const stand = yaml.load(standIn(source, text)).jobs;
  const ids = Object.keys(real).filter((id) => id !== "stop");
  // Every value a condition compares an output or an input with.
  const values = [
    "",
    // The attempt a batch's stop jobs compare the watch's with.
    "1",
    ...new Set(
      ids.flatMap((id) => [...String(real[id]?.if ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1])),
    ),
  ];

  it("keeps every job but the stops, with its needs", () => {
    expect(Object.keys(stand).filter((id) => id !== "job-order-results")).toEqual(ids);
    for (const id of ids)
      expect(needsOf(stand[id] as Job), id).toEqual(
        needsOf(real[id] as Job).filter((need) => need !== "stop"),
      );
  });

  // With no job told to fail, a job starts exactly when the source's would.
  // With jobs told to fail, which skip, it decides as the source would had
  // they failed.
  it("starts each job exactly when the source's condition would", () => {
    const random = seeded(SEED);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
    for (const id of ids) {
      const needs = needsOf(real[id] as Job);
      // Mostly passing, so conditions that need every result can hold.
      const passRate = needs.length > 4 ? 0.95 : 0.6;
      for (let trial = 0; trial < CASES; trial++) {
        const told = trial % 2 === 0 ? [] : [...needs, id].filter(() => random() < 0.15);
        const ref = pick(["refs/heads/main", "refs/heads/inf/a-change"]);
        const results = needs.map((need): [string, Result] => [
          need,
          need === "stop"
            ? "skipped"
            : random() < passRate
              ? "success"
              : pick(["failure", "skipped"]),
        ]);
        const outputs = Object.fromEntries(
          needs.map((need) => [
            need,
            Object.fromEntries(
              [...String(real[id]?.if ?? "").matchAll(/needs\.([\w-]+)\.outputs\.([\w-]+)/g)]
                .filter((m) => m[1] === need)
                .map((m) => [m[2], pick(values)]),
            ),
          ]),
        );
        // What the source reads: a told job failed. What the stand-in reads:
        // it skipped. Neither passed, and neither wrote an output.
        const reading = (asTold: Result) => ({
          needs: Object.fromEntries(
            results.map(([need, result]) => [
              need,
              told.includes(need)
                ? { result: asTold, outputs: {} }
                : { result, outputs: outputs[need] },
            ]),
          ),
        });
        const starts = (condition: string | undefined, contexts: ReturnType<typeof reading>) => {
          const all = Object.values(contexts.needs).map((need) => need.result);
          return jobStarts(condition ?? "true", contexts, {
            success: all.every((result) => result === "success"),
            failure: all.includes("failure"),
            always: true,
            cancelled: false,
          });
        };
        const expected =
          !told.includes(id) &&
          starts(real[id]?.if, {
            ...reading("failure"),
            github: { ref, run_attempt: "1" },
          } as never);
        const got = starts(stand[id]?.if, {
          ...reading("skipped"),
          inputs: { stand_in_fail: JSON.stringify(told), stand_in_ref: ref },
          // The caller's own ref, which no rewritten condition reads.
          github: { ref: "refs/pull/1/merge", run_attempt: "1" },
        } as never);
        expect(got, `${id} with ${JSON.stringify({ results, outputs, told, ref })}`).toBe(expected);
      }
    }
  }, 120_000);
});

describe("the stand-ins' steps", () => {
  // They run on every change that edits a job order, outside contributors'
  // included, so they take no action or secret, and no job's steps hold a permission.
  it("hold no action, secret, environment or permission", () => {
    const files = [
      ...STAND_INS.map(({ source }) => standIn(source, read(`.github/workflows/${source}`))),
      calledStandIn(),
    ];
    for (const file of files) {
      for (const job of Object.values(yaml.load(file).jobs) as Record<string, unknown>[]) {
        expect(job.permissions).toEqual(job.uses ? { contents: "read" } : {});
        expect(job.environment).toBeUndefined();
        expect(job.secrets).toBeUndefined();
        for (const step of (job.steps ?? []) as Record<string, unknown>[])
          expect(step.uses).toBeUndefined();
      }
      expect(file).not.toMatch(/\bsecrets\./);
    }
  });
});

it("refuses a condition that reads failure(), which a skipped job cannot stand for", () => {
  const source = [
    "on: { workflow_call: {} }",
    "jobs:",
    "  a: {}",
    "  b:",
    "    needs: a",
    "    if: ${{ failure() }}",
    "",
  ].join("\n");
  expect(() => standIn("x.yml", source)).toThrow(/failure\(\)/);
});

// What GitHub reported for the stand-in of the commit whose alphas published
// nothing, and of the workflow as it is mended.
describe("the comparison, on GitHub's own readings", () => {
  const { green, red } = JSON.parse(read("tests/fixtures/job-order/rolling-alpha.json"));
  const problems = (reading: typeof green) =>
    jobOrderProblems(reading.results, reading.mustRun.split(" "));

  it("passes the mended workflow", () => {
    expect(problems(green)).toEqual([]);
  });

  it("names each job the empty alphas skipped", () => {
    expect(problems(red)).toEqual([
      "verify was skipped, and it must run",
      "linux was skipped, and it must run",
      "windows was skipped, and it must run",
      "zip was skipped, and it must run",
      "update was skipped, and it must run",
      "signed-installer was skipped, and it must run",
      "upload was skipped, and it must run",
      "publish was skipped, and it must run",
      "live-catalog is listed, and the workflow has no such job",
    ]);
  });

  it("names a job that ran though its kind skips it", () => {
    expect(jobOrderProblems(green.results, green.mustRun.split(" ").slice(1))).toEqual([
      "resolve ran, and it must be skipped",
    ]);
  });
});

/**
 * INF-20199's approved fix 1, "the check runs once for each new job order, and
 * later versions of that change reuse the pass": what its script reads. Its
 * runs against real git are in tests/job-order-status.test.ts.
 */
describe("what decides whether the stand-ins run (scripts/job-order-status.ts)", () => {
  const ci = read(".github/workflows/ci.yml");

  // Every way a run and its job order job can end, by what started it.
  it("takes a pass only from a passed run of the branch's own version whose job order passed", () => {
    const events = ["push", "workflow_dispatch", "pull_request"];
    const ends = ["success", "failure", "cancelled", "skipped", "timed_out", "neutral", null];
    const taken = events.flatMap((event) =>
      ends.flatMap((conclusion) =>
        ends
          .filter((order) =>
            proves({ event, conclusion }, [
              { name: "Branch push · Code checks (Linux)", conclusion: "success" },
              { name: "Branch push · Job order (Linux)", conclusion: order },
            ]),
          )
          .map((order) => [event, conclusion, order]),
      ),
    );
    expect(taken).toEqual([
      ["push", "success", "success"],
      ["workflow_dispatch", "success", "success"],
    ]);
    expect(proves({ event: "push", conclusion: "success" }, [])).toBe(false);
  });

  // The rule for every line: an edit js-yaml reads as a change of a job order
  // part is never missed, and one outside them starts nothing.
  it("reads ci.yml's job order parts as YAML does, whichever line is dropped or changed", () => {
    type Ci = {
      jobs: Record<string, { outputs?: Record<string, string>; steps?: { id?: string }[] }>;
    };
    const parsed = (text: string) => {
      let jobs: Ci["jobs"] | undefined;
      try {
        jobs = (yaml.load(text) as Ci).jobs;
      } catch {
        return undefined;
      }
      if (!jobs) return undefined;
      const checks = jobs["code-checks"];
      return JSON.stringify([
        checks?.outputs?.["job-order"],
        checks?.steps?.filter?.((step) => step?.id === "job-order"),
        Object.entries(jobs).filter(([id]) => id.startsWith("job-order")),
      ]);
    };
    const lines = ci.split("\n");
    const parts = jobOrderParts(ci);
    const real = parsed(ci);
    let changes = 0;
    const tryLine = (at: number, comment: string[]) => {
      const line = lines[at] ?? "";
      const before = jobOrderParts(lines.toSpliced(at, 0, ...comment).join("\n"));
      for (const edited of [[], [`${line}x`]]) {
        const text = lines.toSpliced(at, 1, ...comment, ...edited).join("\n");
        const now = parsed(text);
        // GitHub refuses a file YAML cannot read, or one with no jobs.
        if (now === undefined) continue;
        const label = `line ${at + 1}, ${edited.length ? "changed" : "dropped"}${comment.length ? " under a comment" : ""}: ${line}`;
        if (now !== real) {
          changes++;
          expect(jobOrderParts(text), label).not.toBe(before);
        } else if (!parts.includes(line)) expect(jobOrderParts(text), label).toBe(before);
      }
    };
    for (const at of lines.keys()) {
      tryLine(at, []);
      // A comment in the first column, which YAML allows inside any block, ends
      // no part: an edit of a part's line below it is seen as without one.
      if (jobOrderParts(lines.toSpliced(at, 1).join("\n")) !== parts) tryLine(at, ["# a note"]);
    }
    expect(changes).toBeGreaterThan(300);
  }, 20_000);

  it("reads the whole file when a job order part takes its text from elsewhere, or is not found", () => {
    for (const [find, replace] of [
      ["        id: job-order\n", "        id: order\n"],
      [
        "      - name: Rolling alpha\n",
        "      - *pull-request-checkout\n      - name: Rolling alpha\n",
      ],
    ] as const) {
      expect(ci).toContain(find);
      const edited = ci.replace(find, replace);
      expect(jobOrderParts(edited)).toBe(edited);
    }
  });

  it("names the job ci.yml ends the check with, and every file its scripts import", () => {
    const job = yaml.load(ci).jobs["job-order"] as Job & { name: string };
    expect(job.name).toContain(`{0}${JOB}`);
    const imported = SCRIPTS.flatMap((script) =>
      [...read(script).matchAll(/from "\.\/([\w-]+\.ts)"/g)].map((found) => `scripts/${found[1]}`),
    );
    expect(imported).toContain("scripts/github-errors.ts");
    expect(imported.filter((file) => !SCRIPTS.includes(file))).toEqual([]);
  });
});
