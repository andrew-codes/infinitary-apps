import { describe, expect, it } from "vitest";
import { jobStarts, loadYamlFile, workflowString } from "./helpers/releaseWorkflows";

// Alpha run 107 (release run 46892538067) published nothing because GitHub
// never placed one of its hosted Mac lanes, though every other job passed.
// The cut now asks for such a lane once more in the same attempt
// (docs/testing.md, "A job GitHub never placed"; docs/alpha.md, "Failed
// alpha checks"), and a passing retry stands for its desktop checks.

type Job = {
  needs?: string | string[];
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
};
const release = (loadYamlFile(".github/workflows/release.yml") as { jobs: Record<string, Job> })
  .jobs;
const job = (id: string) => {
  const found = release[id];
  if (!found?.if) throw new Error(`release.yml must have a ${id} job with a condition`);
  return found as Job & { if: string };
};
const needs = (id: string) => [job(id).needs ?? []].flat();

// What the jobs after a called workflow read once GitHub never placed one of
// its legs (docs/testing.md, "A probe of a job GitHub never placed").
const afterRefusal = { success: false, failure: false, always: true, cancelled: false };
const afterPass = { ...afterRefusal, success: true };
const cancelledRun = { ...afterRefusal, cancelled: true };

describe("an alpha cut's retry of a hosted Mac lane GitHub never placed", () => {
  it("reads the desktop checks once they end without passing, and only then", () => {
    const read = job("read-mac-retry");
    expect(needs("read-mac-retry")).toContain("verify");
    const reads = (result: string, status = afterRefusal) =>
      jobStarts(read.if, { needs: { verify: { result } } }, status);
    expect(reads("abandoned")).toBe(true);
    expect(reads("failure")).toBe(true);
    expect(reads("success", afterPass)).toBe(false);
    expect(reads("skipped", afterPass)).toBe(false);
    expect(reads("abandoned", cancelledRun)).toBe(false);
  });

  it("starts the retry after a refusal, though the desktop checks before its reading did not pass", () => {
    const retry = job("mac-retry");
    const read = (lanes: string) => ({ needs: { "read-mac-retry": { outputs: { lanes } } } });
    expect(jobStarts(retry.if, read('["parallel-2"]'), afterRefusal)).toBe(true);
    expect(jobStarts(retry.if, read("[]"), afterRefusal)).toBe(false);
    expect(jobStarts(retry.if, read(""), afterPass)).toBe(false);
    expect(jobStarts(retry.if, read('["parallel-2"]'), cancelledRun)).toBe(false);
  });

  it("asks for the lanes the reading planned as the desktop checks did, on the same queue", () => {
    // Each call names its own lanes: the retry the reading planned, the
    // desktop checks the journey lanes a partly covered main run left.
    const { lanes, ...given } = job("mac-retry").with ?? {};
    const { lanes: _journeyLanes, ...checks } = release.verify?.with ?? {};
    expect(job("mac-retry").uses).toBe(release.verify?.uses);
    expect(given).toEqual(checks);
    const planned = { needs: { "read-mac-retry": { outputs: { lanes: '["parallel-2"]' } } } };
    expect(workflowString(String(lanes), planned)).toBe('["parallel-2"]');
  });

  // Every pair of endings of the desktop checks and the retry, on a cut whose
  // other jobs passed, with and without main's journeys reused.
  // The update check starts once the zip job found the signed zip, and that
  // job holds its wait for the checks (tests/release-workflows-verification.test.ts).
  it("checks, updates and publishes only once the desktop checks or their retry passed", () => {
    const results = ["success", "failure", "abandoned", "cancelled", "skipped"];
    const pass = { result: "success" };
    for (const id of ["zip", "upload", "publish"]) {
      expect(needs(id), id).toContain("mac-retry");
      for (const verify of results)
        for (const retried of results)
          for (const reused of ["true", "false"]) {
            const contexts = {
              needs: {
                resolve: {
                  ...pass,
                  outputs: {
                    verify_required: "true",
                    main_journeys: reused,
                    // A cut that reuses main's journeys names the run it reuses.
                    main_run:
                      reused === "true"
                        ? "https://github.com/infinitary-labs/infinitary/actions/runs/41600000001"
                        : "",
                    installer_source: "",
                  },
                },
                ...Object.fromEntries(
                  [
                    "notes",
                    "linux",
                    "windows",
                    "phone",
                    "release",
                    "zip",
                    "update",
                    "share-page",
                    "upload",
                  ].map((each) => [each, pass]),
                ),
                verify: { result: verify },
                "mac-retry": { result: retried },
                // The probe's own job runs only for a cut that reuses main's run.
                "live-catalog": { result: reused === "true" ? "success" : "skipped" },
              },
            };
            const passed =
              verify === "success" ||
              retried === "success" ||
              (reused === "true" && verify === "skipped");
            expect(
              jobStarts(job(id).if, contexts, afterRefusal),
              `${id} ${verify} ${retried} ${reused}`,
            ).toBe(passed);
          }
    }
  });
});
