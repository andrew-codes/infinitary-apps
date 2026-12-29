/**
 * Panels a repository's own `.infinitary/panels/` folder brings, read from
 * real git by the real reader into the real `ProjectPanels`, checked by the
 * real panel check (INF-14675's approved plan, part 2; docs/project-files.md,
 * "Panels"). The plan's rules, each checked over seeded cases:
 *
 * - Only approved versions serve: the version the captain's Add it showed,
 *   one within its grants every commit to which landed through a merge the
 *   captain clicked, or one the captain applied.
 * - No file in the folder turns a panel on, widens its grants or serves it
 *   under another panel's id.
 * - A project panel's served grants are always within what the captain
 *   agreed to on its add card.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Scheduler } from "@core/orchestrator/scheduler";
import { ScheduleStore } from "@core/storage/scheduleStore";
import type { PluginCapabilities } from "@shared/plugins/manifest";
import type { ProjectFileFault } from "@shared/projectFiles";
import { projectPanelItemId, projectPanelShownId } from "@shared/projectPanels";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { PANEL } from "../../../tests/helpers/pluginInstallerHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import type { RunbookPanelEntry } from "../personal/framedPanels";
import type { CaptainMerge } from "./captainMerges";
import { ProjectFileRules } from "./projectFileRules";
import { ProjectPanels } from "./projectPanels";
import type { ProjectRunbookCards } from "./projectRunbooks";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const NOW = Date.parse("2026-12-01T12:00:00Z");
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

/** A repository on main with one empty commit, and the merges the captain clicked in it. */
function repository(id: string) {
  const dir = scratchDir(`infinitary-project-panels-${id}-`);
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "--initial-branch=main");
  git(dir, "commit", "--allow-empty", "-m", "init");
  const captainMerges: CaptainMerge[] = [];
  const write = (files: Record<string, string | null>) => {
    for (const [path, body] of Object.entries(files)) {
      const full = join(dir, path);
      if (body === null) rmSync(full, { force: true, recursive: true });
      else {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, body);
      }
    }
    git(dir, "add", "-A");
  };
  return {
    id,
    dir,
    captainMerges,
    head: () => git(dir, "rev-parse", "main"),
    /** A commit straight on main: an autonomy merge, a teammate's push. */
    push(files: Record<string, string | null>) {
      write(files);
      git(dir, "commit", "--allow-empty", "-m", "change");
    },
    /** A squash merge the captain clicked: one commit on main, named by its receipt. */
    captainSquash(files: Record<string, string | null>) {
      write(files);
      git(dir, "commit", "--allow-empty", "-m", "squashed change");
      captainMerges.push({ sha: git(dir, "rev-parse", "HEAD") });
    },
  };
}
type Repository = ReturnType<typeof repository>;

/** A panel folder's files: its manifest asking for `reads` and a panel whose text carries `version`. */
function panelFiles(
  folder: string,
  version: string,
  reads: readonly string[] = ["tasks.board"],
  manifest: Record<string, unknown> = {},
): Record<string, string> {
  const root = `.infinitary/panels/${folder}`;
  return {
    [`${root}/manifest.json`]: JSON.stringify({ title: "Deploys", reads, ...manifest }),
    [`${root}/panel.tsx`]: `${PANEL}// ${version}\n`,
  };
}

/** The version a served panel's kept copy holds, from its own panel text. */
function versionOf(entry: RunbookPanelEntry): string | undefined {
  return /\/\/ (\S+)\n$/.exec(readFileSync(join(entry.dir, "panel.tsx"), "utf8"))?.[1];
}

/** The reads a grant names, worked out from the grant itself. */
function readsOf(grants: RunbookPanelEntry["grants"]): string[] {
  if (typeof grants !== "object" || !("within" in grants)) throw new Error("not a project grant");
  return [...((grants.within as PluginCapabilities).reads ?? [])].sort();
}

/**
 * The real reader and project panels over repositories in projects;
 * `projects` maps a repository to its project now, and `here` holds the
 * repositories still on the app.
 */
