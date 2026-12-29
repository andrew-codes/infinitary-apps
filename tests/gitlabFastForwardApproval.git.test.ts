/**
 * On GitLab, a project whose squash setting is "Do not allow" gets a merge
 * without squash from the app (`changeMergeWay`), and under the project's
 * fast-forward merge method that merge moves the default branch straight to
 * the merge request's head, writing no commit of its own. A project file
 * change in an earlier commit of that merge request takes effect at the next
 * read, as a change the app merged does (docs/project-files.md, "Which text
 * runs"), and one someone pushed straight to the default branch before the
 * merge still waits for Apply.
 *
 * Real git for the project's folder and GitLab's fast-forward, the real
 * GitLab forge answered through its own `fetch` in the shape GitLab's merge
 * answers (a merged merge request naming neither a merge commit nor a squash
 * commit, as a public project that merges by fast-forward reads), the facts
 * a settle records for the merge (`mergeResult`), the task record's change
 * receipts and the real reader of a repository's settings file, as the home
 * wires them. One bounded check: every merge request of one or two commits,
 * each changing the settings file, another file or nothing (an empty commit,
 * which a fast-forward keeps), with at least one changing the settings file;
 * merged onto a default branch left as it was, or moved by a teammate's
 * unrelated commit or settings change and the merge request rebased onto it,
 * as a fast-forward needs; with GitLab's answer naming the diff version it
 * merged, or naming none.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RepoView } from "@shared/repos";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitLabForge } from "../src/core/forge/providers/gitlab/gitlabForge";
import { Scheduler } from "../src/core/orchestrator/scheduler";
import { captainMergeCommits } from "../src/core/projectFiles/captainMerges";
import { ProjectFileRules } from "../src/core/projectFiles/projectFileRules";
import { ChangeStore } from "../src/core/storage/changeStore";
import { ScheduleStore } from "../src/core/storage/scheduleStore";
import { seedTask } from "../src/core/tasks/seedTask";
import { TaskService } from "../src/core/tasks/taskService";
import { RepoRegistry } from "../src/core/workspace/repoRegistry";
import { seedProject } from "../src/core/workspace/seedProject";
import { freshDatabase } from "./helpers/database";
import { scratchDir } from "./helpers/scratchDirs";
import { seedDelivery } from "./helpers/taskDelivery";

vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const SETTINGS = ".infinitary/settings.json";
const BASE_SCOPE = "The harbour tide tables.";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const HOST = "gitlab.com";
const MERGE = `/api/v4/projects/${encodeURIComponent("acme/harbour")}/merge_requests/23/merge`;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function git(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();
}

/**
 * The settings file with its scope two lines from its rigor, so a merge
 * request that changes one rebases without a conflict onto a teammate's
 * push that changes the other.
 */
function settingsFile(scope: string, rigor: string): string {
  return `{\n  "scope": ${JSON.stringify(scope)},\n\n\n  "rigor": ${JSON.stringify(rigor)}\n}\n`;
}

let template: string | undefined;

/** The project's folder on main, its first commit holding the settings file; made once, copied per case. */
function project(): string {
  if (!template) {
    template = scratchDir("infinitary-gitlab-ff-template-");
    git(template, "init", "--initial-branch=main");
    git(template, "config", "maintenance.auto", "false");
    mkdirSync(join(template, ".infinitary"));
    writeFileSync(join(template, SETTINGS), settingsFile(BASE_SCOPE, "quick"));
    git(template, "add", "-A");
    git(template, "commit", "-m", "init");
  }
  const dir = scratchDir("infinitary-gitlab-ff-");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(template, dir, { recursive: true });
  return dir;
}

/**
 * The registry, task record and reader over one project folder, its first
 * read's waiting settings applied, as the captain's Apply leaves them.
 */
