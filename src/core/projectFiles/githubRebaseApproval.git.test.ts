/**
 * On GitHub, a project that allows a rebase merge and not a squash gets a
 * rebase merge from the app (`changeMergeWay`), which writes each of the pull
 * request's commits again onto the default branch. A project file change in
 * an earlier commit of that pull request takes effect at the next read, as a
 * change the app merged does (INF-15112; docs/project-files.md, "Which text
 * runs"), and one someone pushed straight to the default branch before the
 * merge still waits for Apply.
 *
 * Real git for the project's folder and the commits GitHub's rebase merge
 * writes, the real GitHub forge against GitHub's API on a local port
 * (`tests/helpers/githubForgeStub.ts`), the facts a settle records for the
 * merge (`mergeResult`), the task record's change receipts and the real
 * reader of a repository's settings file, as the home wires them. One
 * bounded check: every pull request of one or two commits, each changing
 * the settings file, another file or nothing (an empty commit, which
 * GitHub's rebase merge drops), with at least one changing the settings
 * file; merged onto a default branch left as it was, moved by a teammate's
 * unrelated commit, or moved by a teammate's settings change; with GitHub's
 * activity listing the merge, or answering 404 as a GitHub without that
 * listing does.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RepoView } from "@shared/repos";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { stub } from "../../../tests/helpers/githubForgeStub";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { Scheduler } from "../orchestrator/scheduler";
import { ChangeStore } from "../storage/changeStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { rewrittenRange } from "../workspace/landedRange";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { captainMergeCommits } from "./captainMerges";
import { ProjectFileRules } from "./projectFileRules";
import { commitsLanded } from "./readFolder";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const SETTINGS = ".infinitary/settings.json";
const BASE_SCOPE = "The harbour tide tables.";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const MERGE_ASYNC = "/repos/octo/meter/pulls/23/merge-async";
const ACTIVITY = "/repos/octo/meter/activity";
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
 * The settings file with its scope two lines from its rigor, so a pull
 * request that changes one and a teammate's push that changes the other
 * rebase without a conflict.
 */
function settingsFile(scope: string, rigor: string): string {
  return `{\n  "scope": ${JSON.stringify(scope)},\n\n\n  "rigor": ${JSON.stringify(rigor)}\n}\n`;
}

let template: string | undefined;