function world(repos: Repository[], projects: Map<string, string>) {
  const db = freshDatabase();
  cleanups.push(() => db.close());
  const here = new Set(repos.map((repo) => repo.id));
  const root = scratchDir("infinitary-project-panels-data-");
  const cacheRoot = scratchDir("infinitary-project-panels-cache-");
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  cleanups.push(() => rmSync(cacheRoot, { recursive: true, force: true }));
  const projectOf = (repoId: string) => {
    const project = here.has(repoId) ? projects.get(repoId) : undefined;
    return project ? { id: project, key: project.toUpperCase(), name: project } : undefined;
  };
  const placed: [string, string][] = [];
  const cleared: [string, string[]][] = [];
  const panels = new ProjectPanels({
    root,
    cacheRoot,
    repository: (repoId) => {
      const repo = repos.find((one) => one.id === repoId);
      return repo && here.has(repoId) ? { id: repo.id, name: repo.id, path: repo.dir } : undefined;
    },
    projectOf: (repoId) => {
      const project = projectOf(repoId);
      return project && { id: project.id, name: project.name };
    },
    place: (shownId, projectId) => placed.push([shownId, projectId]),
    clearData: (repoId, shownIds) => {
      cleared.push([repoId, shownIds]);
    },
    now: () => NOW,
  });
  const cards: Parameters<ProjectRunbookCards["raise"]>[0][] = [];
  const lines: string[] = [];
  panels.bindCards({
    raise: (card) => cards.push(card),
    withdraw: () => {},
    line: (text) => lines.push(text),
  });
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
    now: () => NOW,
  });
  const reader = new ProjectFileRules({
    scheduler,
    repositories: () =>
      repos
        .filter((repo) => here.has(repo.id))
        .map((repo) => ({ id: repo.id, name: repo.id, path: repo.dir })),
    projectOf,
    head: async (dir) => git(dir, "rev-parse", "main"),
    captainMerges: (repoId) => repos.find((repo) => repo.id === repoId)?.captainMerges ?? [],
    notify: () => {},
    panels,
    now: () => NOW,
    zone: () => "America/Los_Angeles",
  });
  const read = (repo: Repository) => reader.read(repo.id, { fetch: false });
  /** The captain's click on the add card raised last for `id`, as the host op sends it. */
  const click = async (id: string, which: "add" | "decline" = "add") => {
    const card = cards.findLast((one) => one.id.endsWith(id.replace("@", "-")));
    const action = card?.actions.find((one) => one.id === which);
    if (!action) throw new Error(`No add card for ${id}`);
    if (which === "add") await panels.add(action.effect.arg);
    else panels.decline(action.effect.arg);
  };
  const faults = (repo: Repository): ProjectFileFault[] =>
    reader.faults().find((one) => one.repoId === repo.id)?.faults ?? [];
  return {
    panels,
    reader,
    cards,
    lines,
    placed,
    cleared,
    here,
    projects,
    root,
    read,
    click,
    faults,
    served: () => panels.serving(),
    view: (id: string) => panels.views().find((one) => one.id === id),
  };
}

const ID = projectPanelItemId("harbour", "deploys");
const SHOWN = projectPanelShownId("harbour", "deploys");

