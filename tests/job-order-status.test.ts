import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { standIn } from "../scripts/generate-job-order.ts";
import { SCRIPTS } from "../scripts/job-order-status.ts";
import { read } from "./helpers/releaseWorkflows";
import { statusProject, statusStep } from "./helpers/statusProject";

vi.setConfig({ testTimeout: 20_000 });

/**
 * INF-20199's approved fix 1, "the check runs once for each new job order, and
 * later versions of that change reuse the pass", which keeps the captain's
 * pick on INF-17854 that every new job order runs once before it merges.
 */
describe("which versions run the stand-ins (scripts/job-order-status.ts)", () => {
  const CI = ".github/workflows/ci.yml";
  const RELEASE = ".github/workflows/release-job-order.generated.yml";
  const ci = read(CI);

  /** `text` with `find` swapped for `replace`; a fixture that no longer holds it fails here. */
  const swapped = (text: string, find: string | RegExp, replace: string) => {
    const next = text.replace(find, () => replace);
    if (next === text) throw new Error(`the fixture no longer holds ${find}`);
    return next;
  };
  /** The release's stand-in once release.yml is edited, as the generator writes it. */
  const regenerated = (find: string | RegExp, replace: string) => () =>
    standIn("release.yml", swapped(read(".github/workflows/release.yml"), find, replace));
  const longer = (text: string) => `${text}\n// more\n`;

  /** An edit of each kind, and whether it changes what the check reads. */
  const EDITS = {
    "a need": {
      file: RELEASE,
      edit: regenerated("needs: [resolve, zip]", "needs: [resolve, notes, zip]"),
      runs: true,
    },
    "a condition": {
      file: RELEASE,
      edit: regenerated("needs.share-page.result == 'success' && ", ""),
      runs: true,
    },
    "an output": {
      file: RELEASE,
      edit: regenerated(/^ {6}dry_run: .*\n/m, ""),
      runs: true,
    },
    "the generator": { file: "scripts/generate-job-order.ts", edit: longer, runs: true },
    "the checker": { file: "scripts/check-job-order.ts", edit: longer, runs: true },
    "a file the checker imports": { file: "scripts/github-errors.ts", edit: longer, runs: true },
    "a kind's list": {
      file: CI,
      edit: (text: string) => swapped(text, "resolve notes play linux", "resolve notes linux"),
      runs: true,
    },
    "a kind's outputs": {
      file: CI,
      edit: (text: string) => swapped(text, '"channel": "stable"', '"channel": "beta"'),
      runs: true,
    },
    "the step that starts them": {
      file: CI,
      edit: (text: string) =>
        swapped(text, "run: node scripts/job-order-status.ts", "run: node scripts/none.ts"),
      runs: true,
    },
    "another part of ci.yml": {
      file: CI,
      edit: (text: string) =>
        swapped(text, "GIT_HTTP_LOW_SPEED_TIME: 60", "GIT_HTTP_LOW_SPEED_TIME: 90"),
      runs: false,
    },
    "app code": { file: "src/core/meter.ts", edit: longer, runs: false },
  };
  type Kind = keyof typeof EDITS;
  const KINDS = Object.keys(EDITS) as Kind[];
  const RUNS = "run=true\n";

  type Project = ReturnType<typeof statusProject>;
  const apply = (project: Project, kind: Kind) => {
    const { file, edit } = EDITS[kind];
    return project.write({ [file]: edit(readFileSync(join(project.dir, file), "utf8")) });
  };
  /** A project whose branch holds `first`, at `version`. */
  const branch = (first: Kind) => {
    const project = statusProject(
      SCRIPTS.map((script) => script.replace(/^scripts\//, "")),
      {
        [CI]: ci,
        [RELEASE]: read(RELEASE),
        "src/core/meter.ts": "export const reading = 1;\n",
      },
    );
    project.git("checkout", "-q", "-b", "inf/meter");
    return { ...project, version: apply(project, first) };
  };

  type EarlierRun = {
    sha: string;
    event?: string;
    conclusion?: string | null;
    /** How the run's last job order job ended. */
    order?: string;
    /** Jobs GitHub lists before it. */
    before?: number;
  };
  /** The step's outputs at the checked-out version, on a GitHub holding `earlier`, newest first. */
  const outputs = async (project: Project, earlier: EarlierRun[] = [], event = "push") => {
    const answer = (url: string) => {
      const at = new URL(url, "http://github.test");
      if (at.pathname === "/repos/meter/app/actions/workflows/ci.yml/runs")
        return {
          workflow_runs:
            at.searchParams.get("branch") === "inf/meter"
              ? earlier.map(({ sha, event: by = "push", conclusion = "success" }, id) => ({
                  id,
                  head_sha: sha,
                  event: by,
                  conclusion,
                  html_url: `https://github.test/runs/${id}`,
                }))
              : [],
        };
      const id = /^\/repos\/meter\/app\/actions\/runs\/(\d+)\/jobs$/.exec(at.pathname)?.[1];
      const run = id === undefined ? undefined : earlier[Number(id)];
      if (!run) return undefined;
      const jobs = [
        ...Array.from({ length: run.before ?? 0 }, (_, index) => ({
          name: `Branch push · Stand-in ${index}`,
          conclusion: "success",
        })),
        { name: "Branch push · Job order (Linux)", conclusion: run.order ?? "success" },
      ];
      const page = Number(at.searchParams.get("page"));
      return { jobs: jobs.slice((page - 1) * 100, page * 100) };
    };
    const ran = await statusStep(
      project,
      "job-order-status.ts",
      ["--base", project.git("merge-base", "main", "HEAD")],
      { answer },
      { GITHUB_EVENT_NAME: event },
    );
    expect(ran.code).toBe(0);
    return ran.outputs;
  };

  it("starts them for exactly the edits that change what the check reads", async () => {
    for (const kind of KINDS)
      expect(await outputs(branch(kind)), kind).toBe(EDITS[kind].runs ? RUNS : "");
  });

  it("keeps a pass at a later version only when that version changed nothing the check reads", async () => {
    for (const later of KINDS) {
      const project = branch("a need");
      if (later === "a need") project.write({ "docs/meter.md": "# Meter\n" });
      else if (later === "a condition" || later === "an output")
        project.write({ [RELEASE]: EDITS[later].edit() });
      else apply(project, later);
      const runs = later !== "a need" && EDITS[later].runs;
      expect(await outputs(project, [{ sha: project.version }]), later).toBe(runs ? RUNS : "");
    }
  });

  it("reads a pass from the run that made it, past runs that kept it and a long list of jobs", async () => {
    const project = branch("a need");
    const kept = apply(project, "app code");
    project.write({ "docs/meter.md": "# Meter\n" });
    expect(
      await outputs(project, [
        { sha: kept, order: "skipped" },
        { sha: project.version, before: 119 },
      ]),
    ).toBe("");
  });

  it("runs them again when no earlier pass can be read", async () => {
    const project = branch("a need");
    const passed = { sha: project.version };
    apply(project, "app code");
    for (const [label, earlier, event] of [
      ["no earlier run", [], "push"],
      ["a failed run", [{ ...passed, conclusion: "failure", order: "failure" }], "push"],
      ["a cancelled run", [{ ...passed, conclusion: "cancelled", order: "cancelled" }], "push"],
      [
        "a version GitHub no longer serves",
        [{ sha: "6073f484509752eb55ee1b1c85c38b82b4909cc3" }],
        "push",
      ],
      ["a pull request, whose version no run names", [passed], "pull_request"],
    ] as const)
      expect(await outputs(project, [...earlier], event), label).toBe(RUNS);
    // GitHub answers 404 for every read.
    const unread = await statusStep(
      project,
      "job-order-status.ts",
      ["--base", "main"],
      { answer: () => undefined },
      { GITHUB_EVENT_NAME: "push" },
    );
    expect(unread).toMatchObject({ code: 0, outputs: RUNS });
  });

  it("runs them again after a rebase onto main's newer job order", async () => {
    for (const [mains, runs] of [
      ["app code", false],
      ["a need", true],
    ] as const) {
      const project = branch("a kind's list");
      project.git("checkout", "-q", "main");
      apply(project, mains);
      project.git("checkout", "-q", "inf/meter");
      project.git("rebase", "-q", "main");
      expect(await outputs(project, [{ sha: project.version }]), mains).toBe(runs ? RUNS : "");
    }
  });
});