async function world(dir: string) {
  const db = freshDatabase();
  cleanups.push(() => db.close());
  const registry = new RepoRegistry(db, scratchDir("infinitary-fleet-"));
  seedProject(db, {
    id: "harbour",
    name: "harbour",
    path: dir,
    setupKind: "clone",
    key: "HAR",
    origin: `https://${HOST}/acme/harbour.git`,
  });
  const tasks = new TaskService({ db, strict: true, now: () => NOW });
  const changes = new ChangeStore(db);
  const reader = new ProjectFileRules({
    scheduler: new Scheduler({
      store: new ScheduleStore(db),
      notify: () => null,
      broadcastEvent: () => {},
      now: () => NOW,
    }),
    repositories: () => [{ id: "harbour", name: "harbour", path: dir }],
    projectOf: (repoId) => registry.projectOf(repoId),
    head: async (folder) => git(folder, "rev-parse", "main"),
    captainMerges: (repoId) => captainMergeCommits(changes.list(), repoId),
    notify: () => {},
    now: () => NOW,
    zone: () => "America/Los_Angeles",
    settings: {
      applied: (repoId) => registry.fileSettings(repoId),
      apply: (repoId, commit, settings) => {
        registry.applyFileSettings(repoId, commit, settings);
      },
      wait: (repoId, pending) => registry.waitFileSettings(repoId, pending),
    },
  });
  await reader.read("harbour", { fetch: false });
  await reader.applySettings("harbour", git(dir, "rev-parse", "main"));
  const view = () => registry.get("harbour") as RepoView;
  expect(view().scope).toBe(BASE_SCOPE);
  expect(view().fileSettings?.pending).toBeUndefined();
  return { tasks, view, read: () => reader.read("harbour", { fetch: false }) };
}

/** A merge request's commit kind: a new scope in the settings file, another file, or nothing at all. */
type Kind = "settings" | "other" | "empty";
const KINDS: readonly Kind[] = ["settings", "other", "empty"];

/** Every merge request of one or two commits with at least one changing the settings file. */
function shapes(): Kind[][] {
  const all: Kind[][] = KINDS.map((kind) => [kind]);
  for (const first of KINDS) for (const second of KINDS) all.push([first, second]);
  return all.filter((shape) => shape.includes("settings"));
}

const MAIN = ["left", "moved", "moved-settings"] as const;
type Main = (typeof MAIN)[number];

/** The real GitLab forge, its every request answered by `answer`, 404 otherwise. */
function gitlab(answer: (method: string, path: string) => unknown) {
  return new GitLabForge(
    { kind: "gitlab", host: HOST, owner: "acme", name: "harbour", dir: "/r" },
    {
      token: async () => "glpat-disposable-test-key",
      apiBaseUrl: `https://${HOST}/api/v4`,
      fetch: async (input, init) => {
        const json = answer(init?.method ?? "GET", new URL(String(input)).pathname);
        return json === undefined
          ? Response.json({ message: "404 Not Found" }, { status: 404 })
          : Response.json(json);
      },
    },
  );
}

