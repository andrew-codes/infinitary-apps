import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { BUILD_SCRIPTS_THAT_SHIP_NOTHING, isDesktopPath } from "../scripts/desktop-build.ts";
import {
  githubScript,
  hookedClient,
  jobStarts,
  loadYamlFile,
  read,
  root,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";

// INF-2267: portable workflow contracts keep the integration cohort and its isolation;
// native executable and bundle checks remain in the Mac-listed release-contract file.

// Preserve the original release-contract budget; discovery keeps its explicit budget.
vi.setConfig({ testTimeout: 10_000 });

/** When a rolling alpha is cut and how main's next check waits for it (release.yml, alpha-wait.yml). */

/**
 * The inputs main.yml's last job dispatches release.yml with for main run
 * `run_number` (INF-3738: main's check starts its own alpha cut by dispatch).
 */
const automaticAlpha = (run_number: number) => ({
  channel: "alpha",
  candidate: "29ff10079a",
  main_run: String(41680000000 + run_number),
  main_run_number: String(run_number),
});

type ReleaseJob = {
  if?: string;
  needs?: string | string[];
  steps?: { run?: string; env?: Record<string, string> }[];
};
const releaseJobs = (
  loadYamlFile(".github/workflows/release.yml") as { jobs: Record<string, ReleaseJob> }
).jobs;
const needsOf = (job: ReleaseJob | undefined) =>
  typeof job?.needs === "string" ? [job.needs] : (job?.needs ?? []);
/** Every job above `id`, at any depth. */
const above = (id: string, seen = new Set<string>()): Set<string> => {
  for (const need of needsOf(releaseJobs[id])) {
    if (seen.has(need)) continue;
    seen.add(need);
    above(need, seen);
  }
  return seen;
};
// Jobs are decided after every job they need, whatever order the file lists them in.
const ordered: string[] = [];
for (const pending = Object.keys(releaseJobs); pending.length; ) {
  const index = pending.findIndex((id) =>
    needsOf(releaseJobs[id]).every((need) => ordered.includes(need)),
  );
  if (index < 0) throw new Error("the release workflow's jobs need each other in a cycle");
  ordered.push(...pending.splice(index, 1));
}

/**
 * Every job's result in one run of release.yml whose resolve job passed with
 * `outputs`, as Actions decides it: a condition that calls no status function
 * is read as success() && (condition); success() holds only when every job
 * above, at any depth, passed, so a job skipped two levels up skips this one
 * too. failure() is read as narrowly as the alpha cut of main run 249
 * allows, holding only when a job it needs failed: a job inside the Linux
 * packages, which the publication waits for, failed there, yet the last
 * job's !failure() held. Each job that starts ends as `ends` says, passing
 * unless told otherwise. No run here is cancelled.
 */
function jobResults(
  outputs: Record<string, string>,
  ref: string,
  ends: (id: string, result: Record<string, string>) => string = () => "success",
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const id of ordered) {
    if (id === "resolve") {
      result[id] = "success";
      continue;
    }
    const upstream = [...above(id)];
    const context = {
      github: { ref },
      needs: Object.fromEntries(
        needsOf(releaseJobs[id]).map((need) => [
          need,
          { result: result[need], ...(need === "resolve" ? { outputs } : {}) },
        ]),
      ),
    };
    const starts = jobStarts(releaseJobs[id]?.if ?? "true", context, {
      success: upstream.every((need) => result[need] === "success"),
      failure: needsOf(releaseJobs[id]).some((need) => result[need] === "failure"),
      always: true,
      cancelled: false,
    });
    result[id] = starts ? ends(id, result) : "skipped";
  }
  return result;
}

/**
 * An alpha with nothing new to build (INF-2465, docs/alpha.md): the captain
 * asked that "the rolling alpha release pipeline on main only runs when there
 * are desktop app code changes", and wrote in "as long as there's one main
 * alpha release still happening, don't start any new alpha cuts. doesn't
 * matter what changes are in each".
 */
