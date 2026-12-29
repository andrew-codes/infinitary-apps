import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { replyWithSettings } from "@shared/cardAnswerLines";
import { DECLINE_ACTION_ID, DECLINE_LABEL } from "@shared/cardLeave";
import type { LoadRun } from "@shared/load";
import type { ModelsCatalogView, Slot } from "@shared/quota";
import { describe, expect, it, vi } from "vitest";
import {
  CONTEXT_LINE_IDS,
  CONTEXT_LINES,
  CONTEXT_ROW_IDS,
  CONTEXT_TURN_ONLY,
  projectRows,
  readDirections,
} from "../../../tests/helpers/contextReader";
import {
  crewCard,
  decodeContext,
  type FakeSession,
  fakeClockEachTest,
  heldContext,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { pngImage } from "../../../tests/helpers/images";
import { internalUploadAsked } from "../../../tests/helpers/liveValidation";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { inSeatCommands } from "../axi/appToolWords";
import {
  SEQUENCES_SEED,
  SEQUENCES_SKILL_RELATIVE_PATH,
  sequencesSha,
} from "../personal/sequencesSkill";
import { RESTART_RESUMED_WORDS } from "../tasks/recordActivity";
import type { TaskSeed } from "../tasks/seedTask";
import { DELIVERY_CHANGES, DELIVERY_COMPACT, DELIVERY_COMPLETE } from "./contextDelivery";
import { FOLD_RECOVERY } from "./contextRecovery";
import type { FirstmateAgent } from "./firstmateAgent";
import { OPEN_ASKS_LISTED } from "./firstmateContext";
import { IN_TURN } from "./openWork";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

describe("the captain's sequences, served at each idle boundary (docs/sequences.md)", () => {
  it("serves the built-in text, then the captain's file, and says once when the file is unusable", async () => {
    const { agent, session, specs, events, personalWorkspaceDir } = setup();
    const path = join(personalWorkspaceDir, SEQUENCES_SKILL_RELATIVE_PATH);
    const notes = () =>
      events.filter(
        (event) => event.type === "firstmate_note" && event.text.includes("approach work"),
      );
    const turn = async (text: string) => {
      await agent.converse(text);
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
    };
    const seed = inSeatCommands(SEQUENCES_SEED.trim());

    // No file yet: the built-in text, at session create and on the prompt.
    await turn("first");
    expect(specs[0]?.instructions.served).toEqual({ text: seed, sha: sequencesSha(seed) });
    expect(session.served.at(-1)).toEqual({ text: seed, sha: sequencesSha(seed) });
    expect(notes()).toHaveLength(0);

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "---\nname: sequences\n---\n");
    await turn("second");
    expect(session.served.at(-1)?.text).toBe(seed);
    expect(notes().map((event) => (event as { text: string }).text)).toEqual([
      "Your instructions on how to approach work could not be used (the file is empty); following the built-in ones",
    ]);
    await turn("third");
    expect(notes()).toHaveLength(1);

    writeFileSync(path, "---\nname: sequences\n---\n# Sequences\n\nAlways plan first.\n");
    utimesSync(path, new Date(), new Date(Date.now() + 60_000));
    await turn("fourth");
    const mine = "# Sequences\n\nAlways plan first.";
    expect(session.served.at(-1)).toEqual({ text: mine, sha: sequencesSha(mine) });
    expect(notes()).toHaveLength(1);
  });
});

describe("the roster places started children under their parent", () => {
  it("names a running child's parent, counts the unstarted parent and child once each, and leaves closed work out", async () => {
    const seedTasks: TaskSeed[] = [
      { id: "parent", title: "Declutter the settings page", status: "queued" },
      { id: "plan", title: "Plan: ways to declutter", status: "running", parentId: "parent" },
      { id: "build", title: "Implement the direction", status: "queued", parentId: "parent" },
      { id: "shipped", title: "An earlier part", status: "queued", parentId: "parent" },
      { id: "sibling", title: "Fix the meter", status: "running" },
    ];
    const { agent, session, tasks } = setup({ seedTasks });
    tasks.close("shipped", { status: "done", reason: "merged", actor: "host" });
    await agent.converse("what is open?");
    const context = decodeContext(session.prompts[0] ?? "");
    const parentKey = tasks.get("parent")?.key;
    expect(context.crew.map((entry) => entry.task_id).sort()).toEqual(["plan", "sibling"]);
    expect(context.crew.find((entry) => entry.task_id === "plan")?.graph).toBe(
      `under ${parentKey}`,
    );
    expect(context.crew.find((entry) => entry.task_id === "sibling")?.graph).toBeUndefined();
    expect(context.backlog).toEqual([expect.objectContaining({ project: "SCR", unstarted: 2 })]);
    expect(JSON.stringify(context)).not.toContain("An earlier part");
    session.emitTurnEnd("Listed.");
    session.resolveNextPrompt();
    await tick();
  });
});

// INF-17075: a step whose card still waits on other work counted as waiting on
// the captain, so the first mate could tell them it waited on them.
describe("the backlog's count of work waiting on the captain", () => {
  it("leaves out a step whose card is held on its waits, named open, and counts it once its card is up", async () => {
    const seedTasks: TaskSeed[] = [
      { id: "build", title: "Build the scheduler", status: "queued" },
      { id: "release", title: "Release the scheduler", status: "completed" },
    ];
    const { agent, session, tasks } = setup({ seedTasks });
    tasks.delivery.declareRequiredActions(
      "release",
      {
        cardId: "card-release",
        offerId: "offer-release",
        actions: [
          {
            id: "scheduler",
            target: "your two computers",
            title: "Set System resource scheduler on your two computers",
            consequence: "The scheduler stays off.",
            instructions: ["Open Settings, Computers and turn the scheduler on."],
            criterion: "Both computers run the scheduler.",
            prerequisites: ["build"],
            completion: { kind: "manual", label: "Done" },
          },
        ],
      },
      true,
    );
    const step = tasks.listOpen().find((row) => row.delivery?.captainAction);
    if (!step) throw new Error("The step filed no row");
    // Asked beside the step's own row, so the turn also names the step.
    const ask = async (text: string) => {
      await agent.converse({ text, taskId: step.id });
      const prompt = session.prompts.at(-1) ?? "";
      session.emitTurnEnd("Listed.");
      session.resolveNextPrompt();
      await tick();
      return { about: decodeContext(prompt).about, projects: heldContext(session.prompts).backlog };
    };
    const about = `about: ${step.key} "Set System resource scheduler on your two computers"`;
    const held = await ask("what is open?");
    expect(held.projects).toEqual([expect.objectContaining({ project: "SCR", unstarted: 2 })]);
    expect(held.projects?.[0]).not.toHaveProperty("waiting_on_you");
    expect(held.about).toContain(`${about} (open)`);
    seedDelivery(tasks, "build", { mergedSha: "a".repeat(40) });
    tasks.close("build", { status: "done", reason: "merged", actor: "host" });
    expect(tasks.delivery.presentCaptainAction(step.id)?.state).toBe("ready");
    const up = await ask("and now?");
    expect(up.projects).toEqual([
      expect.objectContaining({ project: "SCR", unstarted: 1, waiting_on_you: 1 }),
    ]);
    expect(up.about).toContain(`${about} (waiting on you)`);
  });
});

describe("an active task's crew row names the waits that hold its merge", () => {
  it("says it cannot merge until the work it waits on closes, and drops it once the captain's words pass the wait", async () => {
    // INF-3203: the row reads the wait the way the close gate does: every
    // live wait holds the merge until that task closes (INF-3167), and the
    // captain's recorded override passes it, as the board and Blocked by read.
    const fixture = setup({
      seedTasks: [
        { id: "feed", title: "Fix the pump feed", status: "queued" },
        { id: "pump", title: "Make the pump read on time", status: "running" },
      ],
    });
    const { agent, session, tasks } = fixture;
    tasks.graph.link("feed", "pump", "blocks", "firstmate");
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string);
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context;
    };
    const first = await turn("what holds the pump?");
    expect(first.crew.find((row) => row.task_id === "pump")?.graph).toBe(
      `cannot merge until ${tasks.get("feed")?.key} closes`,
    );
    seedDelivery(tasks, "pump", {
      override: { words: "merge it, the feed can wait", holds: ["waits"], until: "task", at: 1 },
    });
    const second = (await turn("and now?")) as unknown as {
      crew: { changed: { task_id: string; graph?: string }[] };
    };
    const row = second.crew.changed.find((entry) => entry.task_id === "pump");
    expect(row).toBeDefined();
    // A cleared field is given empty, so the reader drops what it held (INF-16819).
    expect(row?.graph).toBe("");
  });
});