describe("panels from a repository's own files", () => {
  // Plan, done-when 1: a default branch that adds `.infinitary/panels/deploys/` shows it off, and nothing draws.
  it("arrives off, and nothing of it serves", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    expect(w.view(ID)).toMatchObject({ id: ID, enabled: false });
    expect(w.served()).toEqual([]);
    expect(w.faults(repo)).toEqual([]);
    expect(existsSync(join(w.root, "kept"))).toBe(false);
  });

  // Plan, done-when 1: turning it on shows the add card with its reads; Add it draws it, set to its own project.
  it("turns on only through the add card naming its reads, then serves set to its project", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1", ["tasks.board", "feed.recent"]));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    expect(w.panels.set(ID, true)).toBe("asking");
    expect(w.served()).toEqual([]);
    const card = w.cards.at(-1);
    expect(card?.body).toContain(">Your tasks and the activity feed</dd>");
    expect(card?.body).toContain("<code>tasks.board</code>, <code>feed.recent</code>");
    expect(card?.body).toContain(".infinitary/panels/deploys at");
    await w.click(ID);
    const served = w.served();
    expect(served.map((one) => one.id)).toEqual([SHOWN]);
    expect(served[0]).toMatchObject({
      project: { id: "Harbour", name: "Harbour" },
      runbook: { name: "Harbour" },
    });
    expect(readsOf(served[0]?.grants ?? "own")).toEqual(["feed.recent", "tasks.board"]);
    expect(versionOf(served[0] as RunbookPanelEntry)).toBe("v1");
    expect(w.placed).toEqual([[SHOWN, "Harbour"]]);
  });

  // Plan, done-when 3: a captain-merged change within its grants draws with no click; any other waits for Apply.
  it("takes a captain-merged change within its grants at once, and holds a pushed one for Apply", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    w.panels.set(ID, true);
    await w.click(ID);
    repo.captainSquash(panelFiles("deploys", "v2"));
    await w.read(repo);
    expect(w.served().map(versionOf)).toEqual(["v2"]);
    expect(w.view(ID)?.waiting).toBeUndefined();
    repo.push(panelFiles("deploys", "v3"));
    await w.read(repo);
    expect(w.served().map(versionOf)).toEqual(["v2"]);
    expect(w.view(ID)?.waiting).toMatchObject({ commit: repo.head() });
    await w.panels.apply(ID, repo.head());
    expect(w.served().map(versionOf)).toEqual(["v3"]);
  });

  // Plan, done-when 3: a change adding a read never applies by merge; Allow asks, and Add it draws it.
  it("keeps the agreed version for a merged change that asks for more, until Allow and Add it", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    w.panels.set(ID, true);
    await w.click(ID);
    repo.captainSquash(panelFiles("deploys", "v2", ["tasks.board", "feed.recent"]));
    await w.read(repo);
    expect(w.served().map(versionOf)).toEqual(["v1"]);
    expect(w.served()[0]?.asksMore).toBe(true);
    expect(readsOf(w.served()[0]?.grants ?? "own")).toEqual(["tasks.board"]);
    expect(w.view(ID)?.waiting).toMatchObject({ more: true });
    expect(w.panels.itemOf(SHOWN)).toBe(ID);
    const before = w.cards.length;
    expect(w.panels.allow(ID)).toBe(true);
    expect(w.cards.length).toBe(before + 1);
    expect(w.cards.at(-1)?.body).toContain("<code>feed.recent</code>");
    await w.click(ID);
    expect(w.served().map(versionOf)).toEqual(["v2"]);
    expect(w.served()[0]?.asksMore).toBeUndefined();
    expect(readsOf(w.served()[0]?.grants ?? "own")).toEqual(["feed.recent", "tasks.board"]);
    // The first add set its project; an update leaves the captain's later choice alone.
    expect(w.placed).toEqual([[SHOWN, "Harbour"]]);
  });

  // Plan, done-when 4: a panel tree with server.ts is refused by that file's name, and cannot be added.
  it("refuses a folder holding server.ts by name", async () => {
    const repo = repository("harbour");
    repo.push({
      ...panelFiles("deploys", "v1"),
      ".infinitary/panels/deploys/server.ts": "export const actions = {};\n",
    });
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    expect(w.faults(repo)).toContainEqual({
      kind: "unknown-file",
      path: ".infinitary/panels/deploys/server.ts",
    });
    expect(w.view(ID)?.error).toMatch(/^It ships server code \(server\.ts\)/);
    expect(() => w.panels.set(ID, true)).toThrow(/server\.ts/);
    expect(w.served()).toEqual([]);
  });

  // Review finding refusal-words: the row shows the installer's own sentence, its first letter capitalized.
  it("shows any other refusal as the installer's sentence", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1", ["tasks.board"], { unknownKey: true }));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    expect(w.view(ID)?.error).toMatch(/^Its manifest\.json is not one this app reads/);
  });

  // Plan, done-when 5: removing the repository unmounts it and clears its saved data and kept files.
  it("unmounts at once and clears its data when its repository goes", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    w.panels.set(ID, true);
    await w.click(ID);
    const kept = w.served()[0]?.dir ?? "";
    expect(existsSync(kept)).toBe(true);
    w.here.delete("harbour");
    await w.panels.repositoryGone("harbour", "harbour");
    expect(w.served()).toEqual([]);
    expect(existsSync(kept)).toBe(false);
    expect(w.cleared).toEqual([["harbour", [SHOWN]]]);
    expect(w.panels.views()).toEqual([]);
  });

  // Plan, Projects and moves: a move keeps its saved data and it arrives off in the new project.
  it("arrives off in the project its repository moves to, keeping its saved data", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    w.panels.set(ID, true);
    await w.click(ID);
    w.projects.set("harbour", "Lighthouse");
    w.panels.follow("harbour", "harbour");
    expect(w.served()).toEqual([]);
    expect(w.cleared).toEqual([]);
    expect(w.view(ID)).toMatchObject({ enabled: false, project: { id: "Lighthouse" } });
    expect(w.panels.set(ID, true)).toBe("asking");
  });

  // Plan, Settings and policy: the administrator's disableRepositorySkills serves none.
  it("serves none while the policy keeps what repositories bring away", async () => {
    const repo = repository("harbour");
    repo.push(panelFiles("deploys", "v1"));
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    await w.read(repo);
    w.panels.set(ID, true);
    await w.click(ID);
    expect(w.panels.serving(false)).toEqual([]);
    expect(w.served().map((one) => one.id)).toEqual([SHOWN]);
  });
});

