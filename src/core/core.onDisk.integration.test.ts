import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRIBUTION_WORDS } from "@shared/contributions";
import { SETUP_CARD_WORDS } from "@shared/projectSetup";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mockModelsJson } from "../../tests/e2e/mockModels";
import {
  type MockProviderServer,
  type Scenario,
  SPAWN_PROMPT_MARKER,
  startMockProvider,
} from "../../tests/e2e/mockProvider";
import { calledTool } from "../../tests/e2e/providerRequest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { APP_COMMAND_TOOL_NAME } from "./axi/names";
import { type Core, startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives
// a power cut, without a freeze people would notice." Each owner's wait is its own test's
// (`onceOnDisk.test.ts` and the ones beside it); this holds that the app wires the record's log
// to the window, the first mate, a crewmate on this computer and what a card's press starts.

/** Syncs of the record's log, held while the disk is slow, each ended well or refused. */
const disk = vi.hoisted(() => ({ slow: false, held: [] as ((refusal?: Error) => void)[] }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const open = async (...given: Parameters<typeof real.open>) => {
    const handle = await real.open(...given);
    if (disk.slow && String(given[0]).endsWith("firstmate.db-wal"))
      handle.sync = () =>
        new Promise<void>((done, refuse) =>
          disk.held.push((refusal) => (refusal ? refuse(refusal) : done())),
        );
    return handle;
  };
  return { ...real, open, default: { ...real, open } };
});

/** Who went on from the answer to their call: the first mate's spawn, the crewmate's progress note. */
const answered = new Set<"first mate" | "crewmate">();
const footer: Scenario = () => (request) => {
  if (request.isFirstmate) {
    if (calledTool(request.body, "spawn_crewmate")) answered.add("first mate");
    return undefined;
  }
  if (!request.wantsStream) return undefined;
  if (calledTool(request.body, APP_COMMAND_TOOL_NAME)) {
    answered.add("crewmate");
    return { text: "The footer lines up." };
  }
  const command = 'infinitary-task-axi progress --text "Read the footer styles."';
  return { calls: [{ name: APP_COMMAND_TOOL_NAME, args: { command } }] };
};

let userDataDir: string;
let core: Core;
let mock: MockProviderServer;

beforeAll(async () => {
  process.env.PI_OFFLINE = "1";
  userDataDir = scratchDir("infinitary-core-on-disk-");
  mock = await startMockProvider({ scenarios: [footer] });
  mkdirSync(join(userDataDir, "auth"), { recursive: true, mode: 0o700 });
  writeFileSync(join(userDataDir, "auth", "models.json"), mockModelsJson(mock.port));
  core = await startCore(fakeHost(userDataDir).host);
}, 120_000);

afterAll(async () => {
  await core?.dispose();
  await core?.services.workspace.poolSettled();
  await core?.services.workspace.deletionsSettled();
  await catalogRefreshesSettled();
  await mock?.close();
  rmSync(userDataDir, { recursive: true, force: true });
});

it("answers the window, the first mate and a crewmate only once the record's log is on the disk, and reads meanwhile", async () => {
  disk.slow = true;
  let sent = false;
  const sending = core
    .dispatch("inf:converse", [`${SPAWN_PROMPT_MARKER} Fix the footer`])
    .then(() => {
      sent = true;
    });
  const progress = () =>
    core.services.tasks
      .list()
      .filter((task) => task.title === "Fix the footer")
      .flatMap((task) => core.services.tasks.timeline(task.id))
      .filter((event) => event.kind === "progress");
  await vi.waitFor(() => expect(progress()).toHaveLength(1), { timeout: 60_000 });
  // Long enough for an answer that waits for nothing to have come: each read is answered.
  for (let read = 0; read < 100; read += 1) {
    await core.dispatch("inf:settings:crew-grouping:get", []);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  expect(disk.held.length).toBe(1);
  expect(sent).toBe(false);
  expect([...answered]).toEqual([]);

  disk.slow = false;
  for (const end of disk.held.splice(0)) end();
  await sending;
  await vi.waitFor(() => expect([...answered].sort()).toEqual(["crewmate", "first mate"]), {
    timeout: 60_000,
  });
}, 150_000);

// INF-19703's review: a press answers before the work it starts is saved, so the app said that a
// project was added, or changed, or its changes sent elsewhere, while nothing had put that on the
// disk; and with a disk that refuses, nobody heard that a power cut could undo it.
it("says a project a card's press added, or changed, only once the record's log is on the disk", async () => {
  const { firstmate, projectChanges, projectContributions, projectSetups, repos, supervisor } =
    core.services;
  const told = vi.spyOn(firstmate, "notifyOp").mockImplementation(() => null);
  const outcomes = () =>
    told.mock.calls.flatMap(([{ facts }]) =>
      facts?.kind === "project-setup" || facts?.kind === "project-change" ? [facts.outcome] : [],
    );
  const project = () => repos.list().find((repo) => repo.name === "footer-notes");
  let unconfirmed = 0;
  const off = core.events.subscribe((channel) => {
    if (channel === "inf:save:unconfirmed") unconfirmed += 1;
  });
  const press = async (
    title: string,
    label: string,
    made: () => boolean,
    outcome: string,
    refusal?: Error,
  ) => {
    const card = supervisor.cards.snapshot().find((each) => each.title === title);
    const button = card?.actions.find((action) => action.label === label);
    if (!card || !button) throw new Error("The project's card has no button.");
    told.mockClear();
    disk.slow = true;
    const pressed = core
      .dispatch("inf:cards:act", [card.id, button.id, "chrome"])
      .catch((error: unknown) => error);
    await vi.waitFor(() => expect(made()).toBe(true), { timeout: 30_000 });
    // Long enough for words that wait for nothing to have been said: each read is answered.
    for (let read = 0; read < 100; read += 1) {
      await core.dispatch("inf:settings:crew-grouping:get", []);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(outcomes()).toEqual([]);
    disk.slow = false;
    for (const end of disk.held.splice(0)) end(refusal);
    await pressed;
    await vi.waitFor(() => expect(outcomes()).toEqual([outcome]), { timeout: 30_000 });
    expect(unconfirmed).toBe(refusal ? 1 : 0);
  };
  await projectSetups.propose({ kind: "init", name: "footer-notes" });
  await press(
    SETUP_CARD_WORDS.title("footer-notes"),
    SETUP_CARD_WORDS.add,
    () => project() !== undefined,
    "added",
  );
  const repoId = project()?.id ?? "";
  await projectChanges.request(
    "project-settings",
    { repoId, changes: { rigor: "reviewed" } },
    { kind: "firstmate", wake: "other" },
  );
  await press(
    "Change footer-notes?",
    "Apply change",
    () => project()?.rigor === "reviewed",
    "applied",
  );

  // The project is the person's own fork, so where its changes go is their choice.
  const at = (id: number, owner: string) => ({
    id,
    fullName: `${owner}/footer-notes`,
    origin: `https://github.com/${owner}/footer-notes.git`,
  });
  const fork = at(2, "contributor");
  repos.configure(repoId, { origin: fork.origin });
  repos.setContribution(repoId, { upstream: at(1, "examples"), fork, destination: null });
  await projectContributions.discover(repoId);
  await press(
    CONTRIBUTION_WORDS.destinationTitle("footer-notes"),
    CONTRIBUTION_WORDS.keepFork,
    () => project()?.contribution?.destination === "fork",
    "applied",
    new Error("EIO: i/o error, fsync"),
  );
  off();
}, 90_000);