describe("a crew row's heavy-run line wait", () => {
  it("changes when the wait starts and ends, never when only its place in line moves", async () => {
    // INF-14700, fix A (the captain's Start now): the place-in-line count moved
    // with every run admitted ahead and resent the whole row each time, so the
    // row names the wait without it; infinitary-crew-axi status and the line-wait wake keep it.
    let run: LoadRun | undefined;
    const fixture = setup({
      seedTasks: [{ id: "phone", title: "Run the phone tests", status: "running" }],
      lineRun: (taskId) => (taskId === "phone" ? run : undefined),
    });
    const { agent, session } = fixture;
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string);
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context as unknown as {
        crew:
          | { task_id: string; line_wait?: string }[]
          | { changed?: { task_id: string; line_wait?: string }[] };
      };
    };
    const changedRow = (context: Awaited<ReturnType<typeof turn>>) =>
      (Array.isArray(context.crew) ? context.crew : (context.crew?.changed ?? [])).find(
        (row) => row.task_id === "phone",
      );

    const first = await turn("what is going on?");
    expect(changedRow(first)).toBeDefined();
    expect(changedRow(first)?.line_wait).toBeUndefined();

    const joined = Date.now();
    vi.setSystemTime(joined + 12 * 60_000);
    run = {
      id: "9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61",
      taskId: "phone",
      demand: { cpu: 6, memoryBytes: 8 * 1024 ** 3 },
      state: "waiting",
      ahead: 3,
      reason: "line",
      ageMs: 12 * 60_000,
    };
    const started = await turn("and now?");
    expect(changedRow(started)?.line_wait).toBe(
      `waiting since ${new Date(joined).toISOString()} in this computer's heavy-run line`,
    );

    // Two runs ahead were admitted: the place moved, the wait did not.
    vi.setSystemTime(joined + 15 * 60_000);
    run = { ...run, ahead: 1, ageMs: 15 * 60_000 };
    const moved = await turn("anything new?");
    expect(changedRow(moved)).toBeUndefined();

    run = undefined;
    const ended = await turn("and the phone tests?");
    expect(changedRow(ended)).toBeDefined();
    // A cleared field is given empty, so the reader drops what it held (INF-16819).
    expect(changedRow(ended)?.line_wait).toBe("");
  });
});

describe("a crew row's job while its heavy run waits in its line", () => {
  it("says the job waits in line rather than runs, and says running once its line admits the run", async () => {
    // Outside issue #516 (INF-11765): the row said "running" beside its own
    // line_wait. The job is the shell job running the waiting wrapper, as the
    // home's job registry names it; the line job is ComputerLoads.oldestLineJob's.
    const INSTALL = "infinitary-load-axi run --processors 4 --memory-mib 12288 -- pnpm install";
    const started = Date.now();
    let state: "waiting" | "running" = "waiting";
    const fixture = setup({
      seedTasks: [{ id: "deps", title: "Install the dependencies", status: "running" }],
      hasRunningJobs: (taskId) => taskId === "deps",
      oldestRunningJob: (taskId) =>
        taskId === "deps" ? { jobId: "5d1e9c07", command: INSTALL, startedAt: started } : undefined,
      oldestLineJob: (taskId) =>
        taskId !== "deps"
          ? undefined
          : state === "waiting"
            ? {
                jobId: "load:home:9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61",
                command: "heavy run on this computer",
                startedAt: started + 300,
                lineState: "waiting",
                waits: { computer: "this computer", ahead: 0, reason: "capacity" },
              }
            : {
                jobId: "load:home:9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61",
                command: "heavy run on this computer",
                startedAt: started + 300,
                lineState: "running",
              },
    });
    const { agent, session } = fixture;
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string);
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context as unknown as {
        crew:
          | { task_id: string; job?: string }[]
          | { changed?: { task_id: string; job?: string }[] };
      };
    };
    const row = (context: Awaited<ReturnType<typeof turn>>) =>
      (Array.isArray(context.crew) ? context.crew : (context.crew?.changed ?? [])).find(
        (entry) => entry.task_id === "deps",
      );

    const waiting = await turn("how is the install?");
    expect(row(waiting)?.job).toBe(
      `waiting in line since ${new Date(started).toISOString()}: ${INSTALL}`,
    );
    state = "running";
    const admitted = await turn("and now?");
    expect(row(admitted)?.job).toBe(`running since ${new Date(started).toISOString()}: ${INSTALL}`);
  });
});

describe("INF-1117: scope snapshots follow changes and context lifetime", () => {
  it("serves scopes again after an app restart even when the saved project is unchanged", async () => {
    const before = setup();
    const { repo } = await before.repos.setup({ kind: "adopt", path: process.cwd() });
    before.repos.configure(repo.id, { scope: "Tools for our astronomy club." });
    await before.agent.converse("What belongs here?");
    before.session.resolveNextPrompt();
    await vi.waitFor(() => expect(before.agent.isBusy()).toBe(false));
    before.agent.dispose();
    const after = setup({ db: before.db });
    await after.agent.converse("And after restarting?");
    expect(decodeContext(after.session.prompts[0] as string).project_scopes).toMatchObject({
      projects: [{ repo_id: repo.id, scope: "Tools for our astronomy club." }],
    });
    after.session.resolveNextPrompt();
    await vi.waitFor(() => expect(after.agent.isBusy()).toBe(false));
  });

  it("serves all project scopes once, then after edits, clearing, membership changes, compaction and reattachment", async () => {
    const { agent, session, repos, events, tasks } = setup();
    const { repo } = await repos.setup({ kind: "adopt", path: process.cwd() });
    // The project each repository belongs to, by its key (INF-4220).
    const project = tasks.projects.forRepo(repo.id)?.key;
    const scope = "Tools and dashboards for our astronomy club.";
    repos.configure(repo.id, { scope });
    const next = async () => {
      await agent.converse("Where does this work belong?");
      const context = decodeContext(session.prompts.at(-1) as string);
      session.resolveNextPrompt();
      await vi.waitFor(() => expect(agent.isBusy()).toBe(false));
      return context;
    };
    const snapshot = (value: string) => ({
      note: expect.any(String),
      projects: [{ repo_id: repo.id, name: repo.name, project, scope: value }],
    });
    expect((await next()).project_scopes).toEqual(snapshot(scope));
    expect((await next()).project_scopes).toBeUndefined();
    repos.configure(repo.id, { scope: "Club observing tools, not our public website." });
    expect((await next()).project_scopes).toEqual(
      snapshot("Club observing tools, not our public website."),
    );
    repos.configure(repo.id, { scope: null });
    expect((await next()).project_scopes).toEqual(snapshot("not set"));
    expect((await next()).project_scopes).toBeUndefined();
    session.emit({ type: "context_compacted" });
    // After a fold, beside what its row in repos would say of how its work merges.
    const { delivery, autonomy, rigor = "" } = repos.get(repo.id) ?? {};
    const [named] = snapshot("not set").projects;
    expect((await next()).project_scopes).toEqual({
      note: expect.any(String),
      projects: [{ ...named, delivery, autonomy, rigor }],
    });
    expect(events.some((event) => (event as { type: string }).type === "context_compacted")).toBe(
      false,
    );
    expect((await next()).project_scopes).toBeUndefined();
    // Reattached on a new conversation, which has read no scope yet.
    session.sessionId = "fm-session-reattached";
    await agent.rebind("scope-test-account");
    expect((await next()).project_scopes).toEqual(snapshot("not set"));
    const other = await repos.setup({ kind: "init", name: "website" });
    expect((await next()).project_scopes).toMatchObject({
      projects: [
        { repo_id: repo.id, scope: "not set" },
        { repo_id: other.repo.id, scope: "not set" },
      ],
    });
    repos.unregister(other.repo.id);
    expect((await next()).project_scopes).toEqual(snapshot("not set"));
    const personalPath = scratchDir("infinitary-scope-personal-");
    repos.ensurePersonal(personalPath);
    expect((await next()).project_scopes).toBeUndefined();
    const repoRows = decodeContext(session.prompts.at(-1) as string).repos as unknown as {
      changed: Record<string, unknown>[];
    };
    expect(repoRows.changed.length).toBeGreaterThan(0);
    expect(repoRows.changed.every((row) => row.scope === undefined)).toBe(true);
  });
});

