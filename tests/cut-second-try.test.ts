import { describe, expect, it } from "vitest";
import { cutFailures, SECOND_TRIES, SECOND_TRY } from "../scripts/batch-stop.mjs";
import { readFirstTries } from "../scripts/cut-second-try.mjs";
import { type Job, runJobs } from "./helpers/ciJobNames";
import { loadYamlFile, read, workflowString, workflowValue } from "./helpers/releaseWorkflows";

// The approved plan for one-off failures that hold alpha cuts: a Linux package
// check, the signed Mac test copies or the published-alpha update check that
// fails once in an alpha cut runs once more on a new machine before the cut
// stops, and nothing else does (docs/alpha.md, "Failed alpha checks").

type Step = { uses?: string; with?: Record<string, string> };
type CheckJob = Job & {
  steps?: Step[];
  env?: Record<string, string>;
  strategy?: { matrix: { include: Record<string, string>[] } };
};
const jobsOf = (file: string) =>
  (loadYamlFile(`.github/workflows/${file}`) as { jobs: Record<string, CheckJob> }).jobs;
const linux = jobsOf("linux-packages.yml");
const github = {
  event_name: "workflow_dispatch",
  repository: "infinitary-labs/infinitary-apps",
  ref: "refs/heads/main",
  sha: "a".repeat(40),
  workflow_ref: "infinitary-labs/infinitary-apps/.github/workflows/release.yml@refs/heads/main",
  run_id: "50719671857",
  run_attempt: "1",
};
const trigger = "Automatic alpha";

/** Every job's own name in a call of `file`, where each first try failed. */
function names(file: string, second_try: boolean) {
  const passed = { result: "success" };
  const outputs = Object.fromEntries(
    Object.entries(SECOND_TRIES).map(([call, tries]) => [call, JSON.stringify(tries)]),
  );
  return runJobs(
    file,
    {
      github,
      inputs: { trigger, ref: github.sha, second_try },
      needs: {
        ...Object.fromEntries(
          ["build", "check", "build-arm64", "check-arm64", "update"].map((id) => [id, passed]),
        ),
        // A run that asks for no second try skips the reader.
        "read-first-tries": second_try ? { ...passed, outputs } : { result: "skipped" },
      },
    },
    true,
  ).map((each) => each.name.replace(`${trigger} · `, ""));
}

describe("the checks an alpha cut tries twice", () => {
  it.each([
    ["linux-packages.yml", ["linux-x64", "linux-arm64"]],
    ["mac-installer.yml", ["mac-installer"]],
    ["mac-update.yml", ["mac-update"]],
  ] as const)("are the ones %s runs once more, by the names it gives both tries", (file, calls) => {
    const firsts = calls.flatMap((call) => SECOND_TRIES[call].map(({ name }) => name));
    const once = names(file, false);
    expect(once).toEqual(expect.arrayContaining(firsts));
    expect(once.filter((name) => /^(Read |Second try: )/.test(name))).toEqual([]);
    expect(names(file, true).filter((name) => name.startsWith(SECOND_TRY))).toEqual(
      firsts.map((name) => `${SECOND_TRY}${name}`),
    );
  });

  it("run a Linux check's second try with its first try's matrix row", () => {
    for (const [call, job] of [
      ["linux-x64", linux.check],
      ["linux-arm64", linux["check-arm64"]],
    ] as const)
      expect(SECOND_TRIES[call].map(({ name: _, ...row }) => row)).toEqual(
        job?.strategy?.matrix.include,
      );
  });

  it("fill a new system image for a Linux second try, never the saved one, under its own artifact name", () => {
    const row = { system: "arch", runner: "ubuntu-24.04", image: "archlinux:latest" };
    for (const [first, second] of [
      ["check", "check-again"],
      ["check-arm64", "check-arm64-again"],
    ] as const) {
      const given = (id: string) => {
        const job = linux[id];
        const contexts = {
          env: job?.env ?? {},
          matrix: row,
          strategy: { "job-index": 0 },
          github,
          runner: { temp: "/tmp" },
        };
        const step = (action: string) =>
          job?.steps?.find((each) => each.uses?.includes(action))?.with ?? {};
        const image = step("/linux-check-image");
        return {
          refresh: workflowString(image.refresh ?? "", contexts),
          newestOnly: workflowString(image["newest-only"] ?? "", contexts),
          artifact: workflowString(step("actions/upload-artifact@").name ?? "", contexts),
        };
      };
      const once = given(first);
      const again = given(second);
      // What a check passed before second tries, the action's own defaults.
      expect(once).toMatchObject({ refresh: "run", newestOnly: "false" });
      expect(again).toMatchObject({ refresh: "second-try-50719671857-1", newestOnly: "true" });
      expect(again.artifact).not.toBe(once.artifact);
    }
    // The action reads another entry than the one named only while newest-only is not "true".
    const action = loadYamlFile(".github/actions/linux-check-image/action.yml") as {
      runs: { steps: (Step & { id?: string })[] };
    };
    const restore = action.runs.steps.find((step) => step.id === "cached")?.with?.["restore-keys"];
    const reads = (newestOnly: string) =>
      workflowValue(restore ?? "", {
        inputs: { "newest-only": newestOnly },
        steps: { key: { outputs: { hash: "saved-" } } },
      });
    expect([reads("false"), reads("true")]).toEqual(["saved-", ""]);
  });

  it("hand on the zip the passing try of the update check tested", () => {
    const outputs = (
      loadYamlFile(".github/workflows/mac-update.yml") as {
        on: { workflow_call: { outputs: { zip_sha256: { value: string } } } };
      }
    ).on.workflow_call.outputs;
    const zip = (first: string, second: string) =>
      workflowValue(outputs.zip_sha256.value, {
        jobs: {
          update: { outputs: { zip_sha256: first } },
          "update-again": { outputs: { zip_sha256: second } },
        },
      });
    expect(zip("first", "")).toBe("first");
    expect(zip("", "second")).toBe("second");
    expect(zip("first", "second")).toBe("second");
  });
});

