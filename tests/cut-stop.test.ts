import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  alphaCut,
  CUT_UNSTOPPED,
  cut,
  cutFailures,
  cutState,
  NOTHING_PUBLISHED,
  SECOND_TRIES,
  SECOND_TRY,
  STOP_CUT,
  UPLOAD,
  WATCH,
  watch,
} from "../scripts/batch-stop.mjs";
import { type RunJob, runJobs } from "./helpers/ciJobNames.ts";
import {
  githubScript,
  loadYamlFile,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// INF-6038's approved plan: an alpha cut, rehearsals included, stops at its
// first failed job (docs/alpha.md, "Failed alpha checks"). The readings are
// two cuts as GitHub listed their jobs. The cut from main run 19 failed at
// 12:13:08, when its Linux serial journey group 2/3 failed 36 minutes in,
// and ran on until 14:30:10, its signed installer check the last to end. The
// cut from main run 22 passed and published. The cut from main run 30 reused
// main's checks, and its Windows installer check failed at 00:20:10, after
// every other job had ended (INF-6177). The cut from main run 247, alpha.251,
// skipped its Linux, Windows, desktop and signed installer jobs behind the
// stable-only Play job, and with them the upload and the publication, and
// ended green at 02:22:05 with no release. The cuts from main runs 240 and 254
// failed at one and at two arm64 package checks, the one from main run 271 at
// its update check, and the second attempt of the one from main run 257 at its
// installed Windows app. The rule that waits for the first three's second try
// is the approved plan for one-off failures that hold alpha cuts.
type RecordedJob = {
  name: string;
  created_at: string;
  started_at: string;
  completed_at: string | null;
  conclusion: string | null;
};
const recorded = (file: string) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/batch-stop/${file}`, import.meta.url), "utf8"),
  ) as RecordedJob[];
const run19 = recorded("alpha-run-19.json");
const run22 = recorded("alpha-run-22.json");
const run30 = recorded("alpha-run-30.json");
const run247 = recorded("alpha-run-247.json");
const run240 = recorded("alpha-run-240.json");
const run254 = recorded("alpha-run-254.json");
const run271 = recorded("alpha-run-271.json");
const run257 = recorded("alpha-run-257-attempt-2.json");

const trigger = "Automatic alpha";
const watching = {
  name: `${trigger}${WATCH}`,
  status: "in_progress",
  conclusion: null,
  completed_at: null,
};

/**
 * A cut's jobs as GitHub lists them at `time`, the watch among them: created,
 * then queued, running or ended. A job skipped behind another lists as
 * completed before it started, so it reads as ended once created.
 */
const readingAt = (run: RecordedJob[], time: string) => [
  watching,
  ...run
    .filter((job) => job.created_at <= time)
    .map((job) => {
      const ended = job.completed_at !== null && job.completed_at <= time;
      return {
        name: job.name,
        status: ended ? "completed" : job.started_at <= time ? "in_progress" : "queued",
        conclusion: ended ? job.conclusion : null,
        completed_at: ended ? job.completed_at : null,
      };
    }),
];

/** Runs the watch with an alpha cut's rule, or `rule`, over a run's readings every half minute from `from`. */
async function watchCut(run: RecordedJob[], from: string, refused: string[] = [], rule = alphaCut) {
  const outputs: Record<string, string> = {};
  const notices: string[] = [];
  const warnings: string[] = [];
  let time = Date.parse(from);
  let last = "";
  const github = {
    rest: { actions: { listJobsForWorkflowRun: "jobs" } },
    paginate: async (_method: string, request: { run_id: number; filter: string }) => {
      expect(request).toMatchObject({ run_id: 44899938191, filter: "latest" });
      last = new Date(time).toISOString().replace(".000Z", "Z");
      time += 30_000;
      if (refused.includes(last)) throw new Error("Server Error");
      return readingAt(run, last);
    },
  };
  await watch({
    github,
    context: { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, runId: 44899938191 },
    core: {
      setOutput: (name: string, value: string) => {
        outputs[name] = value;
      },
      notice: (words: string) => notices.push(words),
      warning: (words: string) => warnings.push(words),
    },
    everySeconds: 0,
    rule,
  });
  return { outputs, notices, warnings, last };
}

describe("the cut's watch", () => {
  it("stops the cut from main run 19 at its failed journey group, with signing and the signed installer check still running", async () => {
    const failed = run19.find((job) => job.conclusion === "failure")!;
    expect(failed.completed_at).toBe("2026-11-21T12:13:08Z");
    // A reading refused just before the failure is read again.
    const { outputs, warnings, last } = await watchCut(run19, "2026-11-21T11:39:30Z", [
      "2026-11-21T12:12:30Z",
    ]);
    expect(warnings).toHaveLength(1);
    // The first reading after the failure stops it, with four jobs left for
    // the stops to cancel: the signing, the signed test copies waiting for
    // it, and the Mac desktop and parallel journeys.
    expect(last).toBe("2026-11-21T12:13:30Z");
    expect(outputs).toEqual({
      stop: "failed",
      failed: "App journeys (Linux; serial group 2/3)",
      running: "4",
    });
    // What the stop saves: the run went on until 14:30:10.
    const running = readingAt(run19, last)
      .filter((job) => job.status !== "completed" && !job.name.endsWith(WATCH))
      .map((job) => job.name.split(" · ").at(-1));
    expect(running).toEqual(
      expect.arrayContaining([
        "Build, sign and notarize (Mac)",
        "Build signed test copies (Mac)",
        "Parallel journeys (Mac)",
      ]),
    );
  });

  it("stops the cut from main run 30 at its Windows check, its last running job, with no other job left to stop", async () => {
    const failed = run30.filter((job) => job.conclusion === "failure" && !job.name.endsWith(WATCH));
    expect(failed.map((job) => job.completed_at)).toEqual(["2026-11-23T00:20:10Z"]);
    const { outputs, notices, last } = await watchCut(run30, "2026-11-23T00:19:58Z");
    expect(last).toBe("2026-11-23T00:20:28Z");
    expect(outputs).toEqual({
      stop: "failed",
      failed: "Install and run the Windows app (fresh Windows 11)",
      running: "0",
    });
    expect(notices).toEqual([
      "Install and run the Windows app (fresh Windows 11) failed, and no other job was left running to stop.",
    ]);
  });

  it("lets the cut from main run 22 run to its upload, and ends once the upload is listed", async () => {
    const { outputs, notices, last } = await watchCut(run22, "2026-11-22T00:15:38Z");
    expect(outputs).toEqual({ stop: "none" });
    expect(notices).toEqual([alphaCut.none]);
    const upload = run22.find((job) => UPLOAD.some((end) => job.name.endsWith(end)))!;
    expect(
      last >= upload.created_at && Date.parse(last) - Date.parse(upload.created_at) < 30_000,
    ).toBe(true);
  });

  it("never stops on the watch, its stops, a cancelled job or a failed upload", () => {
    const reading = readingAt(run22, "2026-11-22T01:20:00Z").map((job) =>
      job.name.endsWith(" · Upload every download")
        ? {
            ...job,
            status: "completed",
            conclusion: "failure",
            completed_at: "2026-11-22T01:20:00Z",
          }
        : job,
    );
    const others = [
      { name: `${trigger}${WATCH}`, status: "completed", conclusion: "failure", completed_at: "x" },
      {
        name: `${trigger}${STOP_CUT}sign)`,
        status: "completed",
        conclusion: "failure",
        completed_at: "x",
      },
      {
        name: `${trigger} · Build, sign and notarize (Mac)`,
        status: "completed",
        conclusion: "cancelled",
        completed_at: "x",
      },
    ];
    expect(cutFailures([...reading, ...others], true)).toEqual([]);
    // A job that timed out is a failure.
    expect(cutFailures([{ ...others[2]!, conclusion: "timed_out" }], true)).toEqual([
      "Build, sign and notarize (Mac)",
    ]);
  });

  it("ends the watch on a cut that skipped its publication once its published job is listed, never stopping for it", async () => {
    // Run 247 ran before release.yml's published job, which fails such a run, so
    // that job joins it as release.yml names it, created with the skipped
    // publication and failing seconds later, as its one step does.
    const publication = run247.find((job) => job.name.includes(" · Check every copy"))!;
    const last = {
      name: workflowString(release.published!.name!, {
        needs: { resolve: { outputs: { trigger } } },
      }),
      created_at: publication.created_at,
      started_at: "2026-12-23T02:21:24Z",
      completed_at: "2026-12-23T02:21:31Z",
      conclusion: "failure",
    };
    expect(last.name).toBe(`${trigger}${NOTHING_PUBLISHED}`);
    const {
      outputs,
      notices,
      last: read,
    } = await watchCut([...run247, last], "2026-12-23T02:20:50Z");
    expect(outputs).toEqual({ stop: "none" });
    expect(notices).toEqual([alphaCut.none]);
    expect(read).toBe(publication.created_at);
    expect(cutFailures(readingAt([...run247, last], "2026-12-23T02:21:50Z"), true)).toEqual([]);
  });

  it("ends a watch on a cut with no upload only once two readings find nothing else running", async () => {
    // Run 19 as it ended, with the skipped upload under its unevaluated name.
    expect(cutState(readingAt(run19, "2026-11-21T14:30:10Z"))).toBe("quiet");
    expect(cutState(readingAt(run19, "2026-11-21T14:00:00Z"))).toBe("running");
    const passing = run19.map((job) => ({
      ...job,
      conclusion: job.conclusion === "failure" ? "success" : job.conclusion,
    }));
    const { outputs, last } = await watchCut(passing, "2026-11-21T14:29:30Z");
    expect(outputs).toEqual({ stop: "none" });
    // Its last job ended at 14:30:09; the readings at 14:30:30 and 14:31:00 find nothing running.
    expect(last).toBe("2026-11-21T14:31:00Z");
  });

  // Each run's checks that failed, as GitHub listed them, and the first
  // half-minute reading after the first of them ended. What the real cut
  // stopped from there on shows as cancelled in its list, and what it created
  // from there on, its stops and the upload it then skipped, an alpha that
  // waits has not created yet.
  const waits: [string, RecordedJob[], string, string[]][] = [
    [
      "240",
      run240,
      "2026-12-21T03:33:00Z",
      ["Install and run package (ARM64; Arch; latest image)"],
    ],
    [
      "254",
      run254,
      "2026-12-24T13:44:30Z",
      [
        "Install and run package (ARM64; Ubuntu 26.04 container)",
        "Install and run package (ARM64; Ubuntu 24.04 container)",
      ],
    ],
    ["271", run271, "2026-12-26T11:37:30Z", ["Apply published-alpha update (Mac; Apple silicon)"]],
  ];
  /** The second tries of `failed` as their workflow names them, which start ten minutes after `from` and end two later. */
  const secondTries = (
    run: RecordedJob[],
    failed: string[],
    from: string,
    conclusion: string,
  ): RecordedJob[] => {
    const minutesOn = (minutes: number) =>
      new Date(Date.parse(from) + minutes * 60_000).toISOString().replace(".000Z", "Z");
    return failed.map((name) => ({
      name: run
        .find((job) => job.name.endsWith(` · ${name}`))!
        .name.replace(name, `${SECOND_TRY}${name}`),
      created_at: from,
      started_at: minutesOn(10),
      completed_at: minutesOn(12),
      conclusion,
    }));
  };

  it.each(waits)(
    "waits for the second try of the checks the cut from main run %s failed on, and stops only when one fails",
    async (_number, recordedRun, from, failed) => {
      const run = recordedRun.filter((job) => job.created_at <= from);
      const reading = readingAt(run, from);
      expect(cutFailures(reading)).toEqual(failed);
      expect(cutFailures(reading, true)).toEqual([]);

      const passed = await watchCut([...run, ...secondTries(run, failed, from, "success")], from);
      expect(passed.outputs).toEqual({ stop: "none" });

      const again = secondTries(run, failed, from, "failure");
      const stopped = await watchCut([...run, ...again], from);
      expect(stopped.outputs).toMatchObject({
        stop: "failed",
        failed: again.map((job) => job.name.split(" · ").at(-1)).join(", "),
      });
      expect(stopped.last).toBe(again[0]!.completed_at);

      // A stable has no second try, so its rule stops at the first.
      const stable = await watchCut(run, from, [], cut);
      expect(stable.outputs).toMatchObject({ stop: "failed", failed: failed.join(", ") });
      expect(stable.last).toBe(from);
    },
  );

  it("stops the second attempt of the cut from main run 257 at its installed Windows app at once", async () => {
    const { outputs, last } = await watchCut(run257, "2026-12-25T00:21:00Z");
    expect(outputs).toMatchObject({
      stop: "failed",
      failed: "Install and run the Windows app (fresh Windows 11)",
    });
    // The app's check ended at 00:21:34.
    expect(last).toBe("2026-12-25T00:22:00Z");
  });
});

type Job = {
  if?: string;
  name?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  concurrency?: { group: string; "cancel-in-progress"?: boolean };
  strategy?: { matrix: { job: string[] } };
  steps?: {
    id?: string;
    if?: string;
    uses?: string;
    run?: string;
    "continue-on-error"?: boolean;
    with?: Record<string, string>;
    env?: Record<string, string>;
  }[];
};
const release = (loadYamlFile(".github/workflows/release.yml") as { jobs: Record<string, Job> })
  .jobs;
// A run from main, as every cut is: the signed installer's build runs only
// for the release workflow on main.
const github_ = {
  event_name: "workflow_dispatch",
  repository: "infinitary-labs/infinitary-apps",
  ref: "refs/heads/main",
  sha: "a".repeat(40),
  workflow_ref: "infinitary-labs/infinitary-apps/.github/workflows/release.yml@refs/heads/main",
  run_id: "44899938191",
  run_attempt: "2",
};
const lead = `batch-stop-${github_.run_id}-${github_.run_attempt}-`;

/** A job's own name, without its callers' or the trigger it leads with. */
const own = (name: string) => name.split(" / ").at(-1)!.replace(`${trigger} · `, "");

/**
 * Whether the watch counts a cut's job among those its stops cancel, were it
 * still running: every job but the ones the script names as never needing a
 * stop (`CUT_UNSTOPPED`), the watch, its stops and the upload.
 */
const stoppedInCut = (each: RunJob) =>
  alphaCut.stops("failed", { name: each.name, status: "in_progress", conclusion: null });

describe("release.yml stops the cut at its first failed job", () => {
  // An automatic alpha that runs every part a cut can: every lane of the
  // full check (as one without reusable proof does), the Windows installer
  // and the signed installer check. A cut that reuses main's proof runs a
  // subset of the same jobs.
  const pass = { result: "success" };
  // On the project's own Macs, and with MAC_QUEUES's native kind on GitHub's,
  // where verify.yml's parallel journeys are four jobs (INF-6330's plan).
  const cut = (vars: Record<string, string>, dryRun = false) =>
    runJobs("release.yml", {
      vars,
      github: github_,
      inputs: {
        channel: "alpha",
        main_run: "44899900000",
        main_run_number: "19",
        dry_run: dryRun,
      },
      needs: {
        resolve: {
          ...pass,
          outputs: {
            trigger,
            skip: "false",
            channel: "alpha",
            dry_run: String(dryRun),
            verify_required: "true",
            main_journeys: "false",
            main_run: "",
            installer_source: "a".repeat(40),
          },
        },
        ...Object.fromEntries(
          [
            "notes",
            "phone",
            "verify",
            "linux",
            "windows",
            "release",
            "zip",
            "update",
            "signed-installer",
            "share-page",
            "upload",
          ].map((id) => [id, pass]),
        ),
        // Only a stable reads Play's production track, so an alpha skips the Play job.
        play: { result: "skipped" },
        // A cut with no main run to reuse runs every lane itself, and so not
        // the live pi.dev catalog job.
        "live-catalog": { result: "skipped" },
        // Every check that has a second try failed its first.
        ...Object.fromEntries(["build-arm64", "check", "check-arm64"].map((id) => [id, pass])),
        "read-first-tries": {
          ...pass,
          outputs: Object.fromEntries(
            Object.entries(SECOND_TRIES).map(([call, tries]) => [call, JSON.stringify(tries)]),
          ),
        },
        build: {
          ...pass,
          outputs: {
            rounds: "[1]",
            round_count: "1",
            checks: '["card-overlay-windows","installed-windows"]',
          },
        },
      },
    }).filter((each) => !own(each.name).startsWith("Stop the cut ("));
  const jobs = cut({ MAC_QUEUES: JSON.stringify({ split: "mini-mac-split" }) });
  const hostedJobs = cut({ MAC_QUEUES: JSON.stringify({ native: "macos-15" }) });
  const rehearsalJobs = cut({ MAC_QUEUES: JSON.stringify({ split: "mini-mac-split" }) }, true);

  it("gives every job a cut runs but the exempt ones its own stop, which the stop matrix names", () => {
    const stoppable = jobs.filter(stoppedInCut);
    // Each exempt job is one an alpha or a rehearsal runs, so the list never
    // outlives its job.
    const names = [...jobs, ...rehearsalJobs].map((each) => each.name);
    for (const end of [...CUT_UNSTOPPED, WATCH, ...UPLOAD, NOTHING_PUBLISHED])
      expect(
        names.some((name) => name.endsWith(end)),
        end,
      ).toBe(true);
    const hosted = hostedJobs.filter(stoppedInCut);
    const groups = [
      ...new Set(
        [...stoppable, ...hosted].map((each) => {
          const group = each.job.concurrency?.group;
          expect(group, each.name).toBeDefined();
          const value = workflowString(group!, { ...each.contexts, github: github_ });
          // Its own run attempt's, never another run's, and never cancelling
          // itself: only the stop enters it with cancel-in-progress.
          expect(value.startsWith(lead), each.name).toBe(true);
          expect(each.job.concurrency!["cancel-in-progress"], each.name).toBeUndefined();
          return value;
        }),
      ),
    ];
    for (const run of [stoppable, hosted]) {
      const named = run.map((each) =>
        workflowString(each.job.concurrency!.group!, { ...each.contexts, github: github_ }),
      );
      expect(new Set(named).size).toBe(named.length);
    }
    const stop = release.stop!;
    expect(stop.concurrency!["cancel-in-progress"]).toBe(true);
    const stopped = stop.strategy!.matrix.job.map((job) =>
      workflowString(stop.concurrency!.group, { github: github_, matrix: { job } }),
    );
    expect(stopped.sort()).toEqual(groups.sort());
  });

  // The watch's output `stop`: `failed` on a stop, `none` otherwise.
  const needsFor = (stop: string) => ({
    needs: {
      resolve: { result: "success", outputs: { trigger } },
      watch: {
        result: stop === "failed" ? "failure" : "success",
        outputs: { stop, failed: "App journeys (Linux; serial group 2/3)" },
      },
    },
  });

  it("stops only after a failed job, though the watch that found it failed", () => {
    const stop = release.stop!;
    expect(stop.needs).toEqual(["resolve", "watch"]);
    const runs = (watched: string) => workflowValue(stop.if!, needsFor(watched));
    expect(runs("failed")).toBe(true);
    expect(runs("none")).toBe(false);
    expect(runs("")).toBe(false);
    expect(workflowString(stop.name!, { ...needsFor("failed"), matrix: { job: "sign" } })).toBe(
      `${trigger}${STOP_CUT}sign)`,
    );
  });

  it("watches every run that builds, a rehearsal's too, with the workflow's own script", () => {
    const watcher = release.watch!;
    expect(watcher.needs).toBe("resolve");
    const watches = (skip: string) =>
      workflowValue(watcher.if!, { needs: { resolve: { outputs: { skip } } } });
    expect(watches("false")).toBe(true);
    expect(watches("true")).toBe(false);
    expect(workflowString(watcher.name!, needsFor("none"))).toBe(`${trigger}${WATCH}`);
    expect(watcher.permissions).toEqual({ contents: "read", actions: "read" });
    expect(watcher.outputs).toEqual({
      stop: "${{ steps.watch.outputs.stop }}",
      failed: "${{ steps.watch.outputs.failed }}",
    });
    // Only a stop fails it: a watch that broke passes.
    const [script, fail] = watcher.steps!;
    expect(script!.id).toBe("watch");
    expect(script!["continue-on-error"]).toBe(true);
    const failsOn = (stop: string) =>
      workflowValue(fail!.if!, { steps: { watch: { outputs: { stop } } } });
    expect(failsOn("failed")).toBe(true);
    expect(failsOn("none")).toBe(false);
    expect(failsOn("")).toBe(false);
  });

  /** Runs the watch step's own script over `run`'s readings from `from`, in a run of `channel`. */
  async function runWatch(run: RecordedJob[], from: string, channel: string) {
    const [script] = release.watch!.steps!;
    const outputs: Record<string, string> = {};
    const asked: unknown[] = [];
    let time = Date.parse(from);
    const github = {
      rest: {
        repos: {
          getContent: async (request: unknown) => {
            asked.push(request);
            return {
              data: readFileSync(new URL("../scripts/batch-stop.mjs", import.meta.url), "utf8"),
            };
          },
        },
        actions: { listJobsForWorkflowRun: "jobs" },
      },
      paginate: async () => {
        const at = new Date(time).toISOString().replace(".000Z", "Z");
        time += 30_000;
        return readingAt(run, at);
      },
    };
    const core = {
      setOutput: (name: string, value: string) => {
        outputs[name] = value;
      },
      notice: () => {},
      warning: () => {},
    };
    const temp = scratchDir("infinitary-cut-watch-");
    const context = {
      repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
      runId: 44899938191,
      sha: github_.sha,
    };
    await githubScript(script!.with!.script!, ["github", "context", "core", "process", "require"])(
      github,
      context,
      core,
      {
        ...process,
        env: {
          ...process.env,
          RUNNER_TEMP: temp,
          ...Object.fromEntries(
            Object.entries(script!.env ?? {}).map(([name, value]) => [
              name,
              workflowString(value, { needs: { resolve: { outputs: { channel } } } }),
            ]),
          ),
        },
      },
      createRequire(import.meta.url),
    );
    return { outputs, asked };
  }

  it("runs its script on run 19's readings: the workflow's own copy of the cut's rule, which names the failed job", async () => {
    // The first reading after the journey group failed, so the watch stops
    // at once rather than waiting its half minute between readings.
    const { outputs, asked } = await runWatch(run19, "2026-11-21T12:13:30Z", "alpha");
    expect(asked).toEqual([
      {
        owner: "infinitary-labs",
        repo: "infinitary-apps",
        path: "scripts/batch-stop.mjs",
        ref: github_.sha,
        mediaType: { format: "raw" },
      },
    ]);
    expect(outputs).toEqual({
      stop: "failed",
      failed: "App journeys (Linux; serial group 2/3)",
      running: "4",
    });
  });

  it("waits for a second try in an alpha only: a stable stops at the first failed package check", async () => {
    // Run 240's upload joins its list, so the alpha's watch ends in one reading.
    const upload = {
      ...run240[0]!,
      name: `${trigger}${UPLOAD[0]}`,
      conclusion: "skipped",
    };
    const at = "2026-12-21T03:33:00Z";
    const alpha = await runWatch([...run240, upload], at, "alpha");
    expect(alpha.outputs).toEqual({ stop: "none" });
    const stable = await runWatch([...run240, upload], at, "stable");
    expect(stable.outputs).toMatchObject({
      stop: "failed",
      failed: "Install and run package (ARM64; Arch; latest image)",
    });
  });

  // The captain's careful pick: the signing on the real Mac holds the signing
  // material, and its cleanup must still run when the stop cancels it.
  it("removes the signing keychain after a cancel, by the path the restore creates it at", () => {
    const steps = release.release!.steps!;
    const restore = steps.find((step) => step.id === "developer_id_cert")!;
    const remove = steps.find((step) => step.run?.includes("security delete-keychain"))!;
    expect(remove.if).toBe("always()");
    expect(remove.env!.KEYCHAIN_PATH).toBe(restore.env!.KEYCHAIN_PATH);
    expect(restore.run).toContain(
      'security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH"',
    );
    expect(restore.run).not.toMatch(/^\s*KEYCHAIN_PATH=/m);
    expect(steps.at(-1)).toBe(remove);
  });
});