describe("models by intelligence bucket (only shown on change)", () => {
  const catalog: ModelsCatalogView = {
    generatedAt: "now",
    // Quota provider id ("codex"), which QUOTA_TO_PI_PROVIDER maps to the pi
    // provider id ("openai-codex") availableModels/slotsOf speak below.
    models: [
      { provider: "codex", id: "gpt-6-astra", label: "GPT 6 Astra" },
      { provider: "codex", id: "gpt-5.6-sol", label: "GPT 5.6 Sol" },
    ],
  };
  const available = () => [
    { provider: "openai-codex", id: "gpt-6-astra" },
    { provider: "openai-codex", id: "gpt-5.6-sol" },
  ];
  const slots: Record<string, Slot> = {
    "openai-codex/gpt-6-astra": "premium",
    "openai-codex/gpt-5.6-sol": "high",
  };
  const slotsOf = (ref: { provider: string; id: string }) => {
    const slot = slots[`${ref.provider}/${ref.id}`];
    return slot ? [slot] : [];
  };

  it("shows placed models grouped by bucket on the first turn, then stays quiet until it changes", async () => {
    const { agent, session } = setup({
      availableModels: available,
      quotaModels: () => catalog,
      slotsOf,
    });
    await agent.converse("what can you route to?");
    const first = decodeContext(session.prompts[0] as string);
    expect(first.models_by_intelligence_bucket).toContain(
      "premium (On demand) (crew: never picked automatically):",
    );
    expect(first.models_by_intelligence_bucket).toContain(
      '  - openai-codex/gpt-6-astra "GPT 6 Astra" (Codex)',
    );
    expect(first.models_by_intelligence_bucket).toContain("high (Hard):");
    expect(first.models_by_intelligence_bucket).toContain(
      '  - openai-codex/gpt-5.6-sol "GPT 5.6 Sol" (Codex)',
    );
    session.emitTurnEnd("Noted.");
    session.resolveNextPrompt();
    await tick();

    await agent.converse("and now?");
    expect(decodeContext(session.prompts[1] as string)).not.toHaveProperty(
      "models_by_intelligence_bucket",
    );
    session.resolveNextPrompt();
    await tick();
  });

  it("shows the section again once a placement actually changes", async () => {
    let bucket: Slot = "high";
    const { agent, session } = setup({
      availableModels: available,
      quotaModels: () => catalog,
      slotsOf: (ref) =>
        ref.provider === "openai-codex" && ref.id === "gpt-5.6-sol" ? [bucket] : [],
    });
    await agent.converse("what can you route to?");
    expect(session.prompts[0]).toContain("high (Hard):");
    session.emitTurnEnd("Noted.");
    session.resolveNextPrompt();
    await tick();

    bucket = "medium";
    await agent.converse("and now?");
    expect(decodeContext(session.prompts[1] as string).models_by_intelligence_bucket).toContain(
      "medium (Normal):",
    );
    session.resolveNextPrompt();
    await tick();
  });

  it("omits an off (unassigned) model from every bucket", async () => {
    const { agent, session } = setup({
      availableModels: available,
      quotaModels: () => catalog,
      slotsOf: () => [],
    });
    await agent.converse("what can you route to?");
    expect(session.prompts[0]).toContain("none placed; settings > models assigns a bucket");
    session.resolveNextPrompt();
    await tick();
  });

  it("lists an offering under every bucket it is placed in", async () => {
    const { agent, session } = setup({
      availableModels: available,
      quotaModels: () => catalog,
      slotsOf: (ref) =>
        ref.provider === "openai-codex" && ref.id === "gpt-5.6-sol" ? ["high", "medium"] : [],
    });
    await agent.converse("what can you route to?");
    const first = session.prompts[0] as string;
    expect(first).toContain("high (Hard):");
    expect(first).toContain("medium (Normal):");
    expect(first.match(/openai-codex\/gpt-5\.6-sol/g)).toHaveLength(2);
    session.resolveNextPrompt();
    await tick();
  });
});

describe("the idle ladder's standing line in the context block", () => {
  it("every captain turn sees a stalled task's line, and a moving one carries none", () => {
    const { agent, tasks } = setup({
      seedTasks: [
        { id: "stuck", title: "Stuck one", status: "completed" },
        { id: "fine", title: "Fine one", status: "completed" },
      ],
    });
    const now = Date.now();
    // The ladder has acted on "stuck": idle 1 h 20 m, and two wakes went out.
    tasks.turns.recordRecovery("stuck", {
      rung: 2,
      count: 2,
      at: now - 30 * 60_000,
      idleSince: now - 80 * 60_000,
    });
    const crew = decodeContext(agent.buildContextBlock()).crew as Array<{
      task_id: string;
      stalled?: string;
    }>;
    // The time it began, which the next input does not resend (INF-1712).
    expect(crew.find((entry) => entry.task_id === "stuck")?.stalled).toBe(
      `idle since ${new Date(now - 80 * 60_000).toISOString()} · 2 wakes`,
    );
    expect(crew.find((entry) => entry.task_id === "fine")).not.toHaveProperty("stalled");
  });
});

// INF-5123 finding 3: a start on the model asked for wakes no one, so the
// crew list the first mate already receives names each task's model.
describe("the crew list names each started task's model", () => {
  it("carries the model a task runs on, and none for a task with no model recorded", () => {
    const { agent } = setup({
      seedTasks: [
        {
          id: "on-sol",
          title: "Repair the batch",
          status: "running",
          model: { provider: "openai-codex", id: "gpt-6.2-sol" },
        },
        { id: "unrecorded", title: "Read the logs", status: "running" },
      ],
    });
    const crew = decodeContext(agent.buildContextBlock()).crew as Array<{
      task_id: string;
      model?: string;
    }>;
    expect(crew.find((entry) => entry.task_id === "on-sol")?.model).toBe(
      "openai-codex/gpt-6.2-sol",
    );
    expect(crew.find((entry) => entry.task_id === "unrecorded")).not.toHaveProperty("model");
  });
});

/**
 * INF-1712 (the captain, on INF-1699's finding 1: "a wake carries only what
 * changed; the roster lists running and idle tasks with the backlog
 * reachable by lookup; directions and projects go once per conversation;
 * after a fold the first mate re-reads open asks and cards from the app"),
 * the last changed by INF-16820: the fold's own context lists them.
 */
