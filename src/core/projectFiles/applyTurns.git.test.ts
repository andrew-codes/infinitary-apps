/**
 * Apply beside the reader's own looks (docs/project-files.md, "Apply"), from
 * two phone journeys that found an applied runbook change waiting again.
 * The rule, checked over every order below on the real reader, stores and git:
 *
 * - Once Apply took a change, no look that overlapped it shows that change
 *   as waiting again, and a commit pushed meanwhile still waits for its own
 *   Apply.
 *
 * Bound: one Apply and one look. Either starts first; the look starts after
 * any number of Apply's steps and stops after any number of its own while
 * Apply runs as far as it can. A step is one call to git or to a folder's check.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Scheduler } from "@core/orchestrator/scheduler";
import { ScheduleStore } from "@core/storage/scheduleStore";
import { projectPanelItemId } from "@shared/projectPanels";
import { projectRunbookId } from "@shared/runbooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { PANEL } from "../../../tests/helpers/pluginInstallerHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ProjectFileRules } from "./projectFileRules";
import { ProjectPanels } from "./projectPanels";
import { type ProjectRunbookCards, ProjectRunbooks } from "./projectRunbooks";

type Actor = "apply" | "look";

/** Holds each step of Apply and of the look until the test lets that one take it. */
const steps = vi.hoisted(() => {
  const held = new Map<string, () => void>();
  const running = new Set<Promise<unknown>>();
  let actor: () => string | undefined = () => undefined;
  const step =
    <Args extends unknown[], Result>(real: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      const who = actor();
      if (who) await new Promise<void>((go) => held.set(who, go));
      const work = real(...args);
      const settled = work.catch(() => {});
      running.add(settled);
      void settled.then(() => running.delete(settled));
      return work;
    };
  return {
    held,
    running,
    step,
    actorIs: (read: () => string | undefined) => {
      actor = read;
    },
  };
});

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.mock("./runbookFolders", async (importOriginal) => {
  const real = await importOriginal<typeof import("./runbookFolders")>();
  return {
    ...real,
    listRunbookFolders: steps.step(real.listRunbookFolders),
    writeRunbookTree: steps.step(real.writeRunbookTree),
    checkProjectRunbook: steps.step(real.checkProjectRunbook),
    runbookTreeChanges: steps.step(real.runbookTreeChanges),
  };
});
vi.mock("./panelFolders", async (importOriginal) => {
  const real = await importOriginal<typeof import("./panelFolders")>();
  return {
    ...real,
    listPanelFolders: steps.step(real.listPanelFolders),
    checkProjectPanel: steps.step(real.checkProjectPanel),
  };
});
vi.mock("./readFolder", async (importOriginal) => {
  const real = await importOriginal<typeof import("./readFolder")>();
  return {
    ...real,
    readProjectFolder: steps.step(real.readProjectFolder),
    commitsTouching: steps.step(real.commitsTouching),
  };
});

const acting = new AsyncLocalStorage<Actor>();
steps.actorIs(() => acting.getStore());

const NOW = Date.parse("2026-12-01T12:00:00Z");
const REPO = "harbour";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Every step under way ended, and what followed from it ran: each actor is held, waits its turn or is done. */
async function quiet(): Promise<void> {
  do {
    await Promise.all(steps.running);
    await new Promise((resolve) => setImmediate(resolve));
  } while (steps.running.size > 0);
}

/** Lets one actor take the step it is held at; false when it is held at none. */
async function advance(who: Actor): Promise<boolean> {
  const go = steps.held.get(who);
  if (!go) return false;
  steps.held.delete(who);
  go();
  await quiet();
  return true;
}

function start<T>(who: Actor, work: () => Promise<T>): Promise<PromiseSettledResult<T>> {
  return acting.run(who, () => Promise.allSettled([work()]).then(([ended]) => ended));
}