/** The reads a seeded version asks for, from the shapes a real panel takes. */
const READ_SETS: readonly (readonly string[])[] = [
  ["tasks.board"],
  ["tasks.board", "feed.recent"],
  ["feed.recent"],
  [],
  ["tasks.board", "feed.recent", "quota.snapshot"],
];

/** Whether every read `asked` names is one `agreed` names, worked out here, never by the code under test. */
function readsWithin(asked: readonly string[], agreed: readonly string[]): boolean {
  return asked.every((one) => agreed.includes(one));
}

describe("only approved versions serve, within what was agreed", () => {
  // Formal rules 1 and 3 (INF-14675's plan, part 2): across seeded histories of captain merges,
  // pushes, Apply, Allow and Add it, the version served is the one the rules approve, and its
  // grants are always what the captain's last Add it agreed to.
  it("serves exactly the approved version, with the agreed grants, across seeded histories", async () => {
    const MOVES = ["captain", "push", "apply", "allow-add", "allow-decline"] as const;
    for (const seed of [14683, 14684, 14685]) {
      const next = seededRandom(seed);
      const repo = repository("harbour");
      repo.push(panelFiles("deploys", "v0", ["tasks.board"]));
      const w = world([repo], new Map([["harbour", "Harbour"]]));
      await w.read(repo);
      w.panels.set(ID, true);
      await w.click(ID);
      let approved = "v0";
      let agreed: readonly string[] = ["tasks.board"];
      /** The last version read and what it asks for, since it may wait. */
      let latest = { version: "v0", reads: agreed };
      let waiting: "apply" | "more" | undefined;
      /** Part 1's rule: whether every commit to the folder since the kept copy is a merge the captain clicked. */
      let clean = true;
      for (let step = 1; step <= 12; step++) {
        const move = pickFrom(next, MOVES);
        const said = `seed ${seed}, step ${step} (${move})`;
        if (move === "captain" || move === "push") {
          const reads = pickFrom(next, READ_SETS);
          const version = `v${step}`;
          const files = panelFiles("deploys", version, reads);
          if (move === "captain") repo.captainSquash(files);
          else repo.push(files);
          await w.read(repo);
          if (move === "push") clean = false;
          const within = readsWithin(reads, agreed);
          if (within && clean) {
            approved = version;
            waiting = undefined;
          } else waiting = within ? "apply" : "more";
          latest = { version, reads };
        } else if (move === "apply" && waiting === "apply") {
          await w.panels.apply(ID, repo.head());
          approved = latest.version;
          waiting = undefined;
          clean = true;
        } else if ((move === "allow-add" || move === "allow-decline") && waiting === "more") {
          expect(w.panels.allow(ID), said).toBe(true);
          if (move === "allow-add") {
            await w.click(ID);
            approved = latest.version;
            agreed = latest.reads;
            waiting = undefined;
            clean = true;
          } else await w.click(ID, "decline");
        }
        const served = w.served();
        expect(served.map(versionOf), said).toEqual([approved]);
        expect(readsOf(served[0]?.grants ?? "own"), said).toEqual([...agreed].sort());
        expect(served[0]?.asksMore === true, said).toBe(waiting === "more");
        // The kept copy never asks for more than was agreed.
        const keptReads =
          (
            JSON.parse(readFileSync(join(served[0]?.dir ?? "", "manifest.json"), "utf8")) as {
              reads?: string[];
            }
          ).reads ?? [];
        expect(readsWithin(keptReads, agreed), said).toBe(true);
      }
    }
  }, 15_000);
});