describe("INF-1712: a context carries what changed, and a fold's context brings open work back", () => {
  const SAVED = [
    "project_scopes",
    "repos",
    "crew",
    "backlog",
    "open_cards",
    "directions",
    "quota",
    "captain_time_zone",
    "self_source",
    "models_by_intelligence_bucket",
  ];
  const turn = async (
    { agent, session }: { agent: FirstmateAgent; session: FakeSession },
    words: string,
  ) => {
    await agent.converse(words);
    const context = decodeContext(session.prompts.at(-1) as string);
    session.emitTurnEnd("Noted.");
    session.resolveNextPrompt();
    await tick();
    return context;
  };

  it("serves the saved facts once, nothing saved on an unchanged wake, and one row per change", async () => {
    const fixture = setup({
      knowledge: true,
      seedTasks: [
        { id: "t1", title: "Steady the meter", status: "running" },
        { id: "t2", title: "Fix the gauge", status: "idle" },
        { id: "later", title: "Polish the dial", status: "queued" },
      ],
    });
    const { agent, repos, tasks, knowledge } = fixture;
    if (!knowledge) throw new Error("No knowledge.");
    await repos.setup({ kind: "adopt", path: process.cwd() });
    knowledge.directions.change({
      op: "add",
      id: "squash",
      text: "Always squash-merge.",
      reason: "the captain said so",
    });

    const first = await turn(fixture, "what is going on?");
    expect(first.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    for (const name of ["project_scopes", "repos", "crew", "backlog", "directions", "quota"]) {
      expect(first).toHaveProperty(name);
    }
    expect(first.crew.map((row) => row.task_id).sort()).toEqual(["t1", "t2"]);
    expect(String(first.directions)).toContain("Always squash-merge.");

    const second = await turn(fixture, "and now?");
    expect(second.delivery).toBe(DELIVERY_CHANGES);
    for (const name of SAVED) expect(second).not.toHaveProperty(name);

    // One task moved: one row. One closed: its id, removed.
    tasks.close("t2", { status: "done", reason: "merged", actor: "captain" });
    const third = await turn(fixture, "anything new?");
    expect(third.crew).toEqual({ removed: ["t2"] });
    expect(third).not.toHaveProperty("repos");

    // A direction revised or retired reaches the next input whole; the set
    // emptied clears it.
    knowledge.directions.change({
      op: "retire",
      id: "squash",
      reason: "the captain took it back",
    });
    const fourth = await turn(fixture, "still squash?");
    expect(fourth.directions === undefined && fourth.removed_sections === undefined).toBe(false);
    expect(JSON.stringify(fourth)).not.toContain("Always squash-merge.");
  });

  // INF-8684's fix 2, the captain's pick "Send only the changed open_asks rows
  // on each wake, as crew and cards already are": an open message that did not
  // change is not sent again, and one that ended goes as its id, removed.
  it("sends an open message once, then only when it changes or ends", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    const { tasks } = fixture;
    for (const id of ["ask-0", "ask-1", "ask-2"]) {
      tasks.capture.openAsk({ id, text: `Keep the meter steady (${id})` });
      tasks.capture.attachAsk(id, "t1", "tool:steer_crewmate");
      tasks.capture.closeAsk(id, "closed");
    }
    const asksOf = (context: Record<string, unknown>) => context.open_asks as unknown;
    const first = await turn(fixture, "what is open?");
    expect(first.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(asksOf(first)).toEqual(
      expect.arrayContaining(
        ["ask-0", "ask-1", "ask-2"].map((id) =>
          expect.objectContaining({ ask_id: id, state: "working" }),
        ),
      ),
    );
    expect(String(first.open_asks_note)).toContain("infinitary-task-axi open-work reads every one");

    const second = await turn(fixture, "and now?");
    expect(second.delivery).toBe(DELIVERY_CHANGES);
    expect(JSON.stringify(asksOf(second) ?? {})).not.toMatch(/ask-[012]/);
    expect(second).not.toHaveProperty("open_asks_note");

    tasks.capture.markAnswered("ask-1", null);
    const third = await turn(fixture, "anything new?");
    expect((asksOf(third) as { removed?: string[] }).removed).toContain("ask-1");
    expect(JSON.stringify(asksOf(third))).not.toMatch(/ask-[02]/);
  });

  // INF-16819: on the measured day the note's words went again each time the
  // count of older messages moved; the count now goes alone.
  it("sends the count of unlisted older messages without the note when only the count moves", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    const { tasks } = fixture;
    const open = (count: number, from: number) => {
      for (let n = from; n < from + count; n += 1) {
        tasks.capture.openAsk({ id: `ask-${n}`, text: `Keep the meter steady (${n})` });
        tasks.capture.attachAsk(`ask-${n}`, "t1", "tool:steer_crewmate");
        tasks.capture.closeAsk(`ask-${n}`, "closed");
      }
    };
    open(OPEN_ASKS_LISTED + 2, 0);
    const first = await turn(fixture, "what is open?");
    // The message this turn handles is open too (INF-1746 R2).
    expect(first.open_asks_unlisted).toBe("3 more, older, are not listed.");
    expect(String(first.open_asks_note)).not.toContain("more, older");

    open(1, OPEN_ASKS_LISTED + 2);
    const second = await turn(fixture, "and now?");
    expect(second.open_asks_unlisted).toBe("4 more, older, are not listed.");
    expect(second).not.toHaveProperty("open_asks_note");
  });

  it("re-serves everything after a fold, with the recovery, until an input carrying it is read", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    const { repo } = await fixture.repos.setup({ kind: "adopt", path: process.cwd() });
    fixture.repos.configure(repo.id, {
      delivery: "local-only",
      autonomy: false,
      rigor: "reviewed",
    });
    await turn(fixture, "hello");
    expect(await turn(fixture, "again")).not.toHaveProperty("recovery");

    fixture.session.emit({ type: "context_compacted" });
    const folded = await turn(fixture, "after the fold");
    expect(folded.delivery).toBe(inSeatCommands(DELIVERY_COMPACT));
    expect(folded.recovery).toBe(FOLD_RECOVERY);
    expect(folded.crew.map((row) => row.task_id)).toEqual(["t1"]);
    expect(folded).toMatchObject({
      project_scopes: {
        projects: [
          { repo_id: repo.id, delivery: "local-only", autonomy: false, rigor: "reviewed" },
        ],
      },
    });
    expect(folded).not.toHaveProperty("repos");

    const next = await turn(fixture, "and then?");
    expect(next).not.toHaveProperty("recovery");
    expect(next).not.toHaveProperty("repos");
    expect(next).not.toHaveProperty("project_scopes");

    // A setting that changes reaches both places that say it.
    fixture.repos.configure(repo.id, { delivery: "direct-pr" });
    const moved = await turn(fixture, "and since?");
    expect(moved.repos).toEqual({
      changed: [expect.objectContaining({ repo_id: repo.id, delivery: "direct-pr" })],
    });
    expect(projectRows(moved)).toEqual([
      expect.objectContaining({ repo_id: repo.id, delivery: "direct-pr", rigor: "reviewed" }),
    ]);
  });

  // INF-16813's plan, on the captain's words "need to make sure after compact the first mate
  // still has at least the same instructions as a fresh new session": the context after a fold
  // may say a row as a line, and says everything else as a new session's first context does.
  it("serves after a fold every section and instruction a new session starts on, with only rows shortened to lines", async () => {
    const seats = {
      seedTasks: [
        { id: "t1", title: "Steady the meter", status: "running" },
        { id: "t2", title: "Fix the gauge", status: "idle" },
        { id: "t3", title: "Oil the hinge", status: "idle" },
        { id: "later", title: "Polish the dial", status: "queued" },
      ] satisfies TaskSeed[],
      seedCards: [crewCard("card-t3-1", "t3", "Which oil?", "<p>Two oils would do.</p>")],
      knowledge: true,
      now: () => Date.parse("2026-12-22T08:43:41.544Z"),
    };
    const direct = ({ knowledge }: ReturnType<typeof setup>) =>
      knowledge?.directions.change({
        op: "add",
        id: "squash",
        text: "Always squash-merge.",
        reason: "the captain said so",
      });
    const history = setup(seats);
    direct(history);
    await history.repos.setup({ kind: "adopt", path: process.cwd() });
    await turn(history, "what is going on?");
    history.tasks.close("t2", { status: "done", reason: "merged", actor: "captain" });
    expect((await turn(history, "anything new?")).delivery).toBe(DELIVERY_CHANGES);
    history.session.emit({ type: "context_compacted" });
    const folded = await turn(history, "after the fold");

    const fresh = setup(seats);
    direct(fresh);
    await fresh.repos.setup({ kind: "adopt", path: process.cwd() });
    fresh.tasks.close("t2", { status: "done", reason: "merged", actor: "captain" });
    const first = await turn(fresh, "after the fold");

    // Each setup has its own home folder and repository id.
    const saved = (context: Record<string, unknown>) => {
      let text = JSON.stringify(
        Object.fromEntries(
          Object.entries(context).filter(([name]) => !CONTEXT_TURN_ONLY.includes(name)),
        ),
      );
      const { projects } = context.project_scopes as { projects: { repo_id: string }[] };
      for (const { repo_id } of projects) text = text.replaceAll(repo_id, "the-repo");
      text = text.replaceAll(dirname(String(context.self_source)), "the-home");
      return JSON.parse(text) as Record<string, unknown>;
    };
    const after = saved(folded);
    const start = saved(first);
    for (const name of ["project_scopes", "repos", "crew", "backlog", "quota", "directions"])
      expect(start).toHaveProperty(name);
    const idsOf = (rows: unknown, id: string) =>
      ((rows ?? []) as Record<string, unknown>[]).map((row) => row[id]);
    for (const [name, value] of Object.entries(start)) {
      if (name === "directions") {
        expect(typeof after[name], "one table after a fold").toBe("object");
        expect(readDirections(after[name])).toEqual(readDirections(value));
        continue;
      }
      if (name === "project_scopes") {
        const { note, projects } = value as { note: string; projects: Record<string, unknown>[] };
        const joined = after[name] as { note: string };
        expect(joined.note).toBe(note);
        // Each project's scope, beside what its row in repos says of how its work merges.
        expect(projectRows(after)).toEqual(
          projects.map((project) => {
            const row = (start.repos as Record<string, unknown>[]).find(
              ({ repo_id }) => repo_id === project.repo_id,
            );
            const { delivery, autonomy, rigor = "" } = row ?? {};
            return { ...project, delivery, autonomy, rigor };
          }),
        );
        continue;
      }
      if (name === "repos") {
        expect(
          [...idsOf(after[name], "repo_id"), ...idsOf(projectRows(after), "repo_id")].sort(),
        ).toEqual(idsOf(value, "repo_id").sort());
        continue;
      }
      const lines = CONTEXT_LINES[name];
      // The longer conversation has more open messages, and its note says all of them are listed.
      if (name.startsWith("open_asks")) continue;
      if (!lines) {
        expect(after[name], name).toEqual(value);
        continue;
      }
      const id = CONTEXT_LINE_IDS[name] ?? (CONTEXT_ROW_IDS[name] as string);
      const rows = value as Record<string, unknown>[];
      expect(idsOf(rows, id)).not.toContain(undefined);
      expect([...idsOf(after[name], id), ...idsOf(after[lines], id)].sort(), name).toEqual(
        idsOf(rows, id).sort(),
      );
      for (const row of (after[name] ?? []) as Record<string, unknown>[])
        expect(rows, name).toContainEqual(row);
    }
    // Every rule the new session's delivery words and message note state is stated after a fold.
    const rules = (text: unknown) =>
      String(text)
        .replace(/^complete[^:]*: /, "")
        .split(". ");
    for (const rule of rules(first.delivery)) expect(String(folded.delivery)).toContain(rule);
    const ending = "Each ends on its own accepted answering card;";
    expect(String(first.open_asks_note)).toContain(ending);
    expect(String(folded.open_asks_note)).toContain(ending);
    // The conversation goes on in the session it had, so its prompt and tools are the ones served.
    expect(history.specs).toHaveLength(1);
    expect(history.session.served.at(-1)).toEqual(fresh.session.served.at(-1));
  });

  // INF-16820's plan: "one line per unclosed task (key, status, short title, what it waits
  // on)", "the full row for running or flagged tasks", "open cards and asks one line each",
  // and an idle task's full row "arrives whole on its first change after the fold".
  it("says a quiet task, a card and a message as one line after a fold, and sends the row whole on its first change", async () => {
    const seats = {
      seedTasks: [
        { id: "t1", title: "Steady the meter", status: "running" },
        { id: "t2", title: "Fix the gauge", status: "idle" },
        { id: "t3", title: "Oil the hinge", status: "idle" },
        { id: "t4", title: "Paint the case", status: "idle" },
        { id: "t5", title: "Weigh the crates", status: "idle" },
        { id: "parked", title: "Pick a dial", status: "queued", gate: { kind: "captain" } },
      ] satisfies TaskSeed[],
      seedCards: [
        {
          ...crewCard("card-t3-1", "t3", "Which oil?", "<p>Two oils would do.</p>"),
          actions: [
            { id: "thin", label: "Thin oil", default: true },
            { id: "thick", label: "Thick oil" },
          ],
        },
      ],
    };
    const fixture = setup(seats);
    const { tasks } = fixture;
    for (let n = 0; n < OPEN_ASKS_LISTED + 2; n += 1) {
      tasks.capture.openAsk({ id: `ask-${n}`, text: `Keep the meter steady (${n})` });
      tasks.capture.attachAsk(`ask-${n}`, "t1", "tool:steer_crewmate");
      tasks.capture.closeAsk(`ask-${n}`, "closed");
    }
    // A restart t2 carried on from is history, as is one t5 reported after; the one t4 has not
    // carried on from is under way.
    tasks.note("t5", "Has not carried on after the app reopened: out of reach.", {
      news: false,
      data: { restartOutcome: { outcome: "waiting", reason: "out of reach" } },
    });
    vi.setSystemTime(Date.now() + 60_000);
    tasks.turns.recordReport("t5", { text: "Weighed them all." });
    tasks.note("t2", RESTART_RESUMED_WORDS, {
      news: false,
      data: { restartOutcome: { outcome: "resumed" } },
    });
    tasks.note("t4", "Has not carried on after the app reopened: out of reach.", {
      news: false,
      data: { restartOutcome: { outcome: "waiting", reason: "out of reach" } },
    });
    const first = await turn(fixture, "what is going on?");
    expect(first.crew.map((row) => row.task_id).sort()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    fixture.session.emit({ type: "context_compacted" });
    const folded = (await turn(fixture, "after the fold")) as Record<string, unknown>;
    const whole4 = first.crew.find((row) => row.task_id === "t4") as Record<string, unknown>;
    const [row1, row4] = folded.crew as Record<string, unknown>[];
    expect([row1?.task_id, row4?.task_id]).toEqual(["t1", "t4"]);
    // The context's size limit, 38,000 tokens: whole rows name their fields once, as one table, and lose none.
    expect(Object.keys(row1 ?? {})).toEqual(Object.keys(row4 ?? {}));
    expect(row1?.restart).toBe("");
    for (const [field, value] of Object.entries(whole4))
      expect(row4?.[field]).toEqual(typeof value === "object" ? JSON.stringify(value) : value);
    // Read a quiet task before acting on it (the plan's third point): said beside its line.
    expect(folded.crew_lines_note).toMatch(/Before you steer.*read it with .*tasks/);
    // As many instructions as a new session's: an unstarted task that waits on the captain is
    // only counted, so no word after a fold may call the listed sections the whole of it.
    expect(folded.backlog).toEqual([expect.objectContaining({ unstarted: 1, waiting_on_you: 1 })]);
    for (const section of ["crew", "firstmate_tasks", "open_card_lines", "open_ask_lines"])
      expect(folded.crew_lines_note).toMatch(new RegExp(`\\b${section}\\b`));
    expect(folded.crew_lines_note).toMatch(/waiting_on_you, read them with .*tasks.*backlog_note/);
    expect(folded.recovery).toMatch(/no list read first, but the one backlog_note names/);
    expect(first).not.toHaveProperty("crew_lines_note");
    const line = (id: string, title: string, waits_on: string) => ({
      key: tasks.get(id)?.key || id,
      title,
      waits_on,
    });
    expect(folded.crew_lines).toHaveLength(3);
    expect(folded.crew_lines).toEqual(
      expect.arrayContaining([
        line("t2", "Fix the gauge", ""),
        line("t5", "Weigh the crates", ""),
        line("t3", "Oil the hinge", "its open card"),
      ]),
    );
    expect(folded).not.toHaveProperty("open_cards");
    expect(folded.open_card_lines).toEqual([
      {
        card_id: "card-t3-1",
        kind: "decision",
        task: tasks.get("t3")?.key || "t3",
        title: "Which oil?",
        state: "on_stack",
      },
    ]);
    // Every open message, past the newest few a new conversation lists.
    expect(folded).not.toHaveProperty("open_asks");
    expect(folded).not.toHaveProperty("open_asks_unlisted");
    const words = (folded.open_ask_lines as { words: string }[]).map((row) => row.words);
    for (let n = 0; n < OPEN_ASKS_LISTED + 2; n += 1)
      expect(words).toContain(`Keep the meter steady (${n})`);

    // Nothing moved: no line is taken back, the note stands and no row follows.
    const still = (await turn(fixture, "and now?")) as Record<string, unknown>;
    expect(still.removed_sections ?? []).not.toContain("crew_lines_note");
    expect(still).not.toHaveProperty("crew");
    expect(JSON.stringify(still.open_asks ?? {})).not.toMatch(/ask-\d/);

    tasks.updateFields("t2", { title: "Fix the pressure gauge" }, "firstmate");
    const moved = (await turn(fixture, "anything new?")) as Record<string, unknown>;
    const whole = first.crew.find((row) => row.task_id === "t2") as Record<string, unknown>;
    expect(moved.crew).toEqual({ changed: [{ ...whole, title: "Fix the pressure gauge" }] });
    tasks.updateFields("t2", { title: "Fix the oil gauge" }, "firstmate");
    const again = (await turn(fixture, "and again?")) as Record<string, unknown> as {
      crew: { changed: object[] };
    };
    expect(Object.keys(again.crew.changed[0] ?? {}).sort()).toEqual(["task_id", "title"]);
  });

  // INF-16820's approved plan: "one line per unclosed task (key, status, short title, what it
  // waits on); the full row for tasks that are running or flagged". On the live record 75 idle
  // tasks whose heavy run waited in a full line went whole, and took the context past its limit.
  it("says every idle task whose heavy run waits in a full line as a line, and keeps running and flagged ones whole", async () => {
    const idle = Array.from({ length: 75 }, (_, n) => `queued-${n}`);
    const waiting = new Set([
      ...idle,
      "no-job",
      "owed",
      "running-in-line",
      "carded",
      "stopped",
      "one-of-two",
    ]);
    const jobs = new Set([...waiting, "job-alone"].filter((id) => id !== "no-job"));
    const joined = Date.now();
    const fixture = setup({
      seedTasks: [
        ...[...idle, "no-job", "carded", "job-alone", "stopped", "one-of-two", "quiet"].map(
          (id) => ({
            id,
            title: `Check ${id}`,
            status: "idle" as const,
          }),
        ),
        { id: "running-in-line", title: "Run the suite", status: "running" },
        // Each reported a version ready, which only the first mate can start the review of.
        { id: "owed", title: "Ship the upload", status: "idle" },
        {
          id: "owed-blocked",
          title: "Ship the listing",
          status: "idle",
          blockedBy: ["quiet"],
        },
      ],
      seedCards: [
        {
          ...crewCard("card-carded-1", "carded", "Which suite?", "<p>Two would do.</p>"),
          actions: [
            { id: "short", label: "Short one", default: true },
            { id: "long", label: "Long one" },
          ],
        },
      ],
      hasRunningJobs: (id) => jobs.has(id),
      oldestRunningJob: (id) =>
        jobs.has(id)
          ? {
              jobId: `job-${id}`,
              command: "infinitary-load-axi run -- pnpm test",
              startedAt: joined,
            }
          : undefined,
      // The task's oldest run, whatever its state: "one-of-two" has it running and a second waiting.
      oldestLineJob: (id) =>
        !waiting.has(id) && !jobs.has(id)
          ? undefined
          : {
              jobId: `load:home:run-${id}`,
              command: "heavy run on this computer",
              startedAt: joined,
              ...(waiting.has(id) && id !== "one-of-two"
                ? {
                    lineState: "waiting",
                    waits: { computer: "this computer", ahead: 40, reason: "line" },
                  }
                : { lineState: "running" }),
            },
      lineRun: (id): LoadRun | undefined =>
        waiting.has(id)
          ? {
              id: `run-${id}`,
              taskId: id,
              demand: { cpu: 6, memoryBytes: 8 * 1024 ** 3 },
              state: "waiting",
              ahead: 40,
              reason: "line",
              ageMs: Date.now() - joined,
            }
          : undefined,
    });
    const { tasks, session } = fixture;
    const head = "9c2e4b1a7d3f5e6c8b0a1d2e3f4a5b6c7d8e9f01";
    for (const id of ["owed", "owed-blocked"]) {
      tasks.updateFields(id, { policies: { rigor: "reviewed" } }, "captain");
      seedDelivery(tasks, id, {
        validationHead: head,
        liveValidation: internalUploadAsked(head, joined),
      });
    }
    tasks.turns.recordReport("queued-0", {
      text: "The suite waits in line.",
      declared: { checkBack: { minutes: 30, waitingFor: "the suite to finish" } },
    });
    tasks.note("stopped", "Has not carried on after the app reopened: out of reach.", {
      news: false,
      data: { restartOutcome: { outcome: "waiting", reason: "out of reach" } },
    });
    await turn(fixture, "hello");
    session.emit({ type: "context_compacted" });
    const folded = (await turn(fixture, "after the fold")) as Record<string, unknown>;
    // A job alone runs, and so does one beside a second run that waits; a turn runs, waiting run
    // or not; a restart not carried on is flagged.
    expect((folded.crew as { task_id: string }[]).map((row) => row.task_id).sort()).toEqual([
      "job-alone",
      "one-of-two",
      "running-in-line",
      "stopped",
    ]);
    const key = (id: string) => tasks.get(id)?.key || id;
    const waits = Object.fromEntries(
      (folded.crew_lines as { key: string; waits_on: string }[]).map((row) => [
        row.key,
        row.waits_on,
      ]),
    );
    expect(waits).toEqual({
      ...Object.fromEntries([...idle, "no-job"].map((id) => [key(id), "the heavy-run line"])),
      [key("carded")]: "its open card; the heavy-run line",
      [key("owed")]: "waiting for its Careful review; the heavy-run line",
      [key("owed-blocked")]: `${key("quiet")}; waiting for its Careful review`,
      [key("quiet")]: "",
    });

    // The run starts: its wait ends, so the row comes whole, its job under way.
    waiting.delete("queued-3");
    const started = (await turn(fixture, "anything new?")) as Record<string, unknown>;
    const { changed } = started.crew as { changed: Record<string, unknown>[] };
    expect(changed).toEqual([
      expect.objectContaining({ task_id: "queued-3", title: "Check queued-3", status: "idle" }),
    ]);
    expect(changed[0]?.job).toMatch(/^running since /);
    expect(changed[0]).not.toHaveProperty("line_wait");
  });

  // INF-16820's approved plan: a task's line says what it waits on. The line stands until the
  // row changes, so what it says must stay true until then, or end with something else served.
  it("words a line's wait so it stays true while the line stands", async () => {
    const fixture = setup({
      seedTasks: [
        { id: "t1", title: "Oil the hinge", status: "idle" },
        { id: "t2", title: "Pin the runner", status: "idle" },
        { id: "t3", title: "Paint the case", status: "idle" },
      ],
      seedCards: [
        {
          ...crewCard("card-t1-1", "t1", "Which oil?", "<p>Two oils would do.</p>"),
          actions: [
            { id: "thin", label: "Thin oil", default: true },
            { id: "thick", label: "Thick oil" },
          ],
        },
      ],
    });
    const { tasks, supervisor, session } = fixture;
    const park = (id: string, stop?: string) =>
      tasks.starts.setQueued(id, "unqueue-task", {
        actor: "crewmate",
        reason: "Parked.",
        ...(stop ? { stop: { by: "crewmate" as const, why: "No reply yet", until: stop } } : {}),
      });
    expect(park("t2", "a reply lands")).toMatchObject({ ok: true, changed: true });
    expect(park("t3")).toMatchObject({ ok: true, changed: true });
    await turn(fixture, "hello");
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    session.emit({ type: "context_compacted" });
    const folded = (await turn(fixture, "after the fold")) as Record<string, unknown>;
    const key = (id: string) => tasks.get(id)?.key || id;
    const waits = Object.fromEntries(
      (folded.crew_lines as { key: string; waits_on: string }[]).map((row) => [
        row.key,
        row.waits_on,
      ]),
    );
    // Neither backlog line says how long it stood.
    expect(waits).toEqual({
      [key("t1")]: "its open card",
      [key("t2")]: "backlog: a reply lands",
      [key("t3")]: "backlog",
    });
    expect(folded.open_card_lines).toEqual([
      expect.objectContaining({ card_id: "card-t1-1", kind: "decision", task: key("t1") }),
    ]);

    // The card's end is served by the card's id, which ends the wait on it.
    supervisor.closeCard("card-t1-1", { kind: "crewmate", taskId: "t1" }, "Oiled it already");
    const closed = (await turn(fixture, "and now?")) as Record<string, unknown>;
    expect(closed.open_cards).toEqual({ removed: ["card-t1-1"] });
  });

  // INF-16813's approved plan, part 2: "Keep the delivery view when the
  // session resumes the same conversation id and its client transcript is
  // intact. Still reset for a new id (a renewal, a move, a context
  // recovery), a fresh start and an app restart."
  it("keeps what the conversation read across a reopen of the same id, and serves it whole on a new id or a rewritten transcript", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    await fixture.repos.setup({ kind: "adopt", path: process.cwd() });
    expect((await turn(fixture, "hello")).delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));

    await fixture.agent.rebind("second-account");
    const reopened = await turn(fixture, "after the reopen");
    expect(reopened.delivery).toBe(DELIVERY_CHANGES);
    for (const name of SAVED) expect(reopened).not.toHaveProperty(name);

    fixture.session.sessionId = "fm-session-renewed";
    await fixture.agent.rebind("third-account");
    const renewed = await turn(fixture, "in the new conversation");
    expect(renewed.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(renewed).toHaveProperty("repos");

    expect(await fixture.agent.releaseConversation()).toBe(true);
    const rewritten = await turn(fixture, "after the sweep");
    expect(rewritten.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(rewritten).toHaveProperty("repos");
  });

  it("steers the recovery into a turn a fold interrupts, and never redelivers it as the captain's words", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    const { agent, session, db } = fixture;
    await agent.converse("keep going");
    // Pi's overflow recovery: the fold retries the turn's request.
    session.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    expect(session.steers).toHaveLength(1);
    const steered = decodeContext(session.steers[0] as string);
    expect(steered.delivery).toBe(inSeatCommands(DELIVERY_COMPACT));
    expect(steered.recovery).toBe(FOLD_RECOVERY);
    expect(steered.crew.map((row) => row.task_id)).toEqual(["t1"]);
    session.emitTurnEnd("Read it back.");
    session.resolveNextPrompt();
    await tick();
    // Read inside the turn: the next input is changes only.
    await agent.converse("next");
    expect(decodeContext(session.prompts.at(-1) as string).delivery).toBe(DELIVERY_CHANGES);
    session.emitTurnEnd("ok");
    session.resolveNextPrompt();
    await tick();

    // A recovery steer the run never read is the app's own: nothing is
    // parked as the captain's, and the next input carries it instead.
    session.holdSteers();
    await agent.converse("one more");
    session.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    session.emitTurnEnd("ok");
    session.resolveNextPrompt();
    await tick();
    const parked = db
      .prepare("SELECT COUNT(*) AS n FROM inbox WHERE delivered_at IS NULL")
      .get() as { n: number };
    expect(parked.n).toBe(0);
    session.readSteers();
    await agent.converse("after");
    const after = decodeContext(session.prompts.at(-1) as string);
    expect(after.recovery).toBe(FOLD_RECOVERY);
    expect(after.delivery).toBe(inSeatCommands(DELIVERY_COMPACT));
    session.emitTurnEnd("ok");
    session.resolveNextPrompt();
    await tick();
  });

  // INF-1746 R45: a captain steer queued before the fold is a change against
  // the old view; read after the recovery, it puts its stale facts back, so
  // the next wake must correct them.
  it("corrects what a captain steer queued before a fold puts back after the recovery", async () => {
    const fixture = setup({ knowledge: true });
    const { agent, session, knowledge } = fixture;
    if (!knowledge) throw new Error("No knowledge.");
    knowledge.directions.change({
      op: "add",
      id: "squash",
      text: "Always squash-merge.",
      reason: "the captain said so",
    });
    await turn(fixture, "hello");
    session.holdSteers();
    await agent.converse("keep going");
    knowledge.directions.change({
      op: "add",
      id: "rebase",
      text: "Rebase before review.",
      reason: "the captain said so",
    });
    await agent.converse("and one more thing");
    await tick();
    const captain = session.steers.at(-1) as string;
    expect(String(decodeContext(captain).directions)).toContain("Rebase before review.");
    knowledge.directions.change({ op: "retire", id: "rebase", reason: "the captain took it back" });
    session.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    const recovery = session.steers.at(-1) as string;
    expect(decodeContext(recovery).recovery).toBe(FOLD_RECOVERY);
    expect(JSON.stringify(decodeContext(recovery).directions)).toContain("Always squash-merge.");
    expect(JSON.stringify(decodeContext(recovery).directions)).not.toContain(
      "Rebase before review.",
    );
    // The recovery is read first, then the captain's older steer.
    session.readSteers();
    session.emitTurnEnd("Read it back.");
    session.resolveNextPrompt();
    await tick();
    const next = await turn(fixture, "anything new?");
    expect(next.delivery).toBe(DELIVERY_CHANGES);
    expect(next).not.toHaveProperty("recovery");
    expect(readDirections(next.directions).rows.map((row) => row.text)).toEqual([
      "Always squash-merge.",
    ]);
    expect(await turn(fixture, "and now?")).not.toHaveProperty("directions");
  });

  // A fold after the turn's last request, its input read, is the turn's
  // end: a steer then would start a model request of its own (the 48k
  // custom model journey), so the recovery waits for the next input.
  it("steers nothing into a turn whose fold follows its last request, and serves the recovery next", async () => {
    const fixture = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
    });
    const { agent, session } = fixture;
    await agent.converse("noted?");
    session.emit({ type: "context_compacted" });
    await tick();
    expect(session.steers).toHaveLength(0);
    session.emitTurnEnd("Noted.");
    session.resolveNextPrompt();
    await tick();
    const next = await turn(fixture, "and the rest?");
    expect(next.recovery).toBe(FOLD_RECOVERY);
    expect(next.delivery).toBe(inSeatCommands(DELIVERY_COMPACT));
  });

  it("reads back every open message and card, past the context's limit and without a task", async () => {
    const { agent, specs, supervisor, tasks } = setup({
      seedTasks: [{ id: "t1", title: "Steady the meter", status: "running" }],
      seedCards: [
        {
          ...crewCard("card-t1-1", "t1", "Which retry?", "<p>Two ways to retry.</p>"),
          actions: [
            { id: "fast", label: "Retry fast", default: true },
            { id: "slow", label: "Retry slow" },
          ],
        },
      ],
    });
    const count = OPEN_ASKS_LISTED + 2;
    for (let index = 0; index < count; index += 1) {
      tasks.capture.openAsk({
        id: `ask-${index}`,
        text: `Message ${index}: ${"keep the meter steady ".repeat(40)}`,
      });
      tasks.capture.attachAsk(`ask-${index}`, "t1", "tool:steer_crewmate");
      tasks.capture.closeAsk(`ask-${index}`, "closed");
    }
    const loose = supervisor.addFirstmateCard({
      title: "A note of mine",
      body: "<p>The dial is fine.</p>",
      actions: [],
    });
    // The captain's reply sent its card's settings beside the words (INF-1746 R3).
    const settings = [{ name: "speed", values: ["slow"], changed: true }];
    supervisor.cardActions.replyToCard(
      "card-t1-1",
      "what about the slow one?",
      undefined,
      undefined,
      settings,
    );
    const replied = replyWithSettings("what about the slow one?", settings);
    await agent.converse({ text: "what is open?", images: [pngImage] });
    const read = toolsOf(specs).get("open_work");
    // Each answer opens with when it was read, then the record.
    const textOf = (result: Awaited<ReturnType<NonNullable<typeof read>["execute"]>> | undefined) =>
      (result?.content[0] as { text?: string } | undefined)?.text ?? "";
    const jsonOf = (text: string) => JSON.parse(text.slice(text.indexOf("\n") + 1));
    const overview = jsonOf(textOf(await read?.execute("o1", {})));
    // Every message is its own row, past the context's limit (INF-6115).
    // The message this turn is handling is listed too (INF-1746 R2), though
    // the answer check judges it only once its turn closes.
    expect(overview.asks).toHaveLength(count + 1);
    const current = overview.asks[count];
    expect(current).toMatchObject({ state: IN_TURN, words: "what is open?" });
    expect(
      decodeContext(agent.buildContextBlock()).open_asks as unknown as unknown[],
    ).toContainEqual(expect.objectContaining({ ask_id: current.ask_id, state: IN_TURN }));
    expect(overview.asks[0].ask_id).toBe("ask-0");
    expect(overview.asks[0].words).toMatch(/^Message 0: keep the meter steady/);
    expect(overview.asks[0].whole).toBe("ask ask-0");
    expect(overview.asks[0].work).toEqual([
      expect.objectContaining({ task_id: "t1", status: "active" }),
    ]);
    const cards = overview.cards as Array<Record<string, unknown>>;
    expect(cards.map((card) => card.card_id).sort()).toEqual(["card-t1-1", loose].sort());
    expect(cards.find((card) => card.card_id === "card-t1-1")).toMatchObject({
      task_id: "t1",
      actions: [
        { id: "fast", label: "Retry fast", default: true },
        { id: "slow", label: "Retry slow" },
        { id: DECLINE_ACTION_ID, label: DECLINE_LABEL },
      ],
      waits_on: "its author's answer",
      unanswered: replied,
    });

    // INF-8684 fix 1: a fold reads the index, one short row per message and
    // card, while the overview and each whole message or card stay a read away.
    const indexText = textOf(await read?.execute("i1", { index: true }));
    const indexRows = indexText
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line));
    expect(indexText).toContain(`asks (${count + 1}):`);
    expect(indexText).toContain("cards (2):");
    expect(indexRows[0]).toEqual({
      ask_id: "ask-0",
      sent: overview.asks[0].sent,
      words: "Message 0: keep the meter steady keep the meter steady keep the meter steady kee…",
      whole: "ask ask-0",
      state: overview.asks[0].state,
      tasks: 1,
    });
    expect(indexRows.find((row) => row.card_id === "card-t1-1")).toEqual({
      card_id: "card-t1-1",
      kind: cards.find((card) => card.card_id === "card-t1-1")?.kind,
      task: tasks.get("t1")?.key,
      title: "Which retry?",
      waits_on: "its author's answer",
    });
    expect(indexRows).toHaveLength(count + 1 + 2);
    expect(indexText.length * 3).toBeLessThan(textOf(await read?.execute("o1b", {})).length);
    expect(textOf(await read?.execute("i2", { index: true, card: "card-t1-1" }))).toBe(
      "Read one: ask, card, index or search.",
    );

    const whole = jsonOf(textOf(await read?.execute("o2", { ask: "ask-3" })));
    expect(whole).toMatchObject({
      ask_id: "ask-3",
      words: `Message 3: ${"keep the meter steady ".repeat(40)}`,
    });
    const card = jsonOf(textOf(await read?.execute("o3", { card: "card-t1-1" })));
    expect(card).toMatchObject({ state: "open", body: "Two ways to retry." });
    expect(card.messages).toEqual([expect.objectContaining({ who: "captain", text: replied })]);
    // INF-1879: put-away keeps the question open; an author withdrawal supplies closed history to this reader.
    supervisor.close("card-t1-1");
    expect(jsonOf(textOf(await read?.execute("aside", { card: "card-t1-1" })))).toMatchObject({
      state: "open",
    });
    supervisor.closeCard(
      "card-t1-1",
      { kind: "crewmate", taskId: "t1" },
      "This retry offer is withdrawn",
    );
    const closed = jsonOf(textOf(await read?.execute("o4", { card: "card-t1-1" })));
    expect(closed).toMatchObject({
      state: "closed",
      ending: { how: "author-withdrawal", by: "crewmate" },
    });
    expect(closed.messages).toEqual([expect.objectContaining({ who: "captain", text: replied })]);

    // INF-1746 R4: a message's picture comes back as the picture itself.
    const asked = await read?.execute("o5", { ask: current.ask_id });
    expect(jsonOf(textOf(asked)).pictures).toEqual([
      expect.objectContaining({ copy: "attached, picture 1" }),
    ]);
    expect(asked?.content[1]).toMatchObject({
      type: "image",
      mimeType: pngImage.mimeType,
      data: pngImage.data,
    });

    // INF-1746 R5: a read past one part comes in parts of one version, and
    // a part of a version that changed since is refused, never stitched.
    const words = "steady ".repeat(20_000);
    tasks.capture.openAsk({ id: "ask-long", text: words });
    const parts: string[] = [];
    let next: string | undefined;
    do {
      const text = textOf(await read?.execute("p", next ? { next } : { ask: "ask-long" }));
      next = text.match(/with next "([^"]+)"/)?.[1];
      parts.push(text.slice(text.indexOf("\n", text.indexOf("part ")) + 1));
    } while (next);
    expect(parts.length).toBeGreaterThan(1);
    expect(JSON.parse(parts.join("")).words).toBe(words);
    const first = textOf(await read?.execute("q", { ask: "ask-long" }));
    tasks.capture.attachAsk("ask-long", "t1", "tool:steer_crewmate");
    const stale = textOf(
      await read?.execute("r", { next: first.match(/with next "([^"]+)"/)?.[1] ?? "" }),
    );
    expect(stale).toContain("changed since the earlier part was read");
  });
});

