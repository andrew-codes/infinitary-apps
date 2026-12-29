import { describe, expect, it } from "vitest";
import {
  batchesWaitingForWindows,
  batchNeedsWindowsPlaces,
} from "../scripts/windows-batch-priority.mjs";
import release from "./fixtures/unplaced-jobs/alpha-run-107.json";
import cancelledBatch from "./fixtures/unplaced-jobs/batch-pull-105.json";
import dead from "./fixtures/windows-batch-priority/batch-796-no-jobs.json";
import reading from "./fixtures/windows-batch-priority/batch-2894.json";
import { jobStarts, loadYamlFile } from "./helpers/releaseWorkflows.ts";

// The approved Windows places plan: a request gives both batch jobs a chance
// to take their runners. The four rows are GitHub's for batch #2894, attempt 1.
const [paths, build, overlay, installed] = reading.jobs;
if (!paths || !build || !overlay || !installed) throw new Error("Incomplete batch #2894 fixture");
type Job = Parameters<typeof batchNeedsWindowsPlaces>[1][number];
const running = {
  status: "in_progress",
  run_attempt: 1,
  run_started_at: "2026-12-26T07:22:57Z",
};
const LIVE = ["requested", "queued", "pending", "waiting", "in_progress"];
const minutesInto = (run: { run_started_at: string }, minutes: number) =>
  Date.parse(run.run_started_at) + minutes * 60_000;
const WEEK = 7 * 24 * 60;
const started = (job: Job): Job => ({ ...job, status: "in_progress", conclusion: null });
const queued = (job: Job): Job => ({ ...started(job), status: "queued", runner_id: null });
const stopped = (job: Job, conclusion: string): Job => ({ ...job, conclusion });

function placeStates(job: Job) {
  return [
    ["not listed", undefined, false],
    ["queued", queued(job), false],
    ["in progress without a runner", { ...started(job), runner_id: null }, false],
    ["running on its runner", started(job), true],
    ["finished", job, true],
    ["cancelled", stopped(job, "cancelled"), true],
  ] as const;
}

