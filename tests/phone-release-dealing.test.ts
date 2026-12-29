import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, matchesGlob } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  endPhoneGate,
  PHONE_DEVICES,
  PHONE_PART_TIMES,
  PHONE_PARTS,
  type PhoneJob,
  type PhonePartWork,
  type PhonePassEnd,
  type PhonePassTimes,
  partDevices,
  partOnMac,
  phonePasses,
  phonePassMs,
  phonePassName,
} from "../scripts/phone-test-plan";
import { downloadArtifactFolder } from "./helpers/downloadArtifact";
import { loadYamlFile, root, workflowString, workflowValue } from "./helpers/releaseWorkflows";

// INF-7079's fix 5, the captain's words: "Split TestFlight's every-device phone check into jobs of about 20 minutes
// that run side by side, as branch phone checks already are". This runs the phone release call's own dealing step,
// the chooser at the project's source, and hands its output to phone.yml's native job as GitHub would.

type Step = {
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
};
type Job = {
  if?: string;
  outputs: Record<string, string>;
  steps: Step[];
  strategy: { "fail-fast": string; matrix: { include: string } };
  "timeout-minutes": string;
};
const workflow = loadYamlFile(".github/workflows/phone.yml") as { jobs: Record<string, Job> };
const RELEASE_SELECT = "release-select";
type Dealt = { key: string; passes: PhoneJob[] };