describe("a wake's changes carry what moved, never what only the clock moved (INF-16819)", () => {
  // Part 3 of INF-16813's approved plan (the captain's "needs to be a drastic
  // improvement, not just a little"): clock fields, quota percentages and
  // recent outcomes stop riding on every wake.
  type Changes = {
    crew?: { changed?: Record<string, unknown>[] } | Record<string, unknown>[];
    quota?: string;
    recent_fleet_outcomes?: { changed?: Record<string, unknown>[] };
  };
  const rowOf = (context: Changes, id: string) =>
    (Array.isArray(context.crew) ? context.crew : (context.crew?.changed ?? [])).find(
      (row) => row.task_id === id,
    );

  it("keeps a crew row whose report, check-back or line wait moved only in time, and sends new check-back words with the row's id", async () => {
    let run: LoadRun | undefined;
    const fixture = setup({
      seedTasks: [{ id: "suite", title: "Run the suite", status: "running" }],
      lineRun: (taskId) => (taskId === "suite" ? run : undefined),
    });
    const { agent, session, tasks } = fixture;
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string) as unknown as Changes;
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context;
    };
    const report = (waitingFor: string) =>
      tasks.turns.recordReport("suite", {
        text: "The suite runs in the background.",
        declared: { checkBack: { minutes: 20, waitingFor } },
      });
    report("the unit tests");
    run = {
      id: "9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61",
      taskId: "suite",
      demand: { cpu: 6, memoryBytes: 8 * 1024 ** 3 },
      state: "waiting",
      ahead: 2,
      reason: "line",
      ageMs: 60_000,
    };
    const first = await turn("what is going on?");
    expect(rowOf(first, "suite")).toMatchObject({ title: "Run the suite" });

    vi.setSystemTime(Date.now() + 5 * 60_000);
    report("the unit tests");
    run = { ...run, ageMs: 30_000 };
    const timesOnly = await turn("anything new?");
    expect(rowOf(timesOnly, "suite")).toBeUndefined();

    vi.setSystemTime(Date.now() + 5 * 60_000);
    const reportedAt = Date.now();
    report("the replay gate");
    const words = await turn("and now?");
    const row = rowOf(words, "suite");
    // The new words go with the row's id alone; the report time and the line
    // wait's since-time stay as the reader holds them.
    expect(row).toEqual({
      task_id: "suite",
      check_back: `${new Date(reportedAt + 20 * 60_000).toISOString()}: the replay gate`,
    });
    // Read back in order, the row keeps its title and holds the new words.
    expect(
      heldContext(session.prompts).crew.find((entry) => entry.task_id === "suite"),
    ).toMatchObject({ title: "Run the suite", check_back: row?.check_back });
  });

  it("sends quota only when an account's state moves, and a recent outcome once", async () => {
    let line = "codex 62% (spend priority 0.40)";
    let out = false;
    const outcome = (id: number, summary: string) => ({
      id,
      taskId: "suite",
      wake: "report",
      verdict: "routine" as const,
      summary,
      at: Date.now(),
      cardId: null,
      model: null,
      promptSha: null,
      toolsSha: null,
      steered: null,
      wakeKind: "report",
      missedEscalation: null,
      missedNote: null,
      missedAt: null,
      facts: null,
    });
    let outcomes = [outcome(41, "The suite passed its unit tests.")];
    const { agent, session } = setup({
      quotaLine: () => line,
      quotaState: () => [{ subject: "codex", out, credits: false, held: false }],
      supervisionLog: () => outcomes,
    });
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string) as unknown as Changes;
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context;
    };
    const first = await turn("how much is left?");
    expect(first.quota).toBe("codex 62% (spend priority 0.40)");

    line = "codex 23% (spend priority 0.10)";
    outcomes = [outcome(42, "The replay gate passed."), ...outcomes];
    const moved = await turn("and now?");
    expect(moved.quota).toBeUndefined();
    expect(moved.recent_fleet_outcomes).toEqual({
      changed: [{ verdict: "routine", task_id: "suite", summary: "The replay gate passed." }],
    });

    line = "codex 0% (resets Sat, Dec 26, 1:00 PM PST)";
    out = true;
    const spent = await turn("can it go on?");
    expect(spent.quota).toBe("codex 0% (resets Sat, Dec 26, 1:00 PM PST)");
    expect(spent.recent_fleet_outcomes).toBeUndefined();
  });

  // On the measured day a started task back in the backlog was sent again each
  // minute, as its gate said how long it had waited there.
  it("keeps a started task in the backlog by when it went there, never by its age", async () => {
    const fixture = setup({
      seedTasks: [{ id: "parked", title: "Wait for the batch", status: "running" }],
    });
    const { agent, session, tasks } = fixture;
    const turn = async (words: string) => {
      await agent.converse(words);
      const context = decodeContext(session.prompts.at(-1) as string) as unknown as Changes;
      session.emitTurnEnd("Noted.");
      session.resolveNextPrompt();
      await tick();
      return context;
    };
    const movedAt = Date.now();
    expect(tasks.starts.setQueued("parked", "unqueue-task", { actor: "captain" })).toMatchObject({
      ok: true,
    });
    const first = await turn("what is parked?");
    expect(rowOf(first, "parked")?.gate).toBe(
      `started, in the backlog since ${new Date(movedAt).toISOString()}`,
    );

    vi.setSystemTime(Date.now() + 7 * 60_000);
    const later = await turn("still parked?");
    expect(rowOf(later, "parked")).toBeUndefined();
  });
});