describe("no file turns a panel on, widens its grants or borrows an id", () => {
  const KEYS = [
    "id",
    "name",
    "version",
    "reads",
    "moves",
    "actions",
    "startsOff",
    "unknownKey",
  ] as const;
  const VALUES: Record<(typeof KEYS)[number], unknown[]> = {
    id: ["tasks", "activity", "deploys-0000000a", "other"],
    name: ["Someone else"],
    version: ["9.9.9"],
    reads: [["tasks.board"], ["tasks.board", "feed.recent"]],
    moves: [true],
    actions: [["account-pause"]],
    startsOff: [false],
    unknownKey: [true],
  };
  // Formal rule 2 (INF-14675's plan, part 2): a manifest naming any keys, in any values, never
  // turns a panel on, never serves it under an id but its folder's and repository's, and never
  // serves it more than its add card showed.
  it("never turns a panel on, renames it or serves more than its card showed, for seeded manifests", async () => {
    const repo = repository("harbour");
    const w = world([repo], new Map([["harbour", "Harbour"]]));
    const next = seededRandom(14683);
    let added = 0;
    for (let round = 0; round < 24; round++) {
      const manifest: Record<string, unknown> = {};
      for (const key of KEYS) if (next() < 0.35) manifest[key] = pickFrom(next, VALUES[key]);
      const reads = (manifest.reads as string[] | undefined) ?? ["tasks.board"];
      repo.push(panelFiles("deploys", `r${round}`, reads, manifest));
      await w.read(repo);
      const said = `round ${round}: ${JSON.stringify(manifest)}`;
      expect(w.served(), said).toEqual([]);
      expect(w.view(ID)?.enabled ?? false, said).toBe(false);
      if (w.view(ID)?.error) continue;
      expect(w.panels.set(ID, true), said).toBe("asking");
      await w.click(ID);
      added += 1;
      const served = w.served();
      expect(
        served.map((one) => one.id),
        said,
      ).toEqual([SHOWN]);
      expect(readsOf(served[0]?.grants ?? "own"), said).toEqual([...reads].sort());
      const within =
        (served[0]?.grants as { within: PluginCapabilities } | undefined)?.within ?? {};
      expect(within.moves ?? false, said).toBe(manifest.moves === true);
      expect(within.actions ?? [], said).toEqual((manifest.actions as string[] | undefined) ?? []);
      w.panels.set(ID, false);
      expect(w.served(), said).toEqual([]);
      // Forget it, so the next round's manifest arrives as a new panel would.
      repo.push({ ".infinitary/panels/deploys": null });
      await w.read(repo);
      expect(w.view(ID), said).toBeUndefined();
    }
    // The seed reaches both sides: manifests the check refuses, and ones the captain adds.
    expect(added).toBeGreaterThan(4);
    expect(added).toBeLessThan(24);
  }, 15_000);
});