describe("a requested Windows 11 check gives both batch journeys their places", () => {
  it("holds until both journeys have started or ended in every pair of assignment states", () => {
    for (const [a, first, overlayDone] of placeStates(overlay)) {
      for (const [b, second, installedDone] of placeStates(installed)) {
        const jobs = [paths, build, first, second].filter((job) => job !== undefined);
        for (const order of [jobs, jobs.toReversed()]) {
          for (const minutes of [0, WEEK]) {
            expect(
              batchNeedsWindowsPlaces(running, order, minutesInto(running, minutes)),
              `${a}; ${b}; ${minutes} minutes in`,
            ).toBe(!overlayDone || !installedDone);
          }
        }
      }
    }
  });

  it("starts waiting before the installer build or either journey is listed", () => {
    for (const status of LIVE) {
      expect(batchNeedsWindowsPlaces({ ...running, status }, [], minutesInto(running, 0))).toBe(
        true,
      );
    }
    expect(batchNeedsWindowsPlaces(running, [paths, started(build)])).toBe(true);
    expect(batchNeedsWindowsPlaces(running, [paths, build, overlay, overlay])).toBe(true);
  });

  it("lets a request through when the batch ends, stops Windows, skips Windows, or cannot build", () => {
    const ignoredWindows = {
      ...stopped(build, "skipped"),
      name: build.name.split(" / ").slice(0, 2).join(" / "),
    };
    const stop = {
      ...queued(build),
      name: "Merge batch · Batch checks / Merge batch · Stop after a failed confirm (windows-build)",
    };
    expect(batchNeedsWindowsPlaces({ ...running, status: "completed" }, [queued(build)])).toBe(
      false,
    );
    expect(batchNeedsWindowsPlaces(running, [paths, started(build), stop])).toBe(false);
    expect(batchNeedsWindowsPlaces(running, [paths, ignoredWindows])).toBe(false);
    expect(batchNeedsWindowsPlaces(running, [stopped(paths, "failure")])).toBe(false);
    for (const conclusion of ["failure", "cancelled", "timed_out"]) {
      expect(batchNeedsWindowsPlaces(running, [paths, stopped(build, conclusion)])).toBe(false);
    }
  });

  it("finds the batch that still needs a place among historical run records", async () => {
    const repo = reading.run.repository.full_name;
    const batch = { ...reading.run, ...running };
    const releaseDuringBatch = { ...release.run, status: running.status };
    const runs = [cancelledBatch.run, releaseDuringBatch, batch, batch];
    const at = (jobs: Job[]) =>
      batchesWaitingForWindows(runs, repo, async (id) => {
        if (id !== batch.id) throw new Error(`Run ${id} must not be read`);
        return jobs;
      });
    expect(await at([paths, build, started(overlay), queued(installed)])).toEqual([
      "51915010804/1",
    ]);
    expect(await at([paths, build, overlay, started(installed)])).toEqual([]);
  });

  // INF-20212: GitHub left run 47899484611 queued with no jobs on Dec 7, 2026
  // and refused to cancel it, so it held every request until the wait limit.
  it("stops waiting for a run that lists no jobs ten minutes after its attempt started", () => {
    for (const status of LIVE) {
      const run = { ...dead.run, status };
      expect(batchNeedsWindowsPlaces(run, dead.jobs, minutesInto(run, 10) - 1), status).toBe(true);
      expect(batchNeedsWindowsPlaces(run, dead.jobs, minutesInto(run, 10)), status).toBe(false);
      expect(batchNeedsWindowsPlaces(run, [queued(paths)], minutesInto(run, WEEK)), status).toBe(
        true,
      );
    }
  });

  it("waits for the real batch alone beside the run GitHub left queued", async () => {
    const batch = { ...reading.run, ...running };
    const at = (jobs: Job[]) =>
      batchesWaitingForWindows([dead.run, batch], reading.run.repository.full_name, async (id) =>
        id === batch.id ? jobs : dead.jobs,
      );
    expect(await at([paths, started(build)])).toEqual(["51915010804/1"]);
    expect(await at([paths, build, started(overlay), started(installed)])).toEqual([]);
  });

  it("does not count the previous attempt's jobs against a rebuilt installer", () => {
    const rerun = { ...running, run_attempt: 2 };
    const rebuilt = { ...build, run_attempt: 2 };
    expect(batchNeedsWindowsPlaces(rerun, [paths, rebuilt, overlay, installed])).toBe(true);
    expect(
      batchNeedsWindowsPlaces(rerun, [
        paths,
        build,
        overlay,
        started({ ...installed, run_attempt: 2 }),
      ]),
    ).toBe(false);
  });
});

describe("the Windows request gate leaves existing checks runnable", () => {
  type JobConfig = {
    if: string;
    needs: string[] | string;
    "runs-on": string;
    "timeout-minutes": number;
  };
  const { jobs } = loadYamlFile(".github/workflows/windows.yml") as {
    jobs: Record<string, JobConfig>;
  };
  const status = { success: true, failure: false, cancelled: false, always: true };

  it("holds only direct requests on a hosted Ubuntu runner for at most 35 minutes of execution", () => {
    const gate = jobs["wait-for-batch"] as JobConfig;
    const dispatch = (workflow: string, event_name: string) =>
      jobStarts(gate.if, { github: { workflow, event_name } }, status);
    expect(dispatch("windows", "workflow_dispatch")).toBe(true);
    expect(dispatch("release", "workflow_dispatch")).toBe(false);
    expect(dispatch("batch", "pull_request")).toBe(false);
    expect(gate["runs-on"]).toBe("ubuntu-24.04");
    expect(gate["timeout-minutes"]).toBe(35);
  });

  it.each(["check", "update"])("waits before %s without suppressing an eligible check", (id) => {
    const job = jobs[id] as JobConfig;
    const runs = (gateResult: string, buildResult: string, cancelled = false, hosted = false) =>
      jobStarts(
        job.if,
        {
          inputs: { hosted, update_check: id === "update" },
          needs: { build: { result: buildResult }, "wait-for-batch": { result: gateResult } },
        },
        {
          ...status,
          success: gateResult === "success" && buildResult === "success" && !cancelled,
          cancelled,
        },
      );
    expect(job.needs).toContain("wait-for-batch");
    for (const gateResult of ["skipped", "failure", "cancelled", "success"]) {
      expect(runs(gateResult, "success")).toBe(true);
      expect(runs(gateResult, "failure")).toBe(false);
      expect(runs(gateResult, "success", true)).toBe(false);
      expect(runs(gateResult, "success", false, true)).toBe(false);
    }
  });
});