// The release-select step's output lines, from a run in `dir` as GitHub runs it.
function releaseSelect(dir: string): string[] {
  const output = join(dir, "output");
  writeFileSync(output, "");
  execFileSync(
    "bash",
    ["-e", "-c", workflow.jobs.request!.steps.find((step) => step.id === RELEASE_SELECT)!.run!],
    {
      cwd: root,
      env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "" },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  return readFileSync(output, "utf8").trim().split("\n");
}

describe("the phone release's dealt call", () => {
  it("deals every part on every device its row names into side-by-side jobs that all run to their end", () => {
    const dir = mkdtempSync(join(tmpdir(), "phone-release-"));
    try {
      const request = workflow.jobs.request!;
      const lines = releaseSelect(dir);
      // The jobs alone: no stop_early, so the release keeps full discovery.
      expect(lines.map((line) => line.split("=")[0])).toEqual(["jobs"]);
      const jobs = JSON.parse(lines[0]!.slice("jobs=".length)) as Dealt[];
      expect(jobs.length).toBeGreaterThan(1);
      expect(jobs.map((job) => job.key)).toEqual(jobs.map((_, index) => `job-${index + 1}`));
      expect(
        jobs
          .flatMap((job) => job.passes)
          .map((pass) => `${pass.part} ${pass.device} ${pass.round}`)
          .sort(),
      ).toEqual(
        PHONE_PARTS.flatMap(({ name }) =>
          partDevices(name).map((device) => `${name} ${device} 1`),
        ).sort(),
      );
      const native = workflow.jobs["native-phone"]!;
      const handed = workflowString(request.outputs.jobs!, {
        steps: {
          "request-select": { outputs: {} },
          [RELEASE_SELECT]: { outputs: { jobs: JSON.stringify(jobs) } },
        },
      });
      const needs = { request: { outputs: { jobs: handed, stop_early: "" } } };
      expect(
        workflowValue(native.strategy.matrix.include, { inputs: { device: "" }, needs }),
      ).toEqual(jobs);
      expect(workflowValue(native.strategy["fail-fast"], { needs })).toBe(false);
      // Each is a dealt job, stopped at the dealt limits: 46 minutes for the first, which builds and shares the app.
      expect(
        jobs.map((matrix) =>
          workflowValue(native["timeout-minutes"], {
            matrix,
            strategy: { "job-total": jobs.length },
          }),
        ),
      ).toEqual(jobs.map((_, index) => (index === 0 ? 46 : 34)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The ask (a repo rule): a release of a commit whose phone checks already passed runs none of them again. The step
  // runs as GitHub runs it, against GitHub's answers for the 0.33.0 releases of 7190df1b7: run 45 (51471799742) passed
  // all 11 jobs, its first on a rerun, and then could not upload; run 46 (51484382092) failed its third.
  it("deals no job for a commit an earlier release run passed, and every job otherwise", async () => {
    const commit = "7190df1b72259a17e6c2d28dddc55e286497d868";
    const devices = ["iPhone", "iPad", "iPad", "iPad", "iPhone, iPad, iPhone Duo"];
    const listed = (failed: number) =>
      Array.from({ length: 11 }, (_, index) => ({
        name: `Requested TestFlight · Phone checks / Requested TestFlight · Phone checks (job ${index + 1} of 11: ${devices[index] ?? "iPhone"})`,
        conclusion: index + 1 === failed ? "failure" : "success",
      }));
    let earlier: { id: number; jobs: ReturnType<typeof listed> } | undefined;
    let answer = 200;
    const server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url!, "http://github");
      const runs = `/repos/infinitary-labs/infinitary-apps/actions/workflows/ios-release.yml/runs`;
      response.statusCode = answer;
      if (pathname === runs && searchParams.get("head_sha") === commit) {
        const found = earlier ? [{ id: earlier.id, head_sha: commit }] : [];
        response.end(JSON.stringify({ workflow_runs: found }));
      } else if (pathname.endsWith(`/actions/runs/${earlier?.id}/jobs`)) {
        response.end(JSON.stringify({ jobs: earlier!.jobs }));
      } else {
        response.statusCode = 404;
        response.end("{}");
      }
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const dir = mkdtempSync(join(tmpdir(), "phone-release-"));
    const deal = workflow.jobs.request!.steps.find((step) => step.id === RELEASE_SELECT)!;
    const context = { inputs: { source_commit: commit }, github: { token: "token" } };
    const select = async () => {
      const output = join(dir, "output");
      writeFileSync(output, "");
      await promisify(execFile)("bash", ["-e", "-c", deal.run!], {
        cwd: root,
        env: {
          ...process.env,
          ...Object.fromEntries(
            Object.entries(deal.env!).map(([name, value]) => [
              name,
              workflowString(value, context),
            ]),
          ),
          GITHUB_REPOSITORY: "infinitary-labs/infinitary-apps",
          GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          GITHUB_STEP_SUMMARY: join(dir, "summary"),
          RUNNER_TEMP: dir,
          GITHUB_OUTPUT: output,
        },
      });
      return readFileSync(output, "utf8").trim();
    };
    try {
      earlier = { id: 51471799742, jobs: listed(0) };
      expect(await select()).toBe("jobs=[]");
      expect(readFileSync(join(dir, "summary"), "utf8")).toContain("TestFlight run 51471799742");
      const handed = { request: { outputs: { jobs: "[]" } } };
      const native = workflow.jobs["native-phone"]!;
      expect(workflowValue(native.if!, { inputs: { evidence_run: "" }, needs: handed })).toBe(
        false,
      );

      const dealsEvery = async () =>
        expect(
          (JSON.parse((await select()).slice("jobs=".length)) as Dealt[]).length,
        ).toBeGreaterThan(1);
      earlier = { id: 51484382092, jobs: listed(3) };
      await dealsEvery();
      earlier = undefined;
      await dealsEvery();
      // A record GitHub does not answer for is no pass.
      earlier = { id: 51471799742, jobs: listed(0) };
      answer = 502;
      await dealsEvery();
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // INF-7175: dealt, no job's gate writes the record of every part's time on every device that the release's one job
  // wrote, so the part-times job joins the times each job kept. Each job's gate keeps them where its upload reads them,
  // the join's download lays out the jobs' artifacts as download-artifact does, and the join step runs as GitHub runs
  // it. The minutes are the recorded part times the chooser deals by. INF-7181: nor its part-work.json, which the same
  // job joins from the work each job kept; each pass's work is its part's recorded amount, a part on the Mac reading none.
  it("joins the times and work its dealt jobs kept into one part-times.json and part-work.json of every part on every device", () => {
    const dir = mkdtempSync(join(tmpdir(), "phone-release-"));
    try {
      const jobs = JSON.parse(releaseSelect(dir)[0]!.slice("jobs=".length)) as Dealt[];
      const native = workflow.jobs["native-phone"]!;
      const joinJob = workflow.jobs["part-times"]!;
      const inputs = { trigger: "Requested TestFlight", source_commit: "a".repeat(40), device: "" };
      const needs = { request: { outputs: { jobs: JSON.stringify(jobs) } } };
      const ran = { success: false, failure: true, always: true, cancelled: false };
      // It runs once the dealt jobs end, a failed one among them, and not in a cancelled run.
      expect(workflowValue(joinJob.if!, { inputs, needs }, ran)).toBe(true);
      expect(workflowValue(joinJob.if!, { inputs, needs }, { ...ran, cancelled: true })).toBe(
        false,
      );
      // A call naming a device deals no jobs, and its one gate keeps its own part-times.json.
      const undealt = { request: { outputs: { jobs: "" } } };
      expect(
        workflowValue(joinJob.if!, { inputs: { ...inputs, device: "ipad" }, needs: undealt }, ran),
      ).toBe(false);

      // It reads the parts of the release's resolved source, never the version its caller started from.
      const checkout = joinJob.steps.find((step) => step.uses?.startsWith("actions/checkout@"))!;
      const caller = { sha: "b".repeat(40) };
      expect(workflowString(checkout.with!.ref!, { inputs, github: caller })).toBe(
        inputs.source_commit,
      );

      const upload = native.steps.find((step) =>
        step.with?.name?.startsWith("phone-pass-records-"),
      )!;
      const fetch = joinJob.steps.find((step) =>
        step.uses?.startsWith("actions/download-artifact@"),
      )!;
      const joining = joinJob.steps.find((step) =>
        step.run?.includes("scripts/join-phone-part-times.ts"),
      )!;
      const keep = joinJob.steps.find((step) => step.with?.name === "phone-part-times")!;
      const keepWork = joinJob.steps.find((step) => step.with?.name === "phone-part-work")!;
      const runner = { temp: join(dir, "join") };
      const fetched = workflowString(fetch.with!.path!, { runner });
      const recorded = JSON.parse(
        readFileSync(join(root, PHONE_PART_TIMES), "utf8"),
      ) as PhonePassTimes;
      const recordedWork = JSON.parse(
        readFileSync(join(root, "scripts/phone-work.json"), "utf8"),
      ) as PhonePartWork;
      const end = (pass: PhoneJob): PhonePassEnd => {
        const work = recordedWork[pass.part]?.[pass.device];
        return { outcome: "passed", ms: phonePassMs(pass, recorded), ...(work ? { work } : {}) };
      };
      const uploads = jobs.map((matrix) => {
        expect(Boolean(workflowValue(upload.if!, { matrix }))).toBe(true);
        // The gate step's evidence folder is the runner's phone folder.
        const job = { temp: join(dir, matrix.key) };
        const evidence = join(job.temp, "phone");
        mkdirSync(evidence, { recursive: true });
        endPhoneGate(matrix.passes, matrix.passes.map(end), evidence);
        const name = workflowString(upload.with!.name!, { matrix });
        expect(matchesGlob(name, fetch.with!.pattern!)).toBe(true);
        const files = workflowString(upload.with!.path!, { runner: job })
          .split("\n")
          .filter(Boolean);
        for (const file of files) expect(existsSync(file), file).toBe(true);
        return { name, files };
      });
      // The artifacts that arrived, laid out as the join's download lays them out on a fresh runner.
      const download = (arrived: typeof uploads) => {
        rmSync(fetched, { recursive: true, force: true });
        for (const { name, files } of arrived) {
          const folder = downloadArtifactFolder(fetch, fetched, name, arrived.length);
          mkdirSync(folder, { recursive: true });
          for (const file of files) copyFileSync(file, join(folder, basename(file)));
        }
      };
      download(uploads);
      const joinTimes = () =>
        execFileSync("bash", ["-e", "-c", joining.run!], {
          cwd: root,
          encoding: "utf8",
          env: {
            ...process.env,
            RUNNER_TEMP: runner.temp,
            ...Object.fromEntries(
              Object.entries(joining.env!).map(([key, value]) => [
                key,
                workflowString(value, { needs }),
              ]),
            ),
          },
        });
      joinTimes();
      const kept = workflowString(keep.with!.path!, { runner });
      const times = JSON.parse(readFileSync(kept, "utf8")) as PhonePassTimes;
      const every = phonePasses([...PHONE_DEVICES], { parts: PHONE_PARTS.map(({ name }) => name) });
      expect(Object.keys(times).toSorted()).toEqual(PHONE_PARTS.map(({ name }) => name).toSorted());
      for (const pass of every)
        expect(times[pass.part]![pass.device], phonePassName(pass)).toBe(end(pass).ms);
      for (const [part, devices] of Object.entries(times))
        expect(Object.keys(devices).toSorted(), part).toEqual(partDevices(part).toSorted());
      // Every part's recorded work on each device it runs on, and none for a part on the Mac, which reads none.
      const keptWork = workflowString(keepWork.with!.path!, { runner });
      const work = JSON.parse(readFileSync(keptWork, "utf8")) as PhonePartWork;
      expect(work).toEqual(
        Object.fromEntries(
          PHONE_PARTS.filter(({ name }) => !partOnMac(name)).map(({ name }) => [
            name,
            recordedWork[name],
          ]),
        ),
      );

      // A job whose records never arrived, such as one stopped at its limit, leaves both out and names its passes.
      rmSync(kept);
      rmSync(keptWork);
      const lost = jobs.at(-1)!;
      download(uploads.slice(0, -1));
      const warning = joinTimes();
      expect(existsSync(kept)).toBe(false);
      expect(existsSync(keptWork)).toBe(false);
      const warned = (record: string) =>
        warning
          .split("\n")
          .find((line) => line.startsWith(`::warning title=Phone part ${record}::`)) ?? "";
      for (const pass of lost.passes) {
        expect(warned("times")).toContain(phonePassName(pass));
        expect(warned("work")).toContain(phonePassName(pass));
      }

      // When only one job's times arrived, download-artifact unpacks that lone artifact straight into the folder,
      // and the join still reads them: it names exactly the other jobs' passes.
      download(uploads.slice(0, 1));
      const lone = joinTimes();
      const named = /kept no time for (.*), so this check keeps no part-times\.json/.exec(
        lone,
      )?.[1];
      const namedWork = /kept no work for (.*), so this check keeps no part-work\.json/.exec(
        lone,
      )?.[1];
      expect(existsSync(kept)).toBe(false);
      expect(existsSync(keptWork)).toBe(false);
      const others = jobs
        .slice(1)
        .flatMap((job) => job.passes)
        .map(phonePassName)
        .toSorted();
      expect(named?.split(", ").toSorted()).toEqual(others);
      expect(namedWork?.split(", ").toSorted()).toEqual(others);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