describe("an alpha with nothing new to build", () => {
  type Step = {
    id?: string;
    if?: string;
    env?: Record<string, string>;
    with?: { script?: string };
  };
  type Job = {
    name?: string;
    if?: string;
    needs?: string | string[];
    outputs?: Record<string, string>;
    steps?: Step[];
  };
  const release = loadYamlFile(".github/workflows/release.yml") as { jobs: Record<string, Job> };
  const resolveSteps = release.jobs.resolve?.steps ?? [];
  const gate = resolveSteps.find((step) => step.id === "gate");

  /**
   * Real merges on main, with the files each changed (git diff --name-only
   * <merge>^ <merge>, read 2026-11-03). alpha.80, alpha.81 and the cut after
   * them held only the first three.
   */
  const merges: { merge: string; cuts: boolean; files: string[] }[] = [
    {
      merge: "7456a513707b8a746d4726259bf2ed68ad2a14d3",
      cuts: false,
      files: [
        "docs/e2e-contracts.md",
        "release-notes/changes/panel-press-after-expand.json",
        "tests/e2e/panel-tasks.spec.ts",
      ],
    },
    {
      merge: "bed09e54a662a8b7d14372999257282134e6ad23",
      cuts: false,
      files: [
        "ios/Infinitary/InfinitaryUITests/PhoneJourney.swift",
        "release-notes/changes/phone-choice-close-question.json",
        "tests/helpers/phoneHome.ts",
      ],
    },
    {
      merge: "29ff1007988bdbc94eed6466c21fb6495975cd40",
      cuts: false,
      files: [
        "docs/ios.md",
        "release-notes/changes/phone-preview-witness-recovery.json",
        "scripts/test-phone.ts",
        "tests/helpers/phoneKeyboard.ts",
        "tests/phone-keyboard.test.ts",
      ],
    },
    {
      merge: "1417dbf1d67045c3fa8c9e3ae2af21585fd21fc6",
      cuts: false,
      files: ["release-notes/changes/alpha-internal-coverage.json"],
    },
    {
      merge: "2d86878688ced9573e4cbf9d8c0451ccddb25e2a",
      cuts: false,
      files: [
        ".github/workflows/release.yml",
        "docs/alpha.md",
        "release-notes/changes/alpha-proof-wording.json",
      ],
    },
    {
      merge: "930dae5fda5178c3a52d251b87f2ea6074f31f55",
      cuts: true,
      files: [
        "docs/delivery-rigor.md",
        "release-notes/changes/merge-click-waits-for-checks.json",
        "src/core/orchestrator/crewSupervisor.test.ts",
        "src/core/orchestrator/crewSupervisor.ts",
        "src/core/orchestrator/firstmateAgent.test.ts",
        "src/core/orchestrator/firstmateAgent.ts",
        "src/core/prompts/contract-revisions/merge-click-is-not-a-checks-pass.md",
        "src/shared/holds.ts",
      ],
    },
    {
      merge: "dbb090a3d06340fec2c1917a776f80fcb35724c5",
      cuts: true,
      files: [
        "docs/model-lists.md",
        "docs/routing.md",
        "package.json",
        "pnpm-lock.yaml",
        "release-notes/changes/gpt-6-1-terra-medium.json",
        "src/core/models/modelListing.test.ts",
        "src/shared/modelSlots.ts",
      ],
    },
    {
      merge: "2062ce0b2556950742f6a8645c2ace1ea0c08756",
      cuts: true,
      files: [
        "docs/architecture.md",
        "electron-builder.yml",
        "packaging/build/icon.icns",
        "release-notes/changes/mac-small-icon.json",
        "scripts/render-app-icns.mjs",
        "scripts/render-app-icon.mjs",
        "tests/app-icon.test.ts",
      ],
    },
  ];

  it.each(merges)(
    "cuts an alpha for $merge only when it changed the desktop build: $cuts",
    ({ cuts, files }) => {
      expect(files.some(isDesktopPath)).toBe(cuts);
    },
  );

  it("never counts a test file inside a listed folder", () => {
    expect(isDesktopPath("src/core/orchestrator/crewSupervisor.test.ts")).toBe(false);
    expect(isDesktopPath("src/renderer/src/cards/Card.test.tsx")).toBe(false);
    expect(isDesktopPath("tsconfig.web.json")).toBe(true);
    expect(isDesktopPath("tsconfig/other.json")).toBe(false);
  });

  /**
   * The scripts the release's install, build and packaging run: package.json's
   * install and build scripts, the vite config's imports, the builder configs'
   * hooks, the Linux build job's commands, and every script they import.
   */
  it("lists every script the build runs, or says why it ships nothing", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    const named = (text: string) =>
      [...text.matchAll(/(?:^|[\s"'(])\.?\/?(scripts\/[\w./-]+\.(?:[cm]?[jt]s|sh))/g)].map(
        (match) => match[1] as string,
      );
    const reached = new Set<string>();
    for (const name of ["postinstall", "prebuild", "build"])
      for (const script of named(pkg.scripts[name] ?? "")) reached.add(script);
    for (const config of ["electron-builder.yml", "electron-builder.linux.yml"]) {
      const values = JSON.stringify(loadYamlFile(config));
      for (const match of values.matchAll(/"\.?\/?(scripts\/[\w./-]+)"/g))
        reached.add(match[1] as string);
    }
    const linux = loadYamlFile(".github/workflows/linux-packages.yml") as {
      jobs: Record<string, { steps?: { run?: string }[] }>;
    };
    for (const step of linux.jobs.build?.steps ?? [])
      for (const script of named(step.run ?? "")) reached.add(script);
    const resolveImport = (from: string, specifier: string) => {
      const base = join(dirname(from), specifier).replace(/\\/g, "/");
      return [base, `${base}.ts`, `${base}.mjs`, `${base}.js`, `${base}/index.ts`].find(
        (path) => existsSync(join(root, path)) && !path.endsWith("/"),
      );
    };
    const importsOf = (path: string) =>
      [...read(path).matchAll(/(?:from\s+|import\(\s*|require\(\s*)["'](\.{1,2}\/[^"']+)["']/g)]
        .map((match) => resolveImport(path, match[1] as string))
        .filter((found): found is string => found !== undefined);
    for (const path of importsOf("electron.vite.config.ts")) reached.add(path);
    const queue = [...reached];
    const missing: string[] = [];
    while (queue.length > 0) {
      const path = queue.shift() as string;
      if (path in BUILD_SCRIPTS_THAT_SHIP_NOTHING) continue;
      if (!isDesktopPath(path)) missing.push(path);
      if (!path.startsWith("scripts/")) continue;
      for (const found of importsOf(path)) {
        if (reached.has(found)) continue;
        reached.add(found);
        queue.push(found);
      }
    }
    expect(missing).toEqual([]);
    // The walk reaches what the plan named, so it reads the build at all.
    expect([...reached]).toEqual(
      expect.arrayContaining([
        "scripts/generate-self-source.mjs",
        "scripts/moduleRunner.ts",
        "scripts/frame-lib.ts",
        "scripts/mark-mac-installation.mjs",
        "scripts/linux-recipes.ts",
        "scripts/clone-or-copy.ts",
      ]),
    );
    for (const exempt of Object.keys(BUILD_SCRIPTS_THAT_SHIP_NOTHING))
      expect(reached.has(exempt), exempt).toBe(true);
  });

  type Run = {
    id: number;
    run_number: number;
    status: string;
    html_url: string;
    display_title?: string;
  };
  /**
   * The gate step's own script, against GitHub's answers, the
   * desktop-changes reading and the workflow files main changed since:
   * `runs` are the rolling alphas main started, `requested` the release runs
   * dispatched by hand.
   */
  const runGate = async (
    runs: Run[],
    jobs: Record<number, { name: string; conclusion: string | null }[]>,
    desktop: { previous: string | null; changed: string[] },
    paused = "",
    requested: Run[] = [],
    moved: string[] = [],
  ) => {
    const script = gate?.with?.script;
    expect(typeof script).toBe("string");
    const outputs: Record<string, string> = {};
    const summaries: string[] = [];
    const summary = {
      addHeading: () => summary,
      addRaw: (text: string) => {
        summaries.push(text);
        return summary;
      },
      write: async () => {},
    };
    const commands: string[][] = [];
    const reads: string[] = [];
    const childProcess = {
      execFileSync: (command: string, args: string[]) => {
        commands.push(args);
        return command === "bash"
          ? moved.map((path) => `${path}\n`).join("")
          : JSON.stringify(desktop);
      },
    };
    const github = hookedClient({
      paginate: async (
        method: (p: Record<string, unknown>) => Promise<unknown>,
        parameters: Record<string, unknown>,
      ) => method(parameters),
      rest: {
        actions: {
          listWorkflowRuns: async (parameters: Record<string, unknown>) => {
            // Every release starts by dispatch (INF-3738): one listing holds
            // the rolling alphas, told apart by name, and the requested runs.
            expect(parameters).toMatchObject({ workflow_id: "release.yml" });
            expect(parameters.event).toBeUndefined();
            reads.push("release.yml");
            // GitHub lists each run by its name: a rolling alpha by its main
            // run, a requested release as "release".
            return {
              data: {
                workflow_runs: [
                  ...runs.map((run) => ({
                    display_title: `Alpha from main run ${run.run_number - 16}`,
                    ...run,
                  })),
                  ...requested.map((run) => ({ display_title: "release", ...run })),
                ],
              },
            };
          },
          listJobsForWorkflowRun: async ({ run_id }: { run_id: number }) => jobs[run_id] ?? [],
        },
      },
    });
    const context = { repo: { owner: "example", repo: "project" }, runNumber: 90 };
    const variable = workflowString(gate?.env?.PAUSED ?? "", {
      vars: { ROLLING_ALPHA_PAUSED: paused },
    });
    // The workspace is this checkout, where the step imports the job-name
    // reader (scripts/ci-job-names.mjs); desktop-changes is the stand-in.
    const fakeProcess = {
      env: { SOURCE: "29ff10079a", GITHUB_WORKSPACE: root, PAUSED: variable },
    };
    const fakeRequire = (name: string) => {
      expect(["node:child_process", "node:url"]).toContain(name);
      return name === "node:url" ? { pathToFileURL } : childProcess;
    };
    await githubScript(script as string, ["core", "github", "context", "process", "require"])(
      {
        setOutput: (key: string, value: string) => {
          outputs[key] = value;
        },
        summary,
      },
      github,
      context,
      fakeProcess,
      fakeRequire,
    );
    return { skip: outputs.skip, summary: summaries.join("\n"), commands, reads };
  };
  // The notes job as an automatic alpha names it (docs/testing.md, "CI job
  // names"), reading the trigger from the resolve job's output.
  const trigger = workflowString(release.jobs.resolve?.outputs?.trigger as string, {
    github: { event_name: "workflow_dispatch" },
    inputs: automaticAlpha(73),
  });
  const notesJob = workflowString(release.jobs.notes?.name as string, {
    needs: { resolve: { outputs: { trigger } } },
    matrix: { part: "check" },
  });
  const url = (n: number) => `https://github.com/example/project/actions/runs/${n}`;

  it("starts no cut while an earlier alpha is still being cut, whatever it holds", async () => {
    const cutting = { id: 89, run_number: 89, status: "in_progress", html_url: url(89) };
    const result = await runGate(
      [cutting],
      { 89: [{ name: notesJob, conclusion: null }] },
      { previous: "0.6.2-alpha.81", changed: ["src/main/app.ts"] },
    );
    expect(result.skip).toBe("true");
    expect(result.summary).toContain(url(89));
    expect(result.commands).toEqual([]);
  });

  it("ignores an earlier run still deciding, a skipped one, a finished one, a later one and a requested alpha", async () => {
    const runs: Run[] = [
      { id: 91, run_number: 91, status: "in_progress", html_url: url(91) },
      { id: 89, run_number: 89, status: "in_progress", html_url: url(89) },
      { id: 88, run_number: 88, status: "in_progress", html_url: url(88) },
      { id: 87, run_number: 87, status: "completed", html_url: url(87) },
    ];
    const jobs = {
      91: [{ name: notesJob, conclusion: null }],
      89: [{ name: "Resolve the source commit and version", conclusion: null }],
      88: [{ name: notesJob, conclusion: "skipped" }],
      87: [{ name: notesJob, conclusion: "success" }],
      // A requested alpha checking its notes is no rolling cut: every release
      // starts by dispatch, so only its name tells it apart (INF-3738).
      86: [{ name: notesJob, conclusion: null }],
    };
    const cut = await runGate(
      runs,
      jobs,
      { previous: "0.6.2-alpha.81", changed: ["src/main/app.ts"] },
      "",
      [{ id: 86, run_number: 86, status: "in_progress", html_url: url(86) }],
    );
    expect(cut.skip).toBe("false");
    expect(cut.commands).toEqual([
      [
        `${root}/scripts/release-notes.ts`,
        "desktop-changes",
        "--repo",
        root,
        "--source",
        "29ff10079a",
      ],
      [`${root}/scripts/workflow-files-moved.sh`, "29ff10079a"],
    ]);
  });

  // Alpha run 52354145963 was built and signed, then refused its tag: main's workflow files had changed.
  it("ends green when main's workflow files changed since its source, naming them", async () => {
    const moved = [".github/workflows/ci.yml", ".github/workflows/release.yml"];
    const behind = await runGate(
      [],
      {},
      { previous: "0.6.2-alpha.81", changed: ["src/main/app.ts"] },
      "",
      [],
      moved,
    );
    expect(behind.skip).toBe("true");
    for (const named of ["29ff10079a", ...moved]) expect(behind.summary).toContain(named);
  });

  /**
   * INF-3648: rolling alpha run 510 numbered itself 0.7.0-alpha.510 from the
   * newest stable tag, v0.6.5, while run 509 was still promoting
   * 0.7.0-alpha.503 to stable 0.7.0. The stable tagged v0.7.0 only when it
   * published, the alpha feed then carried 0.7.0, which outranks every
   * 0.7.0 alpha, and the alpha's update check found no update to offer.
   */
  describe("a stable being promoted", () => {
    const requestedJob = (job: string, inputs: Record<string, unknown>) => {
      const event = { github: { event_name: "workflow_dispatch" }, inputs };
      if (job === "resolve") return workflowString(release.jobs.resolve?.name as string, event);
      const trigger = workflowString(release.jobs.resolve?.outputs?.trigger as string, event);
      return workflowString(release.jobs[job]?.name as string, {
        needs: { resolve: { outputs: { trigger } } },
      });
    };
    /** Run 509's jobs while run 510 decided: chosen, its notes checked, the Mac build signing. */
    const promotionJobs = (inputs: Record<string, unknown>) => [
      { name: requestedJob("resolve", inputs), conclusion: "success" },
      { name: requestedJob("phone", inputs), conclusion: "success" },
      { name: requestedJob("release", inputs), conclusion: null },
    ];
    const stable = { channel: "stable", promote: "0.7.0-alpha.503", dry_run: false };
    const changed = { previous: "0.7.0-alpha.508", changed: ["src/core/pi/forgeTools.ts"] };

    it("starts no rolling cut while a stable promotion is still going", async () => {
      const promoting = { id: 509, run_number: 509, status: "in_progress", html_url: url(509) };
      const result = await runGate([], { 509: promotionJobs(stable) }, changed, "", [promoting]);
      expect(promotionJobs(stable)[0]?.name).toBe("Requested stable · Select source and version");
      expect(result.skip).toBe("true");
      expect(result.summary).toContain(url(509));
      expect(result.summary).toContain("A stable is being promoted");
      // It decides before the desktop reading, which a stable makes moot.
      expect(result.commands).toEqual([]);
    });

    /**
     * INF-5587: rolling alpha run 12 cut 0.8.5-alpha.12 while stable dry run
     * 11 rehearsed promoting 0.8.5-alpha.6, the step before that promotion;
     * an alpha cut beside the rehearsal is still cutting when the promotion
     * that follows publishes 0.8.5, the order INF-3648's skip prevents.
     */
    it("starts no rolling cut while a stable rehearsal is still going", async () => {
      const rehearsal = { channel: "stable", promote: "0.8.5-alpha.6", dry_run: true };
      const rehearsing = { id: 511, run_number: 511, status: "in_progress", html_url: url(511) };
      const jobs = { 511: promotionJobs(rehearsal) };
      const result = await runGate([], jobs, changed, "", [rehearsing]);
      expect(jobs[511][0]?.name).toBe("Requested stable rehearsal · Select source and version");
      expect(result.skip).toBe("true");
      expect(result.summary).toContain(url(511));
      expect(result.summary).toContain("A stable is being rehearsed");
      expect(result.commands).toEqual([]);
    });

    it("cuts beside an alpha rehearsal, a requested alpha, a finished stable or rehearsal and a run with no job yet", async () => {
      const runs: Run[] = [
        { id: 511, run_number: 511, status: "in_progress", html_url: url(511) },
        { id: 512, run_number: 512, status: "in_progress", html_url: url(512) },
        { id: 509, run_number: 509, status: "completed", html_url: url(509) },
        { id: 510, run_number: 510, status: "completed", html_url: url(510) },
        { id: 513, run_number: 513, status: "queued", html_url: url(513) },
      ];
      const finished = (inputs: Record<string, unknown>) =>
        promotionJobs(inputs).map((job) => ({ ...job, conclusion: "success" }));
      const jobs = {
        511: promotionJobs({ channel: "alpha", dry_run: true }),
        512: promotionJobs({ channel: "alpha", dry_run: false }),
        509: finished(stable),
        510: finished({ ...stable, dry_run: true }),
      };
      const result = await runGate([], jobs, changed, "", runs);
      expect(jobs[511][0]?.name).toBe("Requested alpha rehearsal · Select source and version");
      expect(result.skip).toBe("false");
      expect(result.reads).toEqual(["release.yml"]);
      expect(result.commands.map(([script]) => script)).toEqual([
        `${root}/scripts/release-notes.ts`,
        `${root}/scripts/workflow-files-moved.sh`,
      ]);
    });
  });

  it("ends green when nothing the desktop app is built from changed, and cuts with no previous release", async () => {
    const quiet = await runGate([], {}, { previous: "0.6.2-alpha.81", changed: [] });
    expect(quiet.skip).toBe("true");
    expect(quiet.summary).toContain("0.6.2-alpha.81");
    expect((await runGate([], {}, { previous: null, changed: [] })).skip).toBe("false");
  });

  /**
   * PERS-51, the captain: "add a "pause/resume" button on the rolling alpha
   * panel for me to pause/resume the rolling pipeline manually", with manual
   * alphas still running. ROLLING_ALPHA_PAUSED holds the rolling cut alone.
   */
  it("cuts no rolling alpha while the captain has paused the rolling pipeline", async () => {
    const paused = await runGate(
      [],
      {},
      { previous: "0.6.2-alpha.81", changed: ["src/main/app.ts"] },
      "true",
    );
    expect(paused.skip).toBe("true");
    expect(paused.summary).toContain("Paused by the captain");
    expect(paused.summary).toContain("29ff10079a");
    expect(paused.reads).toEqual([]);
    expect(paused.commands).toEqual([]);
    for (const resumed of ["", "false"]) {
      const result = await runGate(
        [],
        {},
        { previous: "0.6.2-alpha.81", changed: ["src/main/app.ts"] },
        resumed,
      );
      expect(result.skip, resumed).toBe("false");
    }
  });

  // main.yml dispatches the rolling alpha on main.
  const results = (skip: string) =>
    jobResults(
      {
        skip,
        verify_required: skip === "true" ? "" : "true",
        main_run: skip === "true" ? "" : url(73),
      },
      "refs/heads/main",
    );

  it("runs no later job when it skips, and every job of a cut otherwise", () => {
    const skipped = results("true");
    expect(
      Object.entries(skipped).filter(([id, value]) => id !== "resolve" && value !== "skipped"),
    ).toEqual([]);
    const cut = results("false");
    // INF-2480: a rolling alpha runs every journey itself, so its verify call runs too.
    for (const id of [
      "notes",
      "verify",
      "phone",
      "linux",
      "windows",
      "release",
      "update",
      "upload",
      "publish",
    ])
      expect(cut[id], id).toBe("success");
    // The gate's skip reaches the resolve job's own later steps and outputs.
    expect(release.jobs.resolve?.outputs?.skip).toContain("steps.gate.outputs.skip");
    for (const id of ["main-proof", "resolve", "destination", "verification"]) {
      const step = resolveSteps.find((candidate) => candidate.id === id);
      expect(
        workflowValue(step?.if ?? "true", {
          steps: { gate: { outputs: { skip: "true" } } },
          github: { event_name: "workflow_dispatch" },
          inputs: automaticAlpha(73),
        }),
        id,
      ).toBe(false);
    }
  });

  it("decides only for a rolling alpha", () => {
    const decides = (inputs: Record<string, unknown>) =>
      workflowValue(gate?.if ?? "", { github: { event_name: "workflow_dispatch" }, inputs });
    expect(decides(automaticAlpha(73))).toBe(true);
    // A requested alpha, a recovery from a main run and a stable never skip.
    expect(decides({ channel: "alpha", candidate: "29ff10079a", dry_run: false })).toBe(false);
    expect(
      decides({ channel: "alpha", candidate: "29ff10079a", verified_main_run: "43086357186" }),
    ).toBe(false);
    expect(decides({ channel: "stable", promote: "0.7.0-alpha.503" })).toBe(false);
    expect(decides({})).toBe(false);
  });
});

/**
 * Alpha.249, alpha.250 and alpha.251 each ended green with no release: the
 * Play job, which only a stable from main runs, skipped, and GitHub then
 * skipped every alpha's Linux packages, Windows installer, desktop checks and
 * signed installer check, and with them the upload and the publication. The
 * fix's goal: every release the gate did not skip publishes again, a stable
 * from main keeps publishing, and a run that publishes nothing fails rather
 * than ending green.
 */
describe("a release the gate did not skip publishes, or fails", () => {
  // Alpha.251's source, the signed installer check's source when one runs.
  const source = "08af4d12795eeb3a4d593db68d368dc960056b95";
  /**
   * Every value release.yml's job conditions read from the run: the ref and
   * the resolve job's channel, verify_required, main_journeys,
   * installer_source and main_run, which only a rolling alpha sets and the
   * live catalog check reads. A stable from main reads Play's track; a
   * rehearsal may run from another branch.
   */
  const runs: { ref: string; outputs: Record<string, string> }[] = [];
  for (const channel of ["alpha", "stable"])
    for (const ref of ["refs/heads/main", "refs/heads/inf/rehearsal"])
      for (const verify_required of ["true", "false"])
        for (const main_journeys of ["false", "true"])
          for (const installer_source of ["", source])
            for (const main_run of ["", automaticAlpha(249).main_run])
              runs.push({
                ref,
                outputs: {
                  skip: "false",
                  channel,
                  verify_required,
                  main_journeys,
                  installer_source,
                  main_run,
                },
              });
  const named = ({ ref, outputs }: (typeof runs)[number]) => JSON.stringify({ ref, ...outputs });

  const last = releaseJobs.published as ReleaseJob;
  /** How the published job's one step ends in a run whose publication's result is `publish`, run as Actions runs it. */
  const lastStep = (publish: string) => {
    const [step] = last.steps ?? [];
    const env = Object.fromEntries(
      Object.entries(step?.env ?? {}).map(([key, value]) => [
        key,
        workflowString(value, { needs: { publish: { result: publish } } }),
      ]),
    );
    const ran = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step?.run ?? ""],
      {
        env: { PATH: process.env.PATH, ...env },
        encoding: "utf8",
      },
    );
    return { result: ran.status === 0 ? "success" : "failure", out: ran.stdout };
  };
  const ending = new Map<string, string>();
  const ends = (id: string, result: Record<string, string>) => {
    if (id !== "published") return "success";
    const publish = result.publish ?? "";
    if (!ending.has(publish)) ending.set(publish, lastStep(publish).result);
    return ending.get(publish)!;
  };

  // Formal verification, a bounded check over all 64 runs above, on release.yml itself.
  it("publishes whenever every job it starts passes, for every value its jobs' conditions read", () => {
    expect(runs).toHaveLength(64);
    for (const run of runs) {
      const result = jobResults(run.outputs, run.ref, ends);
      expect(result.publish, named(run)).toBe("success");
      expect(result.published, named(run)).toBe("skipped");
    }
    // A stable from main reads Play's track before its phone check, and still publishes.
    const stable = runs.find(
      (run) => run.outputs.channel === "stable" && run.ref === "refs/heads/main",
    )!;
    expect(jobResults(stable.outputs, stable.ref, ends).play).toBe("success");
  });

  // Formal verification, a bounded check: each of the 64 runs, with each job it
  // starts in turn skipped or failed instead of passing.
  it("ends failed whenever it publishes nothing, with any one job it starts skipped or failed", () => {
    let tried = 0;
    for (const run of runs) {
      const passing = jobResults(run.outputs, run.ref, ends);
      const started = Object.keys(passing).filter(
        (id) => id !== "resolve" && passing[id] !== "skipped",
      );
      for (const id of started)
        for (const fault of ["skipped", "failure"]) {
          const result = jobResults(run.outputs, run.ref, (job, sofar) =>
            job === id ? fault : ends(job, sofar),
          );
          const failed = Object.values(result).includes("failure");
          expect(
            result.publish === "success" || failed,
            `${named(run)} with ${id} ${fault}: ${JSON.stringify(result)}`,
          ).toBe(true);
          tried++;
        }
    }
    expect(tried).toBeGreaterThan(64 * 2 * 10);
  });

  // Formal verification, a bounded check: each of the 64 runs, with each job it
  // starts in turn failed, failed while another job skipped the publication, or
  // stopped by the watch after a job inside it failed.
  it("never starts its published job once a job failed or the watch stopped the cut", () => {
    let tried = 0;
    for (const run of runs) {
      const passing = jobResults(run.outputs, run.ref, ends);
      // The second look's report waits for the published job, so its end never reaches it.
      const started = Object.keys(passing).filter(
        (id) =>
          id !== "resolve" &&
          passing[id] !== "skipped" &&
          ![releaseJobs[id]?.needs ?? []].flat().includes("published"),
      );
      for (const id of started) {
        const faults: Record<string, Record<string, string>> = {
          failed: { [id]: "failure" },
          // A job the publication does not wait for, such as the live catalog check, fails
          // while another job skipped the publication.
          "failed beside a skipped publication": { [id]: "failure", publish: "skipped" },
          // GitHub may read a called workflow as cancelled once the stops cancelled its other
          // jobs, though a job inside it failed.
          stopped: { [id]: "cancelled", watch: "failure" },
        };
        for (const [fault, endings] of Object.entries(faults)) {
          if (id === "watch" && fault === "stopped") continue;
          if (id === "publish" && fault !== "failed") continue;
          const result = jobResults(
            run.outputs,
            run.ref,
            (job, sofar) => endings[job] ?? ends(job, sofar),
          );
          expect(
            result.published,
            `${named(run)} with ${id} ${fault}: ${JSON.stringify(result)}`,
          ).toBe("skipped");
          tried++;
        }
      }
    }
    expect(tried).toBeGreaterThanOrEqual(64 * 3 * 10);
  });

  /** The jobs of four alpha runs from main as GitHub listed them, by job id. */
  const recorded = {
    // Run 51220819475: the Linux, Windows, desktop and signed installer jobs skipped behind the Play job.
    "alpha.251": {
      notes: "success",
      watch: "success",
      "share-page": "success",
      play: "skipped",
      phone: "success",
      release: "success",
      windows: "skipped",
      "signed-installer": "skipped",
      linux: "skipped",
      verify: "skipped",
      "read-mac-retry": "skipped",
      "mac-retry": "skipped",
      zip: "skipped",
      update: "skipped",
      upload: "skipped",
      publish: "skipped",
      stop: "skipped",
    },
    // Run 50998483838, before the Play job: it reused every lane and published.
    "alpha.247": {
      notes: "success",
      watch: "success",
      "share-page": "success",
      phone: "success",
      release: "success",
      windows: "success",
      "signed-installer": "skipped",
      linux: "success",
      verify: "skipped",
      "read-mac-retry": "skipped",
      "mac-retry": "skipped",
      zip: "success",
      update: "success",
      upload: "success",
      publish: "success",
      stop: "skipped",
    },
    // Run 51109511811: its Windows-only tests failed, and the watch stopped the rest.
    "alpha.248": {
      notes: "success",
      watch: "failure",
      "share-page": "success",
      phone: "success",
      release: "cancelled",
      windows: "failure",
      "signed-installer": "skipped",
      linux: "cancelled",
      verify: "skipped",
      "read-mac-retry": "skipped",
      "mac-retry": "skipped",
      zip: "skipped",
      update: "skipped",
      upload: "skipped",
      publish: "skipped",
      stop: "success",
    },
    // Run 51269243718, from main run 249: an ARM64 Arch package check failed,
    // the watch stopped the cut, and the last job ran, saying no job failed.
    // GitHub lists only the jobs inside a called workflow, so each caller's
    // result here is read from them: the Linux packages held that failed job
    // beside cancelled ones, and the Windows installer and the signed
    // installer gate each held cancelled ones.
    "alpha.253": {
      notes: "success",
      watch: "failure",
      "share-page": "success",
      play: "skipped",
      phone: "success",
      "live-catalog": "success",
      release: "cancelled",
      windows: "cancelled",
      "signed-installer": "cancelled",
      linux: "failure",
      verify: "skipped",
      "read-mac-retry": "skipped",
      "mac-retry": "skipped",
      zip: "skipped",
      update: "skipped",
      upload: "skipped",
      publish: "skipped",
      stop: "success",
    },
  };
  /**
   * Whether the published job starts after a run whose jobs ended as `jobs` says. A
   * job the run did not have yet, such as the live catalog check in the three
   * earlier runs, reads no result.
   */
  const startsAfter = (jobs: Record<string, string>) => {
    const result: Record<string, string> = { resolve: "success", ...jobs };
    return jobStarts(
      last.if ?? "",
      {
        needs: Object.fromEntries(
          needsOf(last).map((need) => [
            need,
            { result: result[need], ...(need === "resolve" ? { outputs: { skip: "false" } } : {}) },
          ]),
        ),
      },
      {
        success: [...above("published")].every((need) => result[need] === "success"),
        failure: needsOf(last).some((need) => result[need] === "failure"),
        always: true,
        cancelled: false,
      },
    );
  };

  it("fails a run like alpha.251, which published nothing with no job failed, naming the publication's result", () => {
    expect(startsAfter(recorded["alpha.251"])).toBe(true);
    const { result, out } = lastStep("skipped");
    expect(result).toBe("failure");
    expect(out).toContain("::error title=Nothing published::");
    expect(out).toContain("result is skipped");
    // A run that published, and one a failed job already holds red, are left as they ended.
    expect(startsAfter(recorded["alpha.247"])).toBe(false);
    expect(startsAfter(recorded["alpha.248"])).toBe(false);
  });

  it("skips its published job on a run like alpha.253, whose watch stopped the cut after a Linux package check failed", () => {
    // GitHub may read a called workflow as cancelled once the stops cancelled its other
    // jobs, though a job inside it failed.
    for (const linux of ["failure", "cancelled"])
      expect(startsAfter({ ...recorded["alpha.253"], linux }), `Linux packages ${linux}`).toBe(
        false,
      );
  });
});

/**
 * INF-2465, the captain: "i want to make it so that the next main check keeps
 * queueing all merges until the alpha is actually cut successfully, not while
 * the alpha cut is still happening". main.yml's first job waits for the alpha
 * cut from the previous main check, found by the name release.yml gives it.
 * INF-2834, the captain's pick: "Make main's wait for an alpha cut hold no
 * machine. 590 hosted minutes a day, with no change to anyone's wait." The
 * wait sits in the concurrency group each rolling alpha run holds.
 */
describe("the next main check waits for the alpha cut", () => {
  type Job = { uses?: string; needs?: string | string[] };
  type Step = {
    name: string;
    if?: string;
    uses?: string;
    with?: { script?: string; retries?: number; "retry-exempt-status-codes"?: string };
  };
  type WaitJob = {
    if?: string;
    strategy?: { matrix: { run: string } };
    concurrency?: { group: string; "cancel-in-progress": boolean };
    steps: Step[];
  };
  const main = loadYamlFile(".github/workflows/main.yml") as { jobs: Record<string, Job> };
  const release = loadYamlFile(".github/workflows/release.yml") as {
    "run-name": string;
    concurrency: { group: string; "cancel-in-progress": string };
  };
  const wait = loadYamlFile(".github/workflows/alpha-wait.yml") as {
    jobs: { find: WaitJob; wait: WaitJob; ended: WaitJob };
  };
  const [pauseStep, findStep] = wait.jobs.find.steps;
  const minute = 60_000;
  const alphaName = (run_number: number) =>
    workflowString(release["run-name"], {
      github: { event_name: "workflow_dispatch" },
      inputs: automaticAlpha(run_number),
    });
  const alphaGroup = (run_number: number) =>
    workflowString(release.concurrency.group, {
      github: { event_name: "workflow_dispatch", run_id: 41685700000, ref_name: "main" },
      inputs: automaticAlpha(run_number),
    });
  const joined = (alphas: string) =>
    (
      workflowValue(wait.jobs.wait.strategy?.matrix.run ?? "", {
        needs: { find: { outputs: { alphas } } },
      }) as number[]
    ).map((run) => workflowString(wait.jobs.wait.concurrency?.group ?? "", { matrix: { run } }));

  it("holds every check of a main run behind the wait, and names a requested release plainly", () => {
    expect(main.jobs["alpha-wait"]?.uses).toBe("./.github/workflows/alpha-wait.yml");
    // The swept batch's sort (INF-2430's plan, piece 3) runs no check: it
    // only decides whether the full check runs. The outside merge's stop
    // (INF-6982) runs none either: it cancels the run at once, so the run
    // never holds main's queue behind an alpha cut.
    for (const [id, job] of Object.entries(main.jobs))
      if (!["alpha-wait", "sort", "outside"].includes(id))
        expect([job.needs].flat(), id).toContain("alpha-wait");
    expect(alphaName(73)).toBe("Alpha from main run 73");
    expect(
      workflowString(release["run-name"], {
        github: { event_name: "workflow_dispatch" },
        inputs: { channel: "alpha", dry_run: false },
      }),
    ).toBe("release");
  });

  it("gives each rolling alpha a group of its own, the one main's wait joins", () => {
    expect(alphaGroup(73)).not.toBe(alphaGroup(74));
    // A requested release keeps its own run's group
    // (tests/release-workflows-rehearsal.test.ts holds those).
    const requested = workflowString(release.concurrency.group, {
      github: { event_name: "workflow_dispatch", run_id: 41685700000, ref_name: "main" },
      inputs: { channel: "alpha", dry_run: false },
    });
    expect(requested).not.toBe(alphaGroup(73));
    // A rolling alpha is never cancelled for whatever joins its group.
    expect(workflowValue(release.concurrency["cancel-in-progress"], { inputs: {} })).toBe(false);
    expect(wait.jobs.wait.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(joined("[73,70]")).toEqual([alphaGroup(73), alphaGroup(70)]);
    for (const [alphas, runs] of [
      ["[]", false],
      ["[73]", true],
    ] as const)
      expect(
        workflowValue(wait.jobs.wait.if ?? "", { needs: { find: { outputs: { alphas } } } }),
      ).toBe(runs);
  });

  /**
   * PERS-51, the captain: "add a "pause/resume" button on the rolling alpha
   * panel for me to pause/resume the rolling pipeline manually", answered
   * "Stop now", "the next merge starts a check that covers the pause" and
   * "Pause holds only the automatic pipeline".
   */
  it("cancels a pushed main check while paused, before any check behind the wait starts", async () => {
    const decide = (event_name: string, paused: string) => ({
      pause: workflowValue(pauseStep?.if ?? "", {
        github: { event_name },
        vars: { ROLLING_ALPHA_PAUSED: paused },
      }),
      find: workflowValue(findStep?.if ?? "", {
        github: { event_name },
        vars: { ROLLING_ALPHA_PAUSED: paused },
      }),
    });
    expect(pauseStep?.name).toBe("Stop while the captain has paused the rolling pipeline");
    expect(decide("push", "true")).toEqual({ pause: true, find: false });
    for (const [event_name, paused] of [
      ["push", ""],
      ["push", "false"],
      ["workflow_dispatch", "true"],
    ] as const)
      expect(decide(event_name, paused), `${event_name} ${paused}`).toEqual({
        pause: false,
        find: true,
      });

    // The step's own script: it cancels its own run, then never lets the job succeed.
    const order: string[] = [];
    const summaries: string[] = [];
    const summary = {
      addHeading: (text: string) => {
        summaries.push(text);
        return summary;
      },
      addRaw: (text: string) => {
        summaries.push(text);
        return summary;
      },
      write: async () => {},
    };
    const context = {
      repo: { owner: "example", repo: "project" },
      runId: 41690000001,
      sha: "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    };
    const github = {
      rest: {
        actions: {
          cancelWorkflowRun: async (parameters: Record<string, unknown>) => {
            order.push(`cancel ${parameters.run_id}`);
            return {};
          },
        },
      },
    };
    const fakeTimeout = (done: () => void, ms: number) => {
      order.push(`pause ${ms / 60_000} minutes`);
      done();
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    await new AsyncFunction("core", "github", "context", "setTimeout", pauseStep?.with?.script)(
      { summary, setFailed: (text: string) => order.push(`failed: ${text}`) },
      github,
      context,
      fakeTimeout,
    );
    expect(order[0]).toBe(`cancel ${context.runId}`);
    expect(order[1]).toMatch(/^pause \d+ minutes$/);
    expect(order[2]).toMatch(/^failed: /);
    expect(summaries[0]).toBe("Paused by the captain");
    expect(summaries.join("\n")).toContain(context.sha);
  });

  type Run = {
    id: number;
    event?: string;
    run_number: number;
    status: string;
    conclusion: string | null;
    updated_at?: string;
    display_title?: string;
    html_url?: string;
    /** A rolling alpha's main run, and false when its run holds no group, as one from before the groups. */
    main?: number;
    grouped?: boolean;
  };
  /**
   * Runs the wait as GitHub runs it, against GitHub's answers on a clock that
   * moves only when a script pauses or GitHub holds a job. The find and ended
   * jobs run their own scripts on a machine; each wait job is held, on no
   * machine, while a run in progress holds its group, as GitHub holds "the
   * queued job or workflow" while "another job or workflow using the same
   * concurrency group in the repository is in progress" (GitHub's workflow
   * syntax, `concurrency`). `alpha(minutes)` is the alpha run as GitHub lists
   * it that many minutes after the previous main check ended, `head(minutes)`
   * main's newest commit then, and `others(minutes)` the other rolling alpha
   * runs GitHub lists then. `minutes` is when main's checks start, and
   * `machine` the minutes the wait held a machine.
   */
  const runWait = async (options: {
    mains: Run[];
    alpha: (minutes: number) => Run | undefined;
    head: (minutes: number) => string;
    others?: (minutes: number) => Run[];
  }) => {
    const ended = Date.parse("2026-11-03T17:35:00Z");
    let now = ended + 5_000;
    let machine = 0;
    const clock = { now: () => now, parse: (text: string) => Date.parse(text) };
    const elapsed = () => (now - ended) / minute;
    const older: Run = {
      id: 41685039944,
      run_number: 85,
      status: "completed",
      conclusion: "skipped",
      display_title: "release",
    };
    const listed = () => {
      const alpha = options.alpha(elapsed());
      return [...(alpha ? [alpha] : []), ...(options.others?.(elapsed()) ?? []), older];
    };
    const cancelled: number[] = [];
    const summaries: string[] = [];
    const summary = {
      addHeading: () => summary,
      addRaw: (text: string) => {
        summaries.push(text);
        return summary;
      },
      write: async () => {},
    };
    const outputs: Record<string, string> = {};
    const core = {
      summary,
      setOutput: (key: string, value: string) => {
        outputs[key] = value;
      },
    };
    const github = {
      rest: {
        actions: {
          getWorkflowRun: async ({ run_id }: { run_id: number }) => ({
            data: { id: run_id, run_number: 75 },
          }),
          listWorkflowRuns: async ({ workflow_id, ...filters }: Record<string, unknown>) => {
            // GitHub answers at most a page of runs, newest first, and no
            // script here reads a run's pull requests.
            const page = (runs: Run[]) => runs.slice(0, Number(filters.per_page ?? 30));
            expect(filters.exclude_pull_requests).toBe(true);
            if (workflow_id === "main.yml") {
              expect(filters).toMatchObject({ branch: "main", status: "completed" });
              expect(filters.event).toBeUndefined();
              return { data: { workflow_runs: page(options.mains) } };
            }
            // Every release starts by dispatch (INF-3738), so rolling alphas
            // are found by name among every release run.
            expect({ workflow_id, event: filters.event }).toEqual({
              workflow_id: "release.yml",
              event: undefined,
            });
            return { data: { workflow_runs: page(listed()) } };
          },
          cancelWorkflowRun: async ({ run_id }: { run_id: number }) => {
            cancelled.push(run_id);
            return {};
          },
        },
        repos: {
          getBranch: async ({ branch }: { branch: string }) => {
            expect(branch).toBe("main");
            return { data: { commit: { sha: options.head(elapsed()) } } };
          },
        },
      },
    };
    const context = {
      repo: { owner: "example", repo: "project" },
      runId: 41690000001,
      sha: "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    };
    const fakeTimeout = (done: () => void, ms: number) => {
      now += ms;
      done();
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const onMachine = async (script: string | undefined, env: Record<string, string> = {}) => {
      const start = now;
      await new AsyncFunction("core", "github", "context", "setTimeout", "Date", "process", script)(
        core,
        github,
        context,
        fakeTimeout,
        clock,
        { env },
      );
      machine += now - start;
    };
    await onMachine(findStep?.with?.script);
    const needs: Record<string, { result: string; outputs?: Record<string, string> }> = {
      find: { result: "success", outputs },
      wait: { result: "skipped" },
    };
    const legs = workflowValue(wait.jobs.wait.if ?? "", { needs })
      ? joined(outputs.alphas ?? "")
      : [];
    if (legs.length) {
      // GitHub holds the wait jobs while a run in progress holds a group they
      // join; a run still waiting to be put in its group holds none.
      const holding = () =>
        listed().some(
          (run) =>
            run.main !== undefined &&
            run.grouped !== false &&
            ["queued", "in_progress", "waiting"].includes(run.status) &&
            legs.includes(alphaGroup(run.main)),
        );
      while (holding() && elapsed() < 2_000) now += 10_000;
      needs.wait = { result: "success" };
    }
    if (workflowValue(wait.jobs.ended.if ?? "", { needs }))
      await onMachine(wait.jobs.ended.steps[0]?.with?.script, { WAITED: outputs.alphas ?? "" });
    return {
      minutes: elapsed(),
      machine: machine / minute,
      legs,
      cancelled,
      summary: summaries.join("\n"),
      runId: context.runId,
    };
  };
  const previous = (conclusion: string, run_number = 73): Run => ({
    event: "push",
    id: 41680000000 + run_number,
    run_number,
    status: "completed",
    conclusion,
    updated_at: "2026-11-03T17:35:00Z",
  });
  const alphaRun = (status: string, conclusion: string | null = null, grouped = true): Run => ({
    id: 41685700000,
    run_number: 88,
    status,
    conclusion,
    display_title: alphaName(73),
    html_url: "https://github.com/example/project/actions/runs/41685700000",
    main: 73,
    grouped,
  });
  /** The alpha the main check dispatched, listed six seconds after the check ended, cut for `minutes`. */
  const cut =
    (minutes: number, conclusion = "success") =>
    (at: number) =>
      at < 0.1
        ? undefined
        : at < minutes
          ? alphaRun("in_progress")
          : alphaRun("completed", conclusion);

  it("waits while the alpha is cut, on no machine, then gives way to the newer merges queued behind it", async () => {
    const result = await runWait({
      mains: [previous("cancelled", 74), previous("success")],
      alpha: cut(120),
      head: () => "b2c0ffee00000000000000000000000000000000",
    });
    expect(result.legs).toEqual([alphaGroup(73)]);
    // Main's checks start when the cut ends, as the minute's poll let them before.
    expect(result.minutes).toBeGreaterThanOrEqual(120);
    expect(result.minutes).toBeLessThan(121);
    expect(result.machine).toBeLessThan(1);
    expect(result.cancelled).toEqual([result.runId]);
    expect(result.summary).toContain("ended success");
  });

  it("starts the check after the cut when no merge arrived meanwhile, and when the cut failed", async () => {
    for (const conclusion of ["success", "failure"]) {
      const result = await runWait({
        mains: [previous("success")],
        alpha: cut(30, conclusion),
        head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
      });
      expect(result.minutes).toBeGreaterThanOrEqual(30);
      expect(result.minutes).toBeLessThan(31);
      expect(result.machine).toBeLessThan(1);
      expect(result.cancelled).toEqual([]);
      expect(result.summary).toContain(`ended ${conclusion}`);
    }
  });

  it("starts at once when the previous alpha already ended or no main check ran before", async () => {
    const ended = await runWait({
      mains: [previous("failure")],
      alpha: () => alphaRun("completed", "success"),
      head: () => "b2c0ffee00000000000000000000000000000000",
    });
    expect(ended.legs).toEqual([]);
    expect(ended.minutes).toBeLessThan(0.5);
    expect(ended.cancelled).toEqual([]);
    const first = await runWait({
      mains: [previous("cancelled")],
      alpha: () => undefined,
      head: () => "b2c0ffee00000000000000000000000000000000",
    });
    expect(first.legs).toEqual([]);
    expect(first.minutes).toBeLessThan(0.5);
    // INF-3738: a failed main check dispatches no alpha, so nothing is
    // waited for, where a completion trigger once started one that skipped.
    const failed = await runWait({
      mains: [previous("failure")],
      alpha: () => undefined,
      head: () => "b2c0ffee00000000000000000000000000000000",
    });
    expect(failed.legs).toEqual([]);
    expect(failed.minutes).toBeLessThan(0.5);
  });

  /**
   * INF-2780, the captain: "i thought we made it so that while an alpha is
   * being cut, we don't start another main check - why do we still seem to
   * have multiple in parallel?" Main run 152 started while alpha.156, cut from
   * main run 148, was re-run after its first attempt failed, because the wait
   * read only the alpha of main run 151, which ended at once.
   */
  it("waits while any alpha is cut, including an older one re-run after it ended", async () => {
    const older = (status: string, conclusion: string | null = null): Run => ({
      id: 42130788825,
      run_number: 160,
      status,
      conclusion,
      display_title: alphaName(70),
      html_url: "https://github.com/example/project/actions/runs/42130788825",
      main: 70,
    });
    const result = await runWait({
      mains: [previous("success")],
      alpha: () => alphaRun("completed", "skipped"),
      // A re-run lists the run in progress again under its own id.
      others: (at) => [at < 45 ? older("in_progress") : older("completed", "success")],
      head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    });
    expect(result.legs).toEqual([alphaGroup(70)]);
    expect(result.minutes).toBeGreaterThanOrEqual(45);
    expect(result.machine).toBeLessThan(1);
    expect(result.cancelled).toEqual([]);
    // With no earlier main check that ran, an alpha in flight still holds it.
    const first = await runWait({
      mains: [previous("cancelled")],
      alpha: () => undefined,
      others: (at) => [at < 20 ? older("queued") : older("completed", "failure")],
      head: () => "b2c0ffee00000000000000000000000000000000",
    });
    expect(first.minutes).toBeGreaterThanOrEqual(20);
    expect(first.machine).toBeLessThan(1);
    expect(first.cancelled).toEqual([first.runId]);
  });

  it("joins an alpha's group only once GitHub has put the alpha in it", async () => {
    const result = await runWait({
      mains: [previous("success")],
      // Listed at once, but waiting half a minute for its group.
      alpha: (at) =>
        at < 0.5
          ? alphaRun("pending")
          : at < 60
            ? alphaRun("in_progress")
            : alphaRun("completed", "success"),
      head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    });
    expect(result.legs).toEqual([alphaGroup(73)]);
    expect(result.minutes).toBeGreaterThanOrEqual(60);
    expect(result.machine).toBeGreaterThanOrEqual(0.4);
    expect(result.machine).toBeLessThan(1);
  });

  it("waits on no machine for as long as a cut runs, past a job's own limit", async () => {
    const result = await runWait({
      mains: [previous("success")],
      alpha: cut(400),
      head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    });
    expect(result.minutes).toBeGreaterThanOrEqual(400);
    expect(result.machine).toBeLessThan(1);
    expect(result.summary).toContain("ended success");
  });

  it("stops waiting for an alpha run GitHub never started, and polls as before for one outside its group", async () => {
    const never = await runWait({
      mains: [previous("success")],
      alpha: () => undefined,
      head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    });
    expect(never.legs).toEqual([]);
    expect(never.minutes).toBeGreaterThanOrEqual(10);
    expect(never.minutes).toBeLessThan(11);
    expect(never.cancelled).toEqual([]);
    // A run from before the groups holds none: the ended job polls for it,
    // and starts the check before a job's own limit.
    const ungrouped = await runWait({
      mains: [previous("success")],
      alpha: (at) => (at < 0.1 ? undefined : alphaRun("queued", null, false)),
      head: () => "9d6f4a248f3b1c1e1c2b8c4a6f1d0e2a3b4c5d6e",
    });
    expect(ungrouped.legs).toEqual([alphaGroup(73)]);
    expect(ungrouped.minutes).toBeGreaterThan(340);
    expect(ungrouped.minutes).toBeLessThan(360);
    expect(ungrouped.summary).toContain("had not ended");
  });

  /**
   * Main run 605 failed in seconds when GitHub answered the find step's list
   * of main's runs with a server error, "502 Server Error", which GitHub
   * sends when a request takes it more than ten seconds. github-script asks
   * again after such an answer only when its `retries` input is set, and
   * never for the status codes its `retry-exempt-status-codes` input names.
   */
  it("asks GitHub again after a server error in every step that reads or cancels a run", () => {
    const steps = [...wait.jobs.find.steps, ...wait.jobs.ended.steps].filter((step) =>
      step.uses?.startsWith("actions/github-script@"),
    );
    expect(steps.map((step) => step.name)).toEqual([
      pauseStep?.name,
      findStep?.name,
      wait.jobs.ended.steps[0]?.name,
    ]);
    for (const step of steps) {
      expect(step.with?.retries, step.name).toBeGreaterThan(0);
      const exempt = (step.with?.["retry-exempt-status-codes"] ?? "").split(",").map(Number);
      expect(
        exempt.filter((status) => status >= 500),
        step.name,
      ).toEqual([]);
    }
  });
});
