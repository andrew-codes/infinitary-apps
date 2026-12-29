import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  listed,
  PACKAGE_FILES,
  STATUS,
  withoutMacSections,
} from "../scripts/linux-package-status.ts";
import {
  loadYamlFile,
  read,
  root,
  type WorkflowStep,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { statusProject, statusStep } from "./helpers/statusProject";

/**
 * INF-17854's answer, prevention 2, the captain's "Package check enforced":
 * INF-16590 changed how the Linux package checks install, asked for no run,
 * and its first real run was an alpha. A change to how the packages are made
 * or checked now holds until linux-packages.yml passed at its version
 * (docs/testing/linux-package-status.md), and ordinary app code and
 * electron-builder.yml's Mac sections never ask.
 */

vi.setConfig({ testTimeout: 120_000 });

const SCRIPTS = ["change-status.ts", "linux-package-status.ts"];
const BUILDER = read("electron-builder.yml");

/** `text` with `find` swapped for `replace`; a fixture that no longer holds it fails here. */
function swapped(text: string, find: RegExp, replace: (found: string) => string): string {
  if (!find.test(text)) throw new Error(`the fixture no longer holds ${find}`);
  return text.replace(find, replace);
}

/**
 * Each kind of edit a change can make, applied on top of the file as it stands,
 * and whether it edits how the packages are made or checked.
 */
const EDITS = {
  "app code": {
    file: "src/core/meter.ts",
    edit: (text: string) => `${text}export const more = 1;\n`,
    asks: false,
  },
  "the Mac section": {
    file: "electron-builder.yml",
    edit: (text: string) => swapped(text, /minimumSystemVersion: "[\d.]+/, (found) => `${found}.1`),
    asks: false,
  },
  "the disk image section": {
    file: "electron-builder.yml",
    edit: (text: string) => swapped(text, /iconSize: \d+/, (found) => `${found}1`),
    asks: false,
  },
  "a shared packaging line": {
    file: "electron-builder.yml",
    edit: (text: string) => swapped(text, /artifactName: .*/, (found) => `${found}.signed`),
    asks: true,
  },
  "a package check": {
    file: "tests/installed/installed-package.spec.ts",
    edit: (text: string) => `${text}// another check\n`,
    asks: true,
  },
} as const;
type Kind = keyof typeof EDITS;
const KINDS = Object.keys(EDITS) as Kind[];

/** Commit one edit of `kind` on the project's checked-out version. */
function apply(project: ReturnType<typeof statusProject>, kind: Kind): string {
  const { file, edit } = EDITS[kind];
  return project.write({ [file]: edit(readFileSync(join(project.dir, file), "utf8")) });
}

/** A project whose branch holds `first`, and whose earlier version a request may have passed. */
function branch(first: Kind) {
  const project = statusProject(SCRIPTS, {
    "electron-builder.yml": BUILDER,
    "src/core/meter.ts": "export const reading = 1;\n",
    "tests/installed/installed-package.spec.ts": "// the check\n",
    "packaging/linux/nix/package.nix.in": "{ }\n",
  });
  project.git("checkout", "-q", "-b", "inf/meter");
  const version = apply(project, first);
  return { ...project, version };
}

async function held(project: ReturnType<typeof branch>, proved?: string) {
  const ran = await statusStep(
    project,
    "linux-package-status.ts",
    ["--base", project.git("merge-base", "main", "HEAD")],
    { context: STATUS, proved, workflow: "linux-packages.yml" },
  );
  expect(ran.code).toBe(0);
  return ran;
}

describe("the Linux package status (scripts/linux-package-status.ts)", () => {
  it("holds exactly the changes that edit how the packages are made or checked, naming the request", async () => {
    for (const kind of KINDS) {
      const project = branch(kind);
      const { outputs, posted } = await held(project);
      expect(posted, kind).toEqual([]);
      const file = EDITS[kind].file;
      expect(outputs, kind).toBe(
        EDITS[kind].asks
          ? `packages=Request linux-packages.yml on this branch: the change edits ${file}\npackages-head=${project.version}\n`
          : "",
      );
    }
  });

  // Every pair of a passed edit and a later one, a version moved on in each way.
  it("keeps an earlier pass at a later version only when that version changed no packaging file", async () => {
    for (const first of KINDS.filter((kind) => EDITS[kind].asks)) {
      for (const later of KINDS) {
        const project = branch(first);
        const passed = project.version;
        const head = apply(project, later);
        const { outputs, posted } = await held(project, passed);
        const label = `${first}, then ${later}`;
        if (EDITS[later].asks) {
          expect(posted, label).toEqual([]);
          expect(outputs, label).toContain(`packages-head=${head}\n`);
        } else {
          expect(outputs, label).toBe("");
          expect(posted, label).toEqual([
            {
              sha: head,
              state: "success",
              context: STATUS,
              description: `Linux packages passed at ${passed.slice(0, 7)}; nothing that makes them changed since`,
              target_url: "https://github.test/runs/7",
            },
          ]);
        }
      }
    }
  });

  it("asks again after a rebase onto main's newer packaging, and keeps the pass across other main work", async () => {
    for (const [mains, asks] of [
      [{ "docs/meter.md": "# Meter\n" }, false],
      [{ "packaging/linux/nix/package.nix.in": "{ newer = true; }\n" }, true],
    ] as const) {
      const project = branch("a package check");
      const passed = project.version;
      project.git("checkout", "-q", "main");
      project.write({ ...mains });
      project.git("checkout", "-q", "inf/meter");
      project.git("rebase", "-q", "main");
      const { outputs, posted } = await held(project, passed);
      expect(outputs !== "").toBe(asks);
      expect(posted.map((status) => status.state)).toEqual(asks ? [] : ["success"]);
    }
  });

  // A listed file that is renamed would otherwise stop asking without a word.
  it("lists only paths the project holds", () => {
    expect(PACKAGE_FILES.filter((entry) => !existsSync(join(root, entry)))).toEqual([]);
  });

  it("reads a file under a listed folder as listed, and a neighbour with the same start as not", () => {
    expect(listed("packaging/linux/aur/PKGBUILD.in")).toBe(true);
    expect(listed("packaging/linux-notes.md")).toBe(false);
  });

  it("drops the mac and dmg sections of electron-builder.yml and nothing else", () => {
    const kept = withoutMacSections(BUILDER);
    for (const shared of [
      "appId:",
      "asarUnpack:",
      "electronFuses:",
      "extraResources:",
      "publish: null",
    ])
      expect(kept).toContain(shared);
    for (const mac of ["minimumSystemVersion", "x64ArchFiles", "dmg-background.png"])
      expect(kept).not.toContain(mac);
  });
});

describe("the Linux package status's jobs (ci.yml, linux-packages.yml)", () => {
  type Job = {
    if?: string;
    needs?: string[];
    permissions?: Record<string, string>;
    steps: WorkflowStep[];
  };
  const jobs = (file: string) => (loadYamlFile(file) as { jobs: Record<string, Job> }).jobs;
  const ci = jobs(".github/workflows/ci.yml");
  const running = { success: false, failure: false, always: true, cancelled: false };

  it("reads the change in journeys-list, a held batch's fix included", () => {
    const step = ci["journeys-list"]?.steps.find((each) => each.id === "packages");
    expect(step?.run).toBe('node scripts/linux-package-status.ts --base "$CHANGE_BASE"');
    expect(step?.if).toBeUndefined();
  });

  it("holds the branch only once its other checks passed", () => {
    const hold = ci["hold-for-packages"];
    const holds = (packages: string, build: string) =>
      workflowValue(
        hold?.if ?? "",
        {
          needs: {
            "journeys-list": { result: "success", outputs: { packages } },
            build: { result: build },
          },
        },
        running,
      );
    expect(holds("Request linux-packages.yml", "success")).toBe(true);
    expect(holds("", "success")).toBe(false);
    expect(holds("Request linux-packages.yml", "failure")).toBe(false);
    expect(hold?.needs).toEqual(ci["hold-for-journeys"]?.needs);
    expect(hold?.permissions).toEqual({ statuses: "write" });
  });

  it("marks a version passed only for a request whose every check passed on the version it ran on", () => {
    const mark = jobs(".github/workflows/linux-packages.yml")["mark-the-change-proved"];
    const asked = "6073f484509752eb55ee1b1c85c38b82b4909cc3";
    const marks = (over: { workflow?: string; check?: string; commit?: string } = {}) => {
      const built = { result: "success", outputs: { commit: over.commit ?? asked } };
      return workflowValue(
        mark?.if ?? "",
        {
          github: {
            event_name: "workflow_dispatch",
            workflow: over.workflow ?? "linux-packages",
            sha: asked,
          },
          needs: {
            build: built,
            check: { result: "success" },
            "build-arm64": built,
            "check-arm64": { result: over.check ?? "success" },
          },
        },
        running,
      );
    };
    expect(marks()).toBe(true);
    // A release calls the workflow, and marks no version.
    expect(marks({ workflow: "release" })).toBe(false);
    expect(marks({ check: "failure" })).toBe(false);
    // A request that named another ref packaged another version.
    expect(marks({ commit: "548b360b43fb7e9e633f70622fd63251e6e9aa3c" })).toBe(false);
    expect(mark?.needs).toEqual(["build", "check", "build-arm64", "check-arm64"]);
  });
});