type Listed = {
  name: string;
  status: string;
  conclusion: string | null;
  completed_at: string | null;
};
// The cut from main run 240 failed at one arm64 package check, as GitHub listed
// its jobs. That failure stopped it, which cancelled the package checks still
// running; an alpha now waits, so those are given the pass they were on the way to.
const run240 = (
  JSON.parse(read("tests/fixtures/batch-stop/alpha-run-240.json")) as Omit<Listed, "status">[]
)
  .filter((job) => job.name.includes(" · Linux packages / "))
  .map(
    (job): Listed => ({
      ...job,
      status: "completed",
      conclusion: job.conclusion === "cancelled" ? "success" : job.conclusion,
    }),
  );
const ARCH = "Install and run package (ARM64; Arch; latest image)";
const isArch = (job: Listed) => job.name.endsWith(` · ${ARCH}`);

async function reading(...answers: Listed[][]) {
  const outputs: Record<string, string> = {};
  let asked = 0;
  await readFirstTries({
    github: {
      rest: { actions: { listJobsForWorkflowRunAttempt: "jobs" } },
      paginate: async (_method: string, request: object) => {
        expect(request).toMatchObject({ run_id: 50719671857, attempt_number: 1 });
        asked += 1;
        return answers[Math.min(asked, answers.length) - 1];
      },
    },
    context: { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, runId: 50719671857 },
    core: {
      info: () => {},
      warning: () => {},
      setOutput: (name, value) => {
        outputs[name] = value;
      },
    },
    attempt: 1,
    calls: ["linux-x64", "linux-arm64"],
    everyMs: 0,
    patienceMs: answers.length > 1 ? 60_000 : 0,
  });
  return { outputs, asked };
}

describe("the reader of an alpha's first tries", () => {
  it("hands run 240's one failed check to a second try, and none once every check passed", async () => {
    expect(run240.filter((job) => job.conclusion === "failure").map(isArch)).toEqual([true]);
    const { outputs } = await reading(run240);
    expect(JSON.parse(outputs["linux-arm64"] ?? "")).toEqual([
      {
        name: ARCH,
        system: "arch",
        runner: "ubuntu-24.04-arm",
        image: "menci/archlinuxarm:latest",
        label: "package (ARM64; Arch; latest image)",
      },
    ]);
    expect(outputs["linux-x64"]).toBe("[]");
    const passed = run240.map((job) => ({ ...job, conclusion: "success" }));
    expect((await reading(passed)).outputs).toEqual({ "linux-x64": "[]", "linux-arm64": "[]" });
  });

  it("reads again while GitHub still lists an ended check as running", async () => {
    const late = run240.map((job) =>
      isArch(job) ? { ...job, status: "in_progress", conclusion: null } : job,
    );
    const { outputs, asked } = await reading(late, run240);
    expect(asked).toBe(2);
    expect(JSON.parse(outputs["linux-arm64"] ?? "")).toHaveLength(1);
  });

  it("fails the cut when it cannot say how each first try ended", async () => {
    const arch = run240.find(isArch)!;
    const others = run240.filter((job) => !isArch(job));
    for (const list of [others, [...run240, arch], [...others, { ...arch, status: "queued" }]])
      await expect(reading(list)).rejects.toThrow(`no single ended job for ${ARCH}`);
    for (const conclusion of ["cancelled", "skipped", "neutral", null])
      await expect(reading([...others, { ...arch, conclusion }])).rejects.toThrow(
        `${ARCH} ended ${conclusion}`,
      );
  });

  it("starts no second try in a cut that already stops at another job", async () => {
    const windows = {
      name: `${trigger} · Windows installer / ${trigger} · Run the Windows-only tests`,
      status: "completed",
      conclusion: "failure",
      completed_at: "2026-12-21T03:32:00Z",
    };
    expect(cutFailures([...run240, windows], true)).toEqual(["Run the Windows-only tests"]);
    await expect(reading([...run240, windows])).rejects.toThrow("Run the Windows-only tests");
  });
});