/** One repository holding a runbook or a panel the captain added, whose folder each `push` changes. */
async function added(kind: "runbook" | "panel") {
  const dir = scratchDir("infinitary-apply-turns-");
  const root = scratchDir("infinitary-apply-turns-data-");
  const cacheRoot = scratchDir("infinitary-apply-turns-cache-");
  const db = freshDatabase();
  cleanups.push(() => {
    db.close();
    for (const each of [dir, root, cacheRoot]) rmSync(each, { recursive: true, force: true });
  });
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
      { encoding: "utf8" },
    ).trim();
  git("init", "--initial-branch=main");
  const push = (version: string): string => {
    const files =
      kind === "runbook"
        ? {
            ".infinitary/runbooks/release/runbook.json": JSON.stringify({
              id: "release",
              name: "Release",
              description: "How a release goes out.",
              crew: { file: "crew.md" },
            }),
            ".infinitary/runbooks/release/crew.md": version,
          }
        : {
            ".infinitary/panels/deploys/manifest.json": JSON.stringify({
              title: "Deploys",
              reads: ["tasks.board"],
            }),
            ".infinitary/panels/deploys/panel.tsx": `${PANEL}// ${version}`,
          };
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    git("add", "-A");
    git("commit", "-m", version);
    return git("rev-parse", "HEAD");
  };
  const project = { id: "Harbour", key: "HARBOUR", name: "Harbour" };
  const repository = { id: REPO, name: REPO, path: dir };
  const cards: Parameters<ProjectRunbookCards["raise"]>[0][] = [];
  const host: ProjectRunbookCards = {
    raise: (card) => cards.push(card),
    withdraw: () => {},
    line: () => {},
  };
  const shared = {
    cacheRoot,
    repository: () => repository,
    projectOf: () => project,
    now: () => NOW,
  };
  const runbooks = new ProjectRunbooks({ ...shared, root: join(root, "runbooks") });
  const panels = new ProjectPanels({ ...shared, root: join(root, "panels") });
  runbooks.bindCards(host);
  panels.bindCards(host);
  const reader = new ProjectFileRules({
    scheduler: new Scheduler({
      store: new ScheduleStore(db),
      notify: () => null,
      broadcastEvent: () => {},
      now: () => NOW,
    }),
    repositories: () => [repository],
    projectOf: () => project,
    head: steps.step(async () => git("rev-parse", "main")),
    captainMerges: () => [],
    notify: () => {},
    ...(kind === "runbook" ? { runbooks } : { panels }),
    now: () => NOW,
    zone: () => "America/Los_Angeles",
  });
  const read = () => reader.read(REPO, { fetch: false });
  const store = kind === "runbook" ? runbooks : panels;
  const id =
    kind === "runbook" ? projectRunbookId(REPO, "release") : projectPanelItemId(REPO, "deploys");
  push("first");
  await read();
  store.set(id, true);
  const arg = cards.at(-1)?.actions.find((action) => action.id === "add")?.effect.arg;
  if (!arg) throw new Error("No add card went up.");
  await store.add(arg);
  return {
    push,
    read,
    apply: (commit: string) =>
      kind === "runbook"
        ? reader.applyRunbook(REPO, id, commit)
        : reader.applyPanel(REPO, id, commit),
    /** The commit of the change Settings shows as waiting, or none. */
    waiting: () =>
      kind === "runbook"
        ? runbooks.views(true).find((one) => one.id === id)?.project?.waiting?.commit
        : panels.views().find((one) => one.id === id)?.waiting?.commit,
    /** The version the kept copy serves. */
    serves: () =>
      kind === "runbook"
        ? readFileSync(join(runbooks.serving()[0]?.dir ?? "", "crew.md"), "utf8")
        : readFileSync(join(panels.serving()[0]?.dir ?? "", "panel.tsx"), "utf8")
            .split("// ")
            .at(-1),
  };
}

/** How many steps `work` takes with nothing beside it. */
async function stepsOf(who: Actor, work: () => Promise<void>): Promise<number> {
  const ended = start(who, work);
  await quiet();
  let taken = 0;
  while (await advance(who)) taken++;
  expect((await ended).status).toBe("fulfilled");
  return taken;
}

/** One order of an Apply and a look at the same repository. */
type Order = {
  /** Apply's steps taken before the look starts, or "none" when the look starts before Apply is asked for. */
  before: number | "none";
  /** The look's own steps taken before Apply runs as far as it can. */
  paused: number;
  /** Whether another commit lands just before the look starts. */
  pushed: boolean;
};

function everyOrder(applySteps: number, lookSteps: number): Order[] {
  const starts = ["none" as const, ...Array.from({ length: applySteps + 1 }, (_, taken) => taken)];
  return starts.flatMap((before) =>
    Array.from({ length: lookSteps + 1 }, (_, paused) => paused).flatMap((paused) =>
      [false, true].map((pushed) => ({ before, paused, pushed })),
    ),
  );
}

describe("Apply beside a look at the same repository", { timeout: 320_000 }, () => {
  it.each(["runbook", "panel"] as const)(
    "leaves no applied %s change waiting, in any order",
    async (kind) => {
      const w = await added(kind);
      let versions = 0;
      const push = () => {
        const version = `version ${++versions}`;
        return { version, commit: w.push(version) };
      };
      const waitingChange = async () => {
        const change = push();
        await w.read();
        expect(w.waiting()).toBe(change.commit);
        return change;
      };

      /** Runs one order to its end and answers what it broke. */
      const run = async ({ before, paused, pushed }: Order): Promise<string[]> => {
        const old = w.serves();
        const change = await waitingChange();
        let newer: string | undefined;
        let look: Promise<unknown> | undefined;
        const lookStarts = async () => {
          if (pushed) newer = push().commit;
          look = start("look", w.read);
          await quiet();
          for (let taken = 0; taken < paused; taken++) await advance("look");
        };
        if (before === "none") await lookStarts();
        const applied = start("apply", () => w.apply(change.commit));
        await quiet();
        if (before !== "none") {
          for (let taken = 0; taken < before; taken++) await advance("apply");
          await lookStarts();
        }
        let moved = true;
        while (moved) moved = await advance("apply");
        moved = true;
        while (moved) moved = (await advance("look")) || (await advance("apply"));
        const answer = await applied;
        await look;
        // Apply refuses only a change that a newer commit replaced before its own read.
        const refused = answer.status === "rejected";
        const wrong: string[] = [];
        if (refused && !pushed) wrong.push(`refused: ${String(answer.reason)}`);
        if (w.serves() !== (refused ? old : change.version)) wrong.push(`serves ${w.serves()}`);
        if (w.waiting() !== newer)
          wrong.push(
            w.waiting() === change.commit ? "the applied change waits" : `${w.waiting()} waits`,
          );
        return wrong;
      };

      await waitingChange();
      const lookSteps = await stepsOf("look", w.read);
      const alone = await waitingChange();
      const applySteps = await stepsOf("apply", () => w.apply(alone.commit));
      // Apply reads as a look does, then replaces the kept copy: the orders below reach past its read.
      expect(applySteps).toBeGreaterThan(lookSteps);
      const broken: string[] = [];
      for (const order of everyOrder(applySteps, lookSteps))
        for (const wrong of await run(order)) broken.push(`${JSON.stringify(order)} ${wrong}`);
      expect(broken).toEqual([]);
    },
  );
});