describe("a GitLab fast-forward merge's project file changes", () => {
  it("take effect at the next read when the merge landed every commit that changed the file, over every merge request of up to two commits", {
    timeout: 55_000,
  }, async () => {
    const all = shapes();
    expect(all).toHaveLength(1 + 5);
    // Every case runs, and each wrong one is named, so a failure shows the whole pattern.
    const wrong: string[] = [];
    let cases = 0;
    for (const shape of all)
      for (const main of MAIN)
        for (const version of ["named", "not named"] as const) {
          const name = `${shape.join(", ")}; main ${main}; version ${version}`;
          const dir = project();
          const { tasks, view, read } = await world(dir);
          seedTask(tasks, {
            id: "tides",
            title: "Chart the tides",
            status: "idle",
            repoId: "harbour",
            branch: "inf/tides",
          });
          git(dir, "checkout", "-q", "-b", "inf/tides");
          let scope = BASE_SCOPE;
          for (const [i, kind] of shape.entries()) {
            if (kind === "settings") {
              scope = `The harbour tide tables, revision ${i}.`;
              writeFileSync(join(dir, SETTINGS), settingsFile(scope, "quick"));
            } else if (kind === "other") writeFileSync(join(dir, "notes.txt"), `note ${i}\n`);
            git(dir, "add", "-A");
            git(dir, "commit", "-q", "--allow-empty", "-m", `${kind} ${i}`);
          }
          git(dir, "checkout", "-q", "main");
          const teammate: Record<Main, () => void> = {
            left: () => {},
            moved: () => {
              writeFileSync(join(dir, "teammate.txt"), "a teammate's note\n");
              git(dir, "add", "-A");
              git(dir, "commit", "-q", "-m", "a teammate's note");
            },
            "moved-settings": () => {
              writeFileSync(join(dir, SETTINGS), settingsFile(BASE_SCOPE, "reviewed"));
              git(dir, "add", "-A");
              git(dir, "commit", "-q", "-m", "a teammate's settings");
            },
          };
          teammate[main]();
          // A fast-forward needs the merge request on top of main: rebased, as
          // GitLab's Rebase does, keeping a commit that was empty to begin with.
          if (main !== "left") git(dir, "rebase", "-q", "--keep-empty", "main", "inf/tides");
          const own = git(dir, "rev-list", "--reverse", "main..inf/tides").split("\n");
          const head = git(dir, "rev-parse", "inf/tides");
          // GitLab makes the merge request's diff version when its head is pushed.
          const start = git(dir, "rev-parse", "main");
          git(dir, "checkout", "-q", "main");
          seedDelivery(tasks, "tides", {
            mode: "direct-pr",
            prNumber: 23,
            prUrl: `https://${HOST}/acme/harbour/-/merge_requests/23`,
            changeLabel: "!23",
            headSha: head,
            ci: "green",
            ciAt: NOW,
          });

          const forge = gitlab((method, path) => {
            if (method !== "PUT" || path !== MERGE) return undefined;
            git(dir, "merge", "-q", "--ff-only", head);
            // GitLab's answer to a fast-forward merge without squash, as its merge API documents the fields.
            return {
              iid: 23,
              project_id: 7,
              source_branch: "inf/tides",
              target_branch: "main",
              title: "Chart the tides",
              web_url: `https://${HOST}/acme/harbour/-/merge_requests/23`,
              state: "merged",
              sha: head,
              squash: false,
              merge_commit_sha: null,
              squash_commit_sha: null,
              diff_refs:
                version === "named" ? { base_sha: start, head_sha: head, start_sha: start } : null,
            };
          });
          const answer = await forge.putIn(
            { number: 23, url: null, branch: "inf/tides", headSha: head, title: "Chart the tides" },
            head,
            "merge",
          );
          expect(git(dir, "rev-parse", "main")).toBe(head);
          tasks.close("tides", {
            status: "done",
            reason: "merged",
            actor: "captain",
            delivery: { landedMode: "pr", mergeResult: { head, ...answer } },
          });
          await read();

          // The commits that changed the file since the applied one: the
          // merge request's own, and a teammate's settings change. Without
          // the version GitLab merged, only the merge's head is known to be
          // the app's.
          const touched = shape.flatMap((kind, i) => (kind === "settings" ? [own[i]] : []));
          const counted = version === "named" ? own : [head];
          const applies =
            main !== "moved-settings" &&
            touched.every((commit) => counted.includes(commit as string));
          const expected = `${applies ? scope : BASE_SCOPE} / ${applies ? "nothing waits" : `waits at ${head}`}`;
          const pending = view().fileSettings?.pending?.commit;
          const seen = `${view().scope} / ${pending ? `waits at ${pending}` : "nothing waits"}`;
          if (seen !== expected) wrong.push(`${name}: ${seen}, not ${expected}`);
          for (const cleanup of cleanups.splice(0)) cleanup();
          cases++;
        }
    expect(wrong).toEqual([]);
    expect(cases).toBe(6 * 3 * 2);
  });
});