/** The project's folder on main, its first commit holding the settings file; made once, copied per case. */
function project(): string {
  if (!template) {
    template = scratchDir("infinitary-github-rebase-template-");
    git(template, "init", "--initial-branch=main");
    git(template, "config", "maintenance.auto", "false");
    mkdirSync(join(template, ".infinitary"));
    writeFileSync(join(template, SETTINGS), settingsFile(BASE_SCOPE, "quick"));
    git(template, "add", "-A");
    git(template, "commit", "-m", "init");
  }
  const dir = scratchDir("infinitary-github-rebase-");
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
    origin: "https://github.com/octo/meter.git",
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

/** A pull request's commit kind: a new scope in the settings file, another file, or nothing at all. */
type Kind = "settings" | "other" | "empty";
const KINDS: readonly Kind[] = ["settings", "other", "empty"];

/** Every pull request of one or two commits with at least one changing the settings file. */
function shapes(): Kind[][] {
  const all: Kind[][] = KINDS.map((kind) => [kind]);
  for (const first of KINDS) for (const second of KINDS) all.push([first, second]);
  return all.filter((shape) => shape.includes("settings"));
}

const MAIN = ["left", "moved", "moved-settings"] as const;
type Main = (typeof MAIN)[number];

/**
 * GitHub's rebase merge, done the way its documentation describes: each of
 * the pull request's commits, oldest first, written again onto the default
 * branch, a commit that was empty to begin with dropped. Answers the commit
 * written for each, undefined for one dropped.
 */
function rebaseMerge(dir: string, commits: readonly string[]): (string | undefined)[] {
  git(dir, "checkout", "-q", "main");
  return commits.map((commit) => {
    if (git(dir, "rev-parse", `${commit}^{tree}`) === git(dir, "rev-parse", `${commit}^^{tree}`))
      return undefined;
    git(dir, "cherry-pick", commit);
    return git(dir, "rev-parse", "HEAD");
  });
}

describe("a GitHub rebase merge's project file changes", () => {
  // The approved merge-outcome rule excludes adjacent pushes, even with a matching subject.
  it("counts only the matching suffix ending at the reported merge", async () => {
    const dir = project();
    const base = git(dir, "rev-parse", "HEAD");
    git(dir, "checkout", "-qb", "inf/tides");
    function commit(scope: string) {
      writeFileSync(join(dir, SETTINGS), settingsFile(scope, "quick"));
      git(dir, "commit", "-qam", "Chart the tides");
      return git(dir, "rev-parse", "HEAD");
    }
    const head = commit("The harbour tide tables for spring.");
    git(dir, "checkout", "-q", "main");
    writeFileSync(join(dir, "notes.txt"), "Readings from the west pier.\n");
    git(dir, "add", "notes.txt");
    git(dir, "commit", "-qm", "Chart the tides");
    const [end] = rebaseMerge(dir, [head]);
    if (!end) throw new Error("Missing settings commit");
    const later = commit("The harbour tide tables for winter.");
    expect(await commitsLanded(dir, end, base, head)).toEqual([end]);
    expect(await rewrittenRange(dir, base, later, head)).toEqual([]);
    // A missing or mismatched source cannot revoke the end GitHub confirmed.
    const missing = git(dir, "hash-object", ".git/HEAD");
    expect(await commitsLanded(dir, later, base, head)).toEqual([later]);
    expect(await commitsLanded(dir, end, base, missing)).toEqual([end]);
    // The approval cache must retry after a fetch brings in the reported tip.
    expect(await commitsLanded(dir, missing, base, head)).toBeUndefined();
  });

  it("take effect at the next read when the merge landed every commit that changed the file, over every pull request of up to two commits", {
    timeout: 65_000,
  }, async () => {
    const all = shapes();
    expect(all).toHaveLength(1 + 5);
    // Every case runs, and each wrong one is named, so a failure shows the whole pattern.
    const wrong: string[] = [];
    let cases = 0;
    for (const shape of all)
      for (const main of MAIN)
        for (const activity of ["listed", "not listed"] as const) {
          const name = `${shape.join(", ")}; main ${main}; activity ${activity}`;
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
          const own: string[] = [];
          for (const [i, kind] of shape.entries()) {
            if (kind === "settings") {
              scope = `The harbour tide tables, revision ${i}.`;
              writeFileSync(join(dir, SETTINGS), settingsFile(scope, "quick"));
            } else if (kind === "other") writeFileSync(join(dir, "notes.txt"), `note ${i}\n`);
            git(dir, "add", "-A");
            git(dir, "commit", "-q", "--allow-empty", "-m", `${kind} ${i}`);
            own.push(git(dir, "rev-parse", "HEAD"));
          }
          const head = git(dir, "rev-parse", "HEAD");
          git(dir, "checkout", "-q", "main");
          const pushes: { before: string; after: string }[] = [];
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
          const pushedFrom = git(dir, "rev-parse", "main");
          teammate[main]();
          const before = git(dir, "rev-parse", "main");
          if (before !== pushedFrom) pushes.push({ before: pushedFrom, after: before });
          seedDelivery(tasks, "tides", {
            mode: "direct-pr",
            prNumber: 23,
            prUrl: "https://github.com/octo/meter/pull/23",
            changeLabel: "#23",
            headSha: head,
            ci: "green",
            ciAt: NOW,
          });

          let rewritten: (string | undefined)[] = [];
          const written = () => rewritten.filter((commit) => commit !== undefined);
          const { forge } = await stub(
            {
              [`PUT ${MERGE_ASYNC}`]: () => {
                rewritten = rebaseMerge(dir, own);
                return {
                  json: {
                    status: "merged",
                    details: { message: "Pull request merged", sha: written().at(-1) },
                  },
                };
              },
              // GitHub's repository activity, newest first, in its documented shape.
              [`GET ${ACTIVITY}`]: () =>
                activity === "listed"
                  ? {
                      json: [
                        {
                          before,
                          after: written().at(-1),
                          ref: "refs/heads/main",
                          activity_type: "pr_merge",
                        },
                        ...pushes.map((push) => ({
                          ...push,
                          ref: "refs/heads/main",
                          activity_type: "push",
                        })),
                      ].map((entry, i) => ({
                        id: 9000 - i,
                        node_id: `RA_${9000 - i}`,
                        timestamp: "2026-12-01T11:59:00Z",
                        actor: null,
                        ...entry,
                      })),
                    }
                  : { status: 404, json: { message: "Not Found" } },
            },
            [],
          );
          const answer = await forge.putIn(
            { number: 23, url: null, branch: "inf/tides", headSha: head, title: "Chart the tides" },
            head,
            "rebase",
          );
          tasks.close("tides", {
            status: "done",
            reason: "merged",
            actor: "captain",
            delivery: { landedMode: "pr", mergeResult: { head, ...answer } },
          });
          await read();

          // The commits that changed the file since the applied one: the
          // pull request's own as GitHub wrote them again, and a teammate's
          // settings change. Without GitHub's listing only the merge's last
          // commit is known to be the app's.
          const touched = shape.flatMap((kind, i) => (kind === "settings" ? [rewritten[i]] : []));
          const counted = activity === "listed" ? written() : written().slice(-1);
          const applies =
            main !== "moved-settings" &&
            touched.every((commit) => counted.includes(commit as string));
          const expected = `${applies ? scope : BASE_SCOPE} / ${applies ? "nothing waits" : `waits at ${git(dir, "rev-parse", "main")}`}`;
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
