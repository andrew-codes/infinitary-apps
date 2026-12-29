import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACTION_NAMES, ACTIONS } from "@shared/actions";
import type { FmEvent } from "@shared/events";
import { feedLineFrom } from "@shared/feed";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { englishOf, said, wordedLine } from "@shared/i18n/said";
import { signInPlace } from "@shared/signIns";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { ForgeSignInStore } from "./forge/signIns";
import { type Core, startCore } from "./index";
import { automationWords } from "./orchestrator/scheduler";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { NO_PLACED_TASK } from "./placed/placedWork";
import { seedTask } from "./tasks/seedTask";
import { keptRoot } from "./tasks/taskStops";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("the core, driven with no Electron in the process", () => {
  let userDataDir: string;
  let core: Core;
  let shell: ReturnType<typeof fakeHost>;

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-core-");
    // The same isolation e2e uses: no pi.dev catalog fetch, quota off files.
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-core-quota-", [
      {
        provider: "codex",
        label: "Codex",
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 62 }],
      },
    ]);
    shell = fakeHost(userDataDir);
    core = await startCore(shell.host);
  }, 60_000);

  afterAll(async () => {
    // Keep userData until the core has shut down and its background writes
    // have landed: removing it under a late write fails with ENOTEMPTY.
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  it("answers the handshake from the host's own build identity", async () => {
    const health = await core.dispatch("inf:app:healthcheck", []);
    expect(health.ok).toBe(true);
    expect(health.version).toBe("9.9.9");
    expect(health.platform).toBe("test-os");
    expect(health.protocolVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("answers a work request only for a computer that runs work, and refuses it while no task runs on one", async () => {
    const report = [{ task: "t1", callId: "call-1", text: "Done." }];
    const device = { kind: "device" as const, deviceId: "mini" };
    // The window, Firstmate's own tools and a paired view ask as the captain or Firstmate.
    await expect(core.dispatch("inf:work:report", report)).rejects.toThrow(
      "asked only by a computer that runs work",
    );
    await expect(core.dispatch("inf:work:report", report, device)).rejects.toThrow(NO_PLACED_TASK);
    await expect(core.dispatch("inf:work:report", [{ task: "t1" }], device)).rejects.toThrow(
      "Rejected inf:work:report: malformed request",
    );
    await expect(core.dispatch("inf:app:healthcheck", [], device)).rejects.toThrow(
      "not a request a computer that runs work asks",
    );
  });

  it("persists dictation through validated dispatch and publishes the saved choice", async () => {
    const pushes: unknown[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:settings:dictation") pushes.push(payload);
    });
    expect(await core.dispatch("inf:settings:dictation:get", [])).toEqual({
      enabled: true,
      key: "AltRight",
    });
    const off = { enabled: false, key: "MetaRight" };
    await expect(
      core.dispatch("inf:settings:dictation:set", [off], {
        kind: "firstmate",
        wake: "captain",
        evidence: "not catalogued yet",
      }),
    ).rejects.toThrow("outside its action catalog");
    expect(await core.dispatch("inf:settings:dictation:get", [])).toEqual({
      enabled: true,
      key: "AltRight",
    });
    expect(await core.dispatch("inf:settings:dictation:set", [off])).toEqual(off);
    expect(await core.dispatch("inf:settings:dictation:get", [])).toEqual(off);
    expect(pushes).toEqual([off]);
    await expect(
      core.dispatch("inf:settings:dictation:set", [{ enabled: true, key: "KeyA" }]),
    ).rejects.toThrow("malformed request");
    await core.dispatch("inf:settings:dictation:set", [{ enabled: true, key: "AltRight" }]);
    detach();
  });

  // INF-6693's plan: Settings saves where long conversations summarize, and
  // the core refuses a point Settings does not offer.
  it("saves the summary point through validated dispatch and refuses one Settings does not offer", async () => {
    expect((await core.dispatch("inf:settings:summary-point:get", [])).point).toBe("automatic");
    expect((await core.dispatch("inf:settings:summary-point:set", [200_000])).point).toBe(200_000);
    expect((await core.dispatch("inf:settings:summary-point:get", [])).point).toBe(200_000);
    await expect(core.dispatch("inf:settings:summary-point:set", [250_000])).rejects.toThrow(
      "malformed request",
    );
    expect((await core.dispatch("inf:settings:summary-point:set", ["model"])).point).toBe("model");
    await core.dispatch("inf:settings:summary-point:set", ["automatic"]);
  });

  // INF-3112's approved second piece: the captain can change the app and
  // project limits by talking, and each task record reads the winning limit.
  it("changes cost limits through the first mate action and reads them in task records", async () => {
    const original = await core.dispatch("inf:settings:cost-limit:get", []);
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const created = await core.services.repos.setup({ kind: "init", name: "cost-settings" });
    const task = seedTask(core.services.tasks, {
      id: "cost-record",
      status: "queued",
      title: "Review command search",
      repoId: created.repo.id,
      startPolicy: "on-request",
    });
    try {
      const changed = await change.run({
        action: "cost-limit",
        value: { limit: { usd: 75 } },
        evidence: "Ask me after a task spends $75",
      });
      expect(JSON.parse(changed.text).current).toEqual({ limit: { usd: 75 } });
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost).toEqual({
        usd: 0,
        unpriced: 0,
        limit: { usd: 75 },
        source: "app",
      });
      await change.run({
        action: "cost-limit",
        value: { limit: { none: true } },
        evidence: "Do not ask about cost by default",
      });
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost?.limit).toEqual({
        none: true,
      });
      const setProject = (costLimit: unknown) =>
        change.run({
          action: "project-settings",
          value: { repoId: created.repo.id, changes: { costLimit } },
          evidence: "Set this project's cost limit",
          on_words: true,
        });
      const projectChange = await setProject({ usd: 25 });
      expect(
        JSON.parse(projectChange.text).current.projects.find(
          (project: { id: string }) => project.id === created.repo.id,
        ).costLimit,
      ).toEqual({ usd: 25 });
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost).toMatchObject({
        limit: { usd: 25 },
        source: "project",
      });
      await setProject({ none: true });
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost).toMatchObject({
        limit: { none: true },
        source: "project",
      });
      core.services.supervisor.costLimits.setTaskLimit(task.id, { usd: 100 });
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost).toMatchObject({
        limit: { usd: 100 },
        source: "task",
      });
      core.services.supervisor.costLimits.setTaskLimit(task.id, null);
      await setProject(null);
      expect((await core.dispatch("inf:tasks:detail", [task.id])).cost).toMatchObject({
        limit: { none: true },
        source: "app",
      });
      const malformed = await change.run({
        action: "cost-limit",
        value: { limit: { usd: -1 } },
        evidence: "Set a negative limit",
      });
      expect(malformed.text).toBe("value.limit.usd is -1, and more than 0 pass.");
      expect((await core.dispatch("inf:settings:cost-limit:get", [])).limit).toEqual({
        none: true,
      });
    } finally {
      await core.dispatch("inf:settings:cost-limit:set", [original.limit]);
      core.services.tasks.close(task.id, { status: "dropped", reason: "cancelled", actor: "host" });
      core.services.repos.unregister(created.repo.id);
    }
  });

  // Intent: the captain's ask that batch controls be "something the user can do on the batch
  // panel, and through first mate as well": the first mate pauses and resumes a batched
  // project's new batches when asked, and its operation names the project.
  it("pauses and resumes a batched project's new batches from the first mate, naming the project", async () => {
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const created = await core.services.repos.setup({ kind: "init", name: "paused-batches" });
    const repoId = created.repo.id;
    // A project here has no host a batch can open on, so it reads as batched, as one on GitHub would.
    const get = core.services.repos.get.bind(core.services.repos);
    const batched = vi.spyOn(core.services.repos, "get").mockImplementation((id) => {
      const repo = get(id);
      return repo && id === repoId ? { ...repo, delivery: "queue-pr" } : repo;
    });
    const titles = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation")
        .map((task) => task.title);
    const control = (value: unknown) =>
      change.run({
        action: "project-batch-control",
        value,
        evidence: "The captain asked to hold the next batch until the release is out.",
      });
    try {
      await control({ repoId, control: "pause" });
      expect(core.services.batches.record(repoId).paused?.at).toEqual(expect.any(Number));
      expect(titles()).toContain("paused new batches of paused-batches");
      await control({ repoId, control: "resume" });
      expect(core.services.batches.record(repoId).paused).toBeUndefined();
      expect(titles()).toContain("resumed new batches of paused-batches");
      // Start now with nothing in line is refused in its own words, and changes nothing.
      const refused = await control({ repoId, control: "start-now" });
      expect(refused.text).toContain(
        englishOf(said("batchesControlStartEmpty", { project: "paused-batches" })),
      );
      expect(core.services.batches.record(repoId).open).toBeUndefined();
    } finally {
      batched.mockRestore();
      core.services.repos.unregister(repoId);
    }
  });

  // Intent: INF-16926 and INF-16942, bugs being fixed: Activity's line for the captain's press
  // in the Batches panel read in English in every language, first the panel's name ("Kapitän,
  // im Panel Batches ·") and then what the press did ("· paused new batches of"). The line is
  // saved as a fact, so the window and the phone that read it say it wholly in their own
  // language, and its English stays as it was.
  it("saves a Batches panel press as a line wholly in its reader's language", async () => {
    const created = await core.services.repos.setup({ kind: "init", name: "batched-words" });
    const repoId = created.repo.id;
    await core.dispatch("inf:settings:runbooks:set", ["batches", true]);
    try {
      // Batched as the captain batches a project on GitHub: its address there, then the delivery.
      core.services.repos.configure(repoId, {
        origin: "https://github.com/harbor-labs/batched-words.git",
        delivery: "queue-pr",
      });
      expect(
        await core.dispatch("inf:plugins:settings:change", [
          "batches-panel",
          "project-batch-control",
          { repoId, control: "pause" },
        ]),
      ).toEqual({ ok: true });
      const english = "Captain, in the Batches panel · paused new batches of batched-words";
      const line = (await core.dispatch("inf:feed:recent", [])).find(
        (each) => each.text === english,
      );
      if (!line) throw new Error("Activity has no line for the Batches panel's Pause");
      // The German the fixture reads in says the panel and the press otherwise than English does.
      expect(inLanguage("de", m.panelTitleBatches)).not.toBe("Batches");
      expect(
        inLanguage("de", () => m.feedBatchControlPause({ project: "batched-words" })),
      ).not.toBe("paused new batches of batched-words");
      expect(inLanguage("de", () => wordedLine(line))).toBe(
        inLanguage("de", () =>
          m.feedCaptainSetInPanel({
            panel: m.panelTitleBatches(),
            text: m.feedBatchControlPause({ project: "batched-words" }),
          }),
        ),
      );
    } finally {
      // The runbook stays on while a project still batches, so the project goes first.
      core.services.repos.unregister(repoId);
      await core.dispatch("inf:settings:runbooks:set", ["batches", false]);
    }
  });

  // Intent: INF-4421's finding, a bug being fixed: the first mate's Try again on a held batch
  // rebuilt it and then answered with an error, because its confirmation read the request
  // from the held batches read back afterwards. The captain's direction lets the first mate
  // try a held batch again on its own judgment.
  it("confirms a held batch's answer by what was asked, from the first mate's judgment and from Settings", async () => {
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "other" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const created = await core.services.repos.setup({ kind: "init", name: "held-batch" });
    const repoId = created.repo.id;
    const member = {
      taskId: "batch-member",
      branch: "fm/task-batch-member",
      head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
      title: "fix(parser): read dates with a time zone",
      body: "",
      at: 1_000,
      commit: "1111111111111111111111111111111111111111",
    };
    const open = {
      branch: "infinitary-batch/3fa9c1d2",
      head: member.commit,
      base: "9d1c7e2a4b6f8091a3c5e7d9f1b3a5c7e9d1f3b5",
      number: 31,
      members: [member],
      since: 1_000,
    };
    const holdAt = (head: string) => {
      core.services.repos.recordBatch(repoId, {
        line: [],
        receipts: [],
        leftOut: [],
        open: {
          ...open,
          head,
          hold: { at: 2_000, head, reason: "checks", checks: ["unit-tests"] },
        },
      });
    };
    // The stand-in for the combine and push the answer runs where the project lives: the hold ends.
    const answered = vi
      .spyOn(core.services.batches, "answerOrThrow")
      .mockImplementation(async (id) => {
        core.services.repos.recordBatch(id, { line: [], receipts: [], leftOut: [], open });
        return { ok: true };
      });
    const titles = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation")
        .map((task) => task.title);
    try {
      holdAt(member.commit);
      const retried = await change.run({
        action: "project-batch-answer",
        value: { repoId, answer: { action: "try-again", head: member.commit } },
        evidence: "The failed journey passed three reruns; the batch's changes touch none of it.",
      });
      // Answered as done, with the held batches as they read now: none.
      expect(JSON.parse(retried.text)).toEqual({
        action: "project-batch-answer",
        current: { held: [] },
      });
      expect(titles()).toContain(
        ACTIONS["project-batch-answer"].done({
          repoId,
          answer: { action: "try-again", head: member.commit },
        }),
      );

      const head = "2222222222222222222222222222222222222222";
      holdAt(head);
      const sendBack = {
        action: "send-back" as const,
        head,
        changes: [{ taskId: member.taskId, reason: "its date test fails" }],
      };
      await core.dispatch("inf:repos:batch-answer", [repoId, sendBack]);
      expect(titles()).toContain(
        ACTIONS["project-batch-answer"].done({ repoId, answer: sendBack }),
      );
      expect(answered).toHaveBeenCalledTimes(2);
    } finally {
      answered.mockRestore();
      core.services.repos.unregister(repoId);
    }
  });

  it("tells Firstmate every own-words action from the catalog", () => {
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    const ownWords = change?.description
      .match(/; ([^;]+) need their typed words/)?.[1]
      ?.split(", ");
    expect(ownWords).toEqual([
      "project-remove",
      "panel-remove",
      "integration-remove",
      "delete-outside",
      "forge-commit-identity",
      "forge-sign-out",
      "dictation",
      "account-keep-going",
      "account-use-reset",
      "account-use-saved-resets",
      "account-disconnect",
      "custom-connection-file",
      "projects-folder",
      "panel-retry",
      "private-site-remove",
      "secret-end-read",
    ]);
  });

  it("shares catalog changes, refusals and one trail per actor through the real core", async () => {
    const events: FmEvent[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event") events.push(payload as FmEvent);
    });
    let wake: "captain" | "scheduled" | "other" = "captain";
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake }),
    });
    const change = tools.find((tool) => tool.name === "app_change");
    const state = tools.find((tool) => tool.name === "app_state");
    if (!change || !state) throw new Error("Missing catalog tools");
    const initial = await core.dispatch("inf:settings:notifications:get", []);
    const count = () =>
      core.services.tasks.list().filter((task) => task.kind === "operation").length;
    const before = count();
    await core.dispatch("inf:settings:notifications:set", [!initial]);
    expect(count()).toBe(before + 1);
    expect(events.filter((e) => e.type === "personalized")).toHaveLength(1);
    const result = await change.run({
      action: "notifications",
      value: { enabled: initial },
      evidence: "turn notifications back",
    });
    expect(JSON.parse(result.text).current.enabled).toBe(initial);
    expect(count()).toBe(before + 2);
    expect(events.filter((e) => e.type === "personalized").map((e) => e.actor)).toEqual([
      "captain",
      "firstmate",
    ]);
    const recent = await core.dispatch("inf:feed:recent", []);
    expect(
      recent.some((line) => line.text === `Captain · notifications ${initial ? "off" : "on"}`),
    ).toBe(true);
    expect(
      recent.some((line) => line.text === `First mate · notifications ${initial ? "on" : "off"}`),
    ).toBe(true);
    await change.run({
      action: "notifications",
      value: { enabled: initial },
      evidence: "same value",
    });
    expect(count()).toBe(before + 2);
    // INF-751: his choice, relayed in a crewmate's report, applies on that
    // report's wake and leaves the same trail.
    wake = "other";
    const relayed = await change.run({
      action: "notifications",
      value: { enabled: !initial },
      evidence: 'The captain chose "Turn notifications off" on SCR-1\'s card.',
    });
    expect(JSON.parse(relayed.text).current.enabled).toBe(!initial);
    expect(await core.dispatch("inf:settings:notifications:get", [])).toBe(!initial);
    expect(count()).toBe(before + 3);
    await core.dispatch("inf:settings:notifications:set", [initial]);
    // His typed words in a schedule he set apply an own-words line.
    wake = "scheduled";
    const scheduledFolder = scratchDir("catalog-scheduled-");
    await change.run({
      action: "projects-folder",
      value: { path: scheduledFolder },
      evidence: "Each Monday, keep new projects in the scratch folder.",
    });
    expect((await core.dispatch("inf:repos:folder", [])).path).toBe(scheduledFolder);
    wake = "captain";
    const missing = join(scratchDir("catalog-folder-"), "missing");
    await expect(core.dispatch("inf:repos:folder:set", [missing])).rejects.toThrow(
      `No folder exists at ${missing}.`,
    );
    expect(
      (
        await change.run({
          action: "projects-folder",
          value: { path: missing },
          evidence: "use this folder",
        })
      ).text,
    ).toBe(`No folder exists at ${missing}.`);
    const folder = scratchDir("catalog-projects-");
    await change.run({
      action: "projects-folder",
      value: { path: folder },
      evidence: "keep new projects here",
    });
    expect((await core.dispatch("inf:repos:folder", [])).path).toBe(folder);
    await change.run({
      action: "projects-folder",
      value: { path: null },
      evidence: "restore default",
    });
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    await change.run({ action: "window-wash", value: { strength: 42 }, evidence: "wash 42" });
    expect(await core.dispatch("inf:settings:appearance:get", [])).toEqual({
      ...appearance,
      washStrength: 42,
    });
    await change.run({
      action: "crew-model-names",
      value: { visible: false },
      evidence: "hide names",
    });
    expect((await core.dispatch("inf:settings:appearance:get", [])).showCrewModelNames).toBe(false);
    // The approved font plan (INF-3982): a person can ask the first mate for a font.
    const fontLines: string[] = [];
    const detachFonts = core.events.subscribe((channel, payload) => {
      const event = payload as FmEvent;
      if (channel === "inf:event" && event.type === "personalized") fontLines.push(event.text);
    });
    await change.run({
      action: "font",
      value: { slot: "code", font: "ui-monospace" },
      evidence: "use my computer's own mono font for code",
    });
    expect((await core.dispatch("inf:settings:appearance:get", [])).fonts).toEqual({
      code: "ui-monospace",
    });
    await change.run({
      action: "font",
      value: { slot: "code", font: null },
      evidence: "put the code font back",
    });
    expect((await core.dispatch("inf:settings:appearance:get", [])).fonts).toBeUndefined();
    // The captain's own pick in Settings writes the whole look; its line names the place and font.
    await core.dispatch("inf:settings:appearance:set", [
      {
        ...(await core.dispatch("inf:settings:appearance:get", [])),
        fonts: { app: "Avenir Next" },
      },
    ]);
    await core.dispatch("inf:settings:appearance:set", [
      { ...(await core.dispatch("inf:settings:appearance:get", [])), fonts: undefined },
    ]);
    detachFonts();
    expect(fontLines.slice(0, 3)).toEqual([
      expect.stringMatching(/code ui-monospace/),
      expect.stringMatching(/Infinitary's own/),
      expect.stringMatching(/app font Infinitary's own → Avenir Next/),
    ]);
    for (const line of fontLines) expect(line).not.toMatch(/undefined/);
    await change.run({
      action: "panel-collapse",
      value: { surface: "activity", collapsed: true },
      evidence: "collapse activity",
    });
    expect((await core.dispatch("inf:settings:layout:get", [])).collapsedPanels.activity).toBe(
      true,
    );
    await expect(
      core.dispatch("inf:settings:sharing:set", ["diagnostics", false], {
        kind: "firstmate",
        wake: "captain",
        evidence: "asked",
      }),
    ).rejects.toThrow(/outside/);
    await expect(
      core.dispatch(
        "inf:settings:appearance:set",
        [{ ...appearance, theme: appearance.theme === "dark" ? "light" : "dark" }],
        { kind: "firstmate", wake: "captain", action: "window-wash", evidence: "wash" },
      ),
    ).rejects.toThrow(/named appearance/);
    expect(
      (
        await change.run({
          action: "notifications",
          value: { enabled: false, extra: true },
          evidence: "asked",
        })
      ).text,
    ).toMatch(/extra/);
    const index = JSON.parse((await state.run({})).text) as { areas: { area: string }[] };
    const listed = (await Promise.all(index.areas.map(({ area }) => state.run({ area })))).flatMap(
      (read) => [...read.text.matchAll(/^- ([a-z-]+) \(/gm)].map(([, name]) => name),
    );
    expect(listed.sort()).toEqual([...ACTION_NAMES].sort());
    const lines = await Promise.all(
      ACTION_NAMES.map(async (action) => JSON.parse((await state.run({ action })).text)),
    );
    expect(
      lines.every(
        (line: {
          action: keyof typeof ACTIONS;
          captainAllowed: boolean;
          firstmateAllowed: boolean;
        }) =>
          line.captainAllowed &&
          line.firstmateAllowed ===
            (["asked", "own-words", "judgment"].includes(ACTIONS[line.action].tier) ||
              ACTIONS[line.action].proposes !== undefined),
      ),
    ).toBe(true);
    // INF-638, the captain: "why not just give first mate a tool to freely
    // read and write standing directions, and then rely on the agent's
    // judgment". A direction is a catalog line like any setting, so a turn a
    // crewmate's report began keeps one, with one trail and its reason kept.
    wake = "other";
    // The approved plan: "a card the first mate puts up when the captain asks", so a turn a
    // crewmate's report began puts none up.
    const scheduler = { action: "device-scheduler", value: { deviceId: null, on: true } };
    expect((await change.run({ ...scheduler, evidence: "A report asked." })).text).toContain(
      "stays with the captain",
    );
    expect(JSON.parse((await state.run({ action: scheduler.action })).text)).toMatchObject({
      allowedNow: false,
    });
    const rule = "A fix for a broken main merges on its own once all of its checks pass.";
    const kept = await change.run({
      action: "direction",
      value: { op: "add", id: "fix-merge", text: rule },
      evidence: "The captain chose Save the direction on the crewmate's card.",
    });
    expect(JSON.parse(kept.text).current.directions).toContainEqual(
      expect.objectContaining({ id: "d:fix-merge", text: rule, revision: 1 }),
    );
    expect(
      (await core.dispatch("inf:feed:recent", [])).filter(
        (line) =>
          line.text === `First mate · saved the standing direction "${rule}" (not heard from you)`,
      ),
    ).toHaveLength(1);
    expect(await core.dispatch("inf:knowledge:direction", [{ id: "fix-merge" }])).toMatchObject({
      direction: {
        origin: "captain-turn",
        history: [{ evidence: "The captain chose Save the direction on the crewmate's card." }],
      },
    });
    // INF-6987's approved plan, piece P: a change citing no words of the
    // captain's saves unheard, and the captain's own change in the window is
    // heard from the window, whatever mark the request claims.
    const unheard = await core.dispatch("inf:knowledge:direction", [{ id: "fix-merge" }]);
    expect(unheard.state === "ready" && unheard.direction.heard).toBeUndefined();
    await core.dispatch("inf:knowledge:direction:set", [
      {
        op: "add",
        id: "window-rule",
        text: "Ask before each release.",
        reason: "Typed in Knowledge.",
        heard: { from: "card", card: "card-claimed", title: "Claimed" },
      },
    ]);
    expect(await core.dispatch("inf:knowledge:direction", [{ id: "window-rule" }])).toMatchObject({
      direction: { heard: { from: "window" }, history: [{ heard: { from: "window" } }] },
    });
    await core.dispatch("inf:knowledge:direction:set", [
      { op: "retire", id: "d:window-rule", expectedRevision: 1, reason: "Done with it." },
    ]);
    const direction = JSON.parse((await state.run({ action: "direction" })).text);
    expect(direction).toMatchObject({ tier: "judgment", firstmateAllowed: true, allowedNow: true });
    expect(direction.current.directions).toContainEqual(
      expect.objectContaining({ id: "d:fix-merge" }),
    );
    // Real dispatcher trail wiring for revise: heard revise of an unheard
    // direction notes now heard, and uncited revise of a heard direction notes
    // no longer heard (INF-9679 f-activity-revise-wiring-untested).
    const ruleConfirmed = `${rule} Confirmed in Knowledge.`;
    await core.dispatch("inf:knowledge:direction:set", [
      {
        op: "revise",
        id: "d:fix-merge",
        expectedRevision: 1,
        text: ruleConfirmed,
        reason: "Confirmed in Knowledge.",
      },
    ]);
    expect(
      (await core.dispatch("inf:feed:recent", [])).filter(
        (line) =>
          line.text ===
          `Captain · revised the standing direction "${ruleConfirmed}" (now heard from you)`,
      ),
    ).toHaveLength(1);
    const ruleDropped = `${rule} Reworded without citing.`;
    await change.run({
      action: "direction",
      value: { op: "revise", id: "d:fix-merge", expectedRevision: 2, text: ruleDropped },
      evidence: "Reworded without citing.",
    });
    expect(
      (await core.dispatch("inf:feed:recent", [])).filter(
        (line) =>
          line.text ===
          `First mate · revised the standing direction "${ruleDropped}" (no longer heard from you)`,
      ),
    ).toHaveLength(1);
    await change.run({
      action: "direction",
      value: { op: "retire", id: "d:fix-merge", expectedRevision: 3 },
      evidence: "The captain retired it.",
    });
    const after = JSON.parse((await state.run({ action: "direction" })).text);
    expect(after.current.directions).not.toContainEqual(
      expect.objectContaining({ id: "d:fix-merge" }),
    );
    wake = "captain";
    const personalBefore = await core.dispatch("inf:settings:personal-resources:get", []);
    const personal = await change.run({
      action: "personal-resources",
      value: { enabled: !personalBefore },
      evidence: "use my instructions and skills",
    });
    expect(JSON.parse(personal.text).current.enabled).toBe(!personalBefore);
    expect(await core.dispatch("inf:settings:personal-resources:get", [])).toBe(!personalBefore);
    // INF-751: on a report's wake, the choice it relays applies.
    wake = "other";
    const relayedPersonal = await change.run({
      action: "personal-resources",
      value: { enabled: personalBefore },
      evidence: "The captain chose to stop using his instructions and skills on SCR-1's card.",
    });
    expect(JSON.parse(relayedPersonal.text).current.enabled).toBe(personalBefore);
    expect(await core.dispatch("inf:settings:personal-resources:get", [])).toBe(personalBefore);
    await core.dispatch("inf:settings:personal-resources:set", [personalBefore]);
    await core.dispatch("inf:settings:appearance:set", [appearance]);
    await core.dispatch("inf:settings:layout:set", [
      { collapsedPanels: {}, hiddenPanels: {}, placements: {} },
    ]);
    detach();
  });

  // The captain's choice for older devices (`automation-several-times`): a
  // paired view from before several times a day changes every other rule,
  // and is refused any change to a rule that holds them, judged on the rule
  // as saved when the change is made, so an edit it opened before another
  // device added times cannot take them away.
  it("refuses an older view a change to a rule with several times, judged on the saved rule", async () => {
    const scheduler = core.services.scheduler;
    const older = { kind: "captain" as const, view: "phone-older", viewChanges: [] };
    const current = {
      kind: "captain" as const,
      view: "mac-current",
      viewChanges: ["automation-several-times"],
    };
    const spec = { kind: "daily" as const, hour: 9, minute: 0, timeZone: "America/Los_Angeles" };
    const intake = await core.dispatch(
      "inf:automation:save",
      [{ name: "Outside intake", spec, prompt: "Run an outside intake round.", enable: true }],
      older,
    );
    scheduler.saveNotes(intake.id, "Approve every run.", { by: "captain" });
    // What the older view's Setup holds, opened while the rule ran once a day.
    const stale = { id: intake.id, name: "Outside intake", spec, prompt: intake.prompt };
    const alsoAt = [
      { hour: 14, minute: 0 },
      { hour: 19, minute: 0 },
    ];
    await core.dispatch("inf:automation:save", [{ ...stale, spec: { ...spec, alsoAt } }], current);

    for (const [channel, args] of [
      ["inf:automation:save", [{ ...stale, prompt: "Run a quieter intake round." }]],
      ["inf:automation:state", [intake.id, "pause"]],
      ["inf:automation:notes-save", [intake.id, "Ask before every run."]],
      ["inf:automation:delete", [intake.id]],
    ] as const) {
      await expect(core.dispatch(channel, [...args] as never, older)).rejects.toThrow(
        "This automation runs at several times a day, which this version of the app cannot show. Update the app to change it.",
      );
    }
    const kept = scheduler.rule(intake.id);
    expect(kept).toMatchObject({ state: "enabled", prompt: "Run an outside intake round." });
    expect(kept.spec).toEqual({ ...spec, alsoAt });
    expect(scheduler.notes(intake.id)?.text).toBe("Approve every run.");

    // A rule with one time still changes from the older view, and a current view changes either.
    const digest = await core.dispatch(
      "inf:automation:save",
      [{ name: "Morning digest", spec, prompt: "Summarize the night.", enable: true }],
      older,
    );
    expect((await core.dispatch("inf:automation:state", [digest.id, "pause"], older)).state).toBe(
      "paused",
    );
    expect((await core.dispatch("inf:automation:state", [intake.id, "pause"], current)).state).toBe(
      "paused",
    );
    await core.dispatch("inf:automation:delete", [digest.id], older);
    await core.dispatch("inf:automation:delete", [intake.id], current);
    expect(scheduler.rules().map((rule) => rule.id)).not.toContain(intake.id);
  });

  // INF-752: everything Settings → Automation does to a schedule, the first
  // mate does through the same catalog path, and each change leaves one
  // trail - an operation and one feed line naming who changed it - in place
  // of the Scheduler's own unattributed line.
  it("runs Automation's changes and the first mate's through one path, with one trail each", async () => {
    const events: FmEvent[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event") events.push(payload as FmEvent);
    });
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "other" }),
    });
    const change = tools.find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const scheduler = core.services.scheduler;
    const audit = scheduler.create(
      { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
      "Audit the dependencies and report anything out of date.",
      true,
      "Weekly dependency audit",
    );
    const digest = scheduler.create(
      { kind: "daily", hour: 8, minute: 0, timeZone: "America/Los_Angeles" },
      "Summarize what the crew finished overnight.",
      false,
      "Morning digest",
    );
    expect(digest.state).toBe("draft");
    const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
    const trailOf = async (actor: "captain" | "firstmate", text: string) => {
      const line = feedLineFrom({ type: "personalized", text, actor });
      return (await core.dispatch("inf:feed:recent", [])).filter(
        (entry) => entry.text === line?.text,
      );
    };
    const notes = () => events.filter((event) => event.type === "firstmate_note");
    const notesBefore = notes().length;

    // The captain's Pause in Settings: one operation and one line, the captain's.
    const before = operations().length;
    await core.dispatch("inf:automation:state", [audit.id, "pause"]);
    expect(operations()).toHaveLength(before + 1);
    expect(operations().at(-1)).toMatchObject({ title: automationWords.paused(audit) });
    expect(await trailOf("captain", automationWords.paused(audit))).toHaveLength(1);

    // A turn a report began: pausing and resuming are the first mate's judgment.
    const resumed = JSON.parse(
      (
        await change.run({
          action: "automation-state",
          value: { id: audit.id, change: "resume" },
          evidence: "The crewmate's report says the audit is needed again.",
        })
      ).text,
    );
    // The change answers the rule it changed alone, never the digest beside
    // it (the captain's follow-up on INF-17684: editing one rule brought
    // every rule's prompt into the conversation).
    expect(resumed.current).toEqual({
      rule: { id: audit.id, label: "Weekly dependency audit", state: "enabled" },
    });
    expect(await trailOf("firstmate", automationWords.resumed(audit))).toHaveLength(1);
    expect(operations()).toHaveLength(before + 2);

    // Turning a draft on stays the captain's to direct: it takes his words,
    // whatever began the turn, and a draft never resumes.
    expect(
      (await change.run({ action: "automation-edit", value: { id: digest.id, enable: true } }))
        .text,
    ).toMatch(/captain's words/);
    expect(
      (
        await change.run({
          action: "automation-state",
          value: { id: digest.id, change: "resume" },
          evidence: "resume it",
        })
      ).text,
    ).toMatch(/automation-edit/);
    expect(scheduler.rules().find((rule) => rule.id === digest.id)?.state).toBe("draft");
    const asked = (value: Record<string, unknown>) =>
      change.run({ action: "automation-edit", value, evidence: "Turn the morning digest on." });
    const edited = JSON.parse((await asked({ id: digest.id, enable: true })).text);
    expect(Object.keys(edited.current)).toEqual(["rule"]);
    expect(edited.current.rule).toMatchObject({
      id: digest.id,
      state: "enabled",
      prompt: "Summarize what the crew finished overnight.",
      name: "Morning digest",
      captainRequested: true,
    });
    expect(
      await trailOf("firstmate", automationWords.saved(true, digest.spec, digest.prompt)),
    ).toHaveLength(1);
    await asked({ id: digest.id, name: "Overnight digest" });
    expect(scheduler.rules().find((rule) => rule.id === digest.id)).toMatchObject({
      name: "Overnight digest",
      prompt: digest.prompt,
      state: "enabled",
    });
    expect((await asked({ id: "missing" })).text).toMatch(/No automation missing/);

    const running = scheduler.rules().filter((rule) => rule.state === "enabled").length;
    await change.run({ action: "automation-pause-all", value: {}, evidence: "Quiet week." });
    expect(scheduler.rules().every((rule) => rule.state !== "enabled")).toBe(true);
    expect(await trailOf("firstmate", automationWords.pausedAll(running))).toHaveLength(1);
    const quiet = operations().length;
    await change.run({
      action: "automation-state",
      value: { id: audit.id, change: "pause" },
      evidence: "Already paused.",
    });
    expect(operations()).toHaveLength(quiet);

    await change.run({
      action: "automation-delete",
      value: { id: audit.id },
      evidence: "The audit moved to CI.",
    });
    expect(await trailOf("firstmate", automationWords.cancelled(audit.prompt))).toHaveLength(1);
    await core.dispatch("inf:automation:delete", [digest.id]);
    expect(await trailOf("captain", automationWords.cancelled(digest.prompt))).toHaveLength(1);
    expect(scheduler.rules().filter((rule) => [audit.id, digest.id].includes(rule.id))).toEqual([]);
    // Every change above said its words once, as its trail; the Scheduler
    // added no line of its own beside them.
    expect(notes()).toHaveLength(notesBefore);
    detach();
  });

  // INF-4381's approved plan, piece 2: "The first mate can remove one when
  // asked, through the app action catalog." A job recorded as a merged close
  // keeps it, removed through app_change with the captain's ask as evidence:
  // its remove runs, it leaves the list, and one feed line names the first mate.
  it("removes a job kept running past its task's close when the first mate is asked", async () => {
    const jobs = core.services.leftovers.keptJobs;
    const folder = join(keptRoot(core.services.paths.crewmatesDir), "task-9-s1");
    mkdirSync(folder, { recursive: true });
    const marker = join(folder, "backup.timer");
    writeFileSync(marker, "[Timer]\n");
    const label = "Nightly backup of the notes folder";
    jobs.record(
      [
        {
          id: "s1",
          label,
          check: `test -f "${marker}"`,
          remove: `rm "${marker}"`,
          folder,
          account: "captain",
        },
      ],
      { computer: null, task: "task-9", key: "INF-9" },
    );
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    });
    const change = tools.find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    expect(
      (await change.run({ action: "kept-job-remove", value: { id: "task-9-s1" } })).text,
    ).toMatch(/captain's words/);
    expect(existsSync(marker)).toBe(true);
    const answer = JSON.parse(
      (
        await change.run({
          action: "kept-job-remove",
          value: { id: "task-9-s1" },
          evidence: "Stop the nightly backup job, I moved the notes.",
        })
      ).text,
    );
    expect(answer.current.jobs).toEqual([]);
    expect(existsSync(folder)).toBe(false);
    expect(jobs.list()).toEqual([]);
    const said = `Removed the kept job "${label}" on`;
    const line = (await core.dispatch("inf:feed:recent", [])).find((entry) =>
      entry.text.includes(said),
    );
    expect(line?.text).toBeTruthy();
  });

  // The captain's choice on the review: Forget beside a remove that did not
  // finish takes the job off the list, runs nothing, and its feed line says
  // the job may still run on that computer.
  it("forgets a kept job on the captain's click with a feed line that it may still run", async () => {
    const jobs = core.services.leftovers.keptJobs;
    const folder = join(keptRoot(core.services.paths.crewmatesDir), "task-8-s1");
    mkdirSync(folder, { recursive: true });
    const label = "Weekly photo sync";
    jobs.record(
      [{ id: "s1", label, check: "true", remove: "exit 3", folder, account: "captain" }],
      { computer: null, task: "task-8", key: "INF-8" },
    );
    expect((await core.dispatch("inf:automation:kept-remove", ["task-8-s1"])).removed).toBe(false);
    expect(await core.dispatch("inf:automation:kept-forget", ["task-8-s1"])).toEqual({
      id: "task-8-s1",
    });
    expect(jobs.list()).toEqual([]);
    expect(existsSync(folder)).toBe(true);
    const line = (await core.dispatch("inf:feed:recent", [])).find((entry) =>
      entry.text.includes(`Forgot the kept job "${label}"`),
    );
    expect(line?.text).toContain("may still run on");
  });

  it("runs presence through the core and refuses captain-owned actions without side effects", async () => {
    const before = await core.dispatch("inf:presence:get", []);
    let wake: "captain" | "scheduled" | "other" = "captain";
    const handed: string[] = [];
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake }),
      handover: (target, offer) => {
        handed.push(`${offer.cardId}:${target}`);
        return "button offered";
      },
    });
    const change = tools.find((t) => t.name === "app_change");
    const state = tools.find((t) => t.name === "app_state");
    if (!change || !state) throw new Error("Missing app tools");
    const ask = (action: string, value: unknown) =>
      change.run({ action, value, evidence: "captain asked" });
    const operationCount = () =>
      core.services.tasks.list().filter((t) => t.kind === "operation").length;
    const count = operationCount();
    expect(
      JSON.parse((await ask("start-at-login", { enabled: !before.startAtLogin })).text).current
        .enabled,
    ).toBe(!before.startAtLogin);
    expect(shell.loginItem()).toBe(!before.startAtLogin);
    expect((await core.dispatch("inf:presence:get", [])).showInDock).toBe(before.showInDock);
    expect(operationCount()).toBe(count + 1);
    wake = "scheduled";
    await ask("show-in-dock", { enabled: !before.showInDock });
    expect(await core.dispatch("inf:presence:get", [])).toEqual({
      startAtLogin: !before.startAtLogin,
      showInDock: !before.showInDock,
    });
    expect(operationCount()).toBe(count + 2);
    await expect(
      core.dispatch("inf:presence:set", [before], {
        kind: "firstmate",
        wake: "captain",
        action: "start-at-login",
        evidence: "asked",
      }),
    ).rejects.toThrow("Only the named presence");
    // INF-751: on a report's wake, the choice it relays applies.
    wake = "other";
    expect(
      JSON.parse((await ask("start-at-login", { enabled: before.startAtLogin })).text).current
        .enabled,
    ).toBe(before.startAtLogin);
    expect(shell.loginItem()).toBe(before.startAtLogin);
    expect(operationCount()).toBe(count + 3);
    wake = "captain";
    const sharing = await core.dispatch("inf:settings:sharing:get", []);
    for (const action of [
      "diagnostics",
      "contribution",
      "sharing-ask",
      "purge",
      "panels-switch",
      "recovery",
      "plugin-consent",
      "card-close",
      "ask-first-merge",
    ])
      expect((await ask(action, {})).text).toContain("stays with the captain");
    expect(await core.dispatch("inf:settings:sharing:get", [])).toEqual(sharing);
    expect(operationCount()).toBe(count + 3);
    for (const action of ["account-sign-in", "custom-connection", "decision-key", "device-address"])
      expect((await ask(action, {})).text).toBe("button offered");
    expect((await ask("integration-add", { kind: "gitlab" })).text).toBe("button offered");
    expect(handed).toHaveLength(5);
    expect(JSON.parse((await ask("voice-model", {})).text).current.ready).toBe(true);
    const forgeStore = new ForgeSignInStore(core.paths.forgesDir);
    const signIn = () =>
      forgeStore.write("github.com", {
        token: "disposable-forge-sign-in",
        scopes: [],
        login: "fixture",
        createdAt: 1,
      });
    signIn();
    // INF-751: his typed words in a schedule he set sign out on its wake.
    wake = "scheduled";
    await ask("forge-sign-out", { host: "github.com" });
    expect(forgeStore.read("github.com")).toBeUndefined();
    signIn();
    wake = "captain";
    await ask("forge-sign-out", { host: "github.com" });
    expect(forgeStore.read("github.com")).toBeUndefined();
    // Settings signs out of any host the app is signed in to, and so may the
    // first mate on the captain's typed words (INF-638's audit).
    forgeStore.write("gitlab.example.com", {
      token: "disposable-forge-sign-in",
      scopes: [],
      login: "fixture",
      createdAt: 1,
    });
    expect((await ask("forge-sign-out", { host: "git.example.org" })).text).toContain(
      "No sign-in to git.example.org",
    );
    await ask("forge-sign-out", { host: "gitlab.example.com" });
    expect(forgeStore.read("gitlab.example.com")).toBeUndefined();
    expect(
      (await core.dispatch("inf:feed:recent", [])).some(
        (line) => line.text === "First mate · gitlab.example.com signed out",
      ),
    ).toBe(true);
    expect(JSON.parse((await state.run({ action: "purge" })).text)).toMatchObject({
      captainAllowed: true,
      firstmateAllowed: false,
      allowedNow: false,
    });
    expect((await ask("release-page", {})).text).toContain("release-page");
    expect(shell.opened.at(-1)).toMatch(/^https:/);
    const records = core.services.tasks
      .list()
      .filter((t) => t.kind === "operation")
      .filter((r) =>
        [
          "start at login on",
          "show in dock off",
          "release page opened",
          "GitHub signed out",
          "voice model ready",
        ].includes(r.title),
      );
    console.log(
      "Piece 3 API evidence",
      JSON.stringify({
        presence: await core.dispatch("inf:presence:get", []),
        sharingUnchanged: true,
        handed,
        records: records.map((r) => ({ title: r.title, id: r.id })),
      }),
    );
    await core.dispatch("inf:presence:set", [before]);
  });

  // INF-4280's audit, fixes 1 to 3: the first mate's account actions reach a computer that runs
  // work's own accounts and GitHub sign-in, and Refresh asks it to read its allowance now. The
  // computer itself is helper/signIns.test.ts's; here its home's link answers.
  it("reaches a computer that runs work's own accounts and GitHub sign-in through the first mate's actions", async () => {
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    });
    const change = tools.find((t) => t.name === "app_change");
    if (!change) throw new Error("Missing app tools");
    const ask = async (action: string, value: unknown) =>
      (await change.run({ action, value, evidence: "captain typed it" })).text;
    const computer = core.services.deviceSignIns;
    const account = {
      id: "acct-codex-mini",
      providerId: "openai-codex",
      kind: "subscription_oauth" as const,
      label: "Studio",
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 1,
    };
    let said = {
      providers: [],
      accounts: [account],
      quota: null,
      forges: {
        signIns: [
          { host: "github.com", name: "GitHub", login: "octo", state: "ok" as const, since: 1 },
          {
            host: "github.com",
            key: "github.com+96e8e841738464d4",
            name: "GitHub",
            login: "octo-work",
            state: "ok" as const,
            since: 2,
          },
        ],
        hosts: [{ host: "github.com", name: "GitHub" }],
      },
    };
    const lastSaid = vi
      .spyOn(computer, "lastSaid")
      .mockImplementation((id) => (id === "mini" ? said : null));
    const placeOf = vi
      .spyOn(computer, "placeOf")
      .mockImplementation((id) =>
        id === "mini" ? signInPlace({ name: "Mac mini", onThisMac: false }) : undefined,
      );
    const setAccount = vi.spyOn(computer, "setAccount").mockImplementation(async (_id, order) => {
      if (order.kind === "set-enabled")
        said = { ...said, accounts: [{ ...account, enabled: order.enabled }] };
      return { ok: true };
    });
    const signOut = vi.spyOn(computer, "signOut").mockImplementation(async () => {
      said = { ...said, accounts: [] };
      return { ok: true };
    });
    const signOutForge = vi.spyOn(computer, "signOutForge").mockImplementation(async (_id, key) => {
      const signIns = said.forges.signIns.filter((each) => (each.key ?? each.host) !== key);
      said = { ...said, forges: { ...said.forges, signIns } };
      return { ok: true };
    });
    const readAllowance = vi.spyOn(computer, "readAllowance").mockResolvedValue();
    const home = await core.dispatch("inf:accounts:list", []);
    const feed = async () => (await core.dispatch("inf:feed:recent", [])).map((line) => line.text);
    try {
      await ask("account-pause", { accountId: account.id, paused: true, deviceId: "mini" });
      expect(setAccount).toHaveBeenCalledWith("mini", {
        kind: "set-enabled",
        accountId: account.id,
        enabled: false,
      });
      expect(await feed()).toContain("First mate · account Studio on Mac mini paused");

      await ask("account-disconnect", { accountId: account.id, deviceId: "mini" });
      expect(signOut).toHaveBeenCalledWith("mini", account.id);
      expect(await feed()).toContain("First mate · account Studio on Mac mini disconnected");

      // A further account (#2834) is signed out by its key; the feed names its host, never the key.
      const signedOut = async () => (await feed()).filter((line) => line.includes("signed out on"));
      await ask("forge-sign-out", { host: "github.com+96e8e841738464d4", deviceId: "mini" });
      expect(signOutForge).toHaveBeenCalledWith("mini", "github.com+96e8e841738464d4");
      expect(await signedOut()).toEqual(["First mate · GitHub signed out on Mac mini"]);

      await ask("forge-sign-out", { host: "github.com", deviceId: "mini" });
      expect(signOutForge).toHaveBeenCalledWith("mini", "github.com");
      expect(await signedOut()).toEqual([
        "First mate · GitHub signed out on Mac mini",
        "First mate · GitHub signed out on Mac mini",
      ]);
      expect(await core.dispatch("inf:accounts:list", [])).toEqual(home);

      await core.dispatch("inf:quota:refresh", []);
      expect(readAllowance).toHaveBeenCalledTimes(1);
    } finally {
      for (const spy of [lastSaid, placeOf, setAccount, signOut, signOutForge, readAllowance])
        spy.mockRestore();
    }
  });

  // Intent: the approved plan's "a core request that re-reads the grant and
  // reuses the first mate's request builder, run as the captain with the
  // panel named on the feed". Fixture: the look panel (tests/fixtures/panel-settings/look),
  // saved into the workspace as a crewmate saves one and read as the end of its
  // turn reads the workspace: the folder watch's backup reads only for a few
  // seconds after activity, so a save later in a slow run waits on the watch alone.
  it("runs a panel's change of a setting it was granted as the captain, naming the panel, and re-reads the grant each time", async () => {
    const folder = join(core.paths.personalWorkspaceDir, "look");
    cpSync(join(process.cwd(), "tests", "fixtures", "panel-settings", "look"), folder, {
      recursive: true,
    });
    await core.services.personal.refresh();
    const granted = async () =>
      (await core.dispatch("inf:plugins:personal:list", [])).extensions.find(
        (extension) => extension.id === "look",
      )?.actions;
    const before = await core.dispatch("inf:settings:appearance:get", []);
    const lines: FmEvent[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event" && (payload as FmEvent).type === "personalized")
        lines.push(payload as FmEvent);
    });
    try {
      await expect.poll(granted, { timeout: 30_000 }).toEqual(["theme", "window-size"]);
      const other = before.theme === "dark" ? "light" : "dark";
      expect(
        await core.dispatch("inf:plugins:settings:change", ["look", "theme", { theme: other }]),
      ).toEqual({ ok: true });
      // The same request the first mate's theme change builds: the rest of the look kept.
      expect(await core.dispatch("inf:settings:appearance:get", [])).toEqual({
        ...before,
        theme: other,
      });
      const line = lines.at(-1);
      expect(line).toMatchObject({ type: "personalized", actor: "captain", panel: "Look" });
      expect(feedLineFrom(line as FmEvent)?.text).toBe(
        englishOf(
          said("feedCaptainSetInPanel", {
            text: ACTIONS.theme.done({ theme: other }),
            panel: "Look",
          }),
        ),
      );

      // A setting the panel was not granted, and one no panel may have, change nothing.
      const notGranted = await core.dispatch("inf:plugins:settings:change", [
        "look",
        "crew-model-names",
        { show: true },
      ]);
      expect(notGranted).toEqual({
        ok: false,
        text: englishOf(said("panelChangeNotGranted", { setting: "crew-model-names" })),
      });
      expect((await core.dispatch("inf:plugins:settings:change", ["look", "purge", {}])).ok).toBe(
        false,
      );
      // A value its line refuses answers the line's own words.
      const malformed = await core.dispatch("inf:plugins:settings:change", [
        "look",
        "theme",
        { theme: "purple" },
      ]);
      expect(malformed.ok).toBe(false);
      expect((await core.dispatch("inf:settings:appearance:get", [])).theme).toBe(other);

      // Granted project settings still never move where a project's code
      // lives or is pushed: its folder, its git address, or upstream or fork.
      const at = join(folder, "manifest.json");
      const manifest = JSON.parse(readFileSync(at, "utf8"));
      const project = ["theme", "window-size", "project-settings"];
      writeFileSync(at, JSON.stringify({ ...manifest, actions: project }));
      await core.services.personal.refresh();
      await expect.poll(granted, { timeout: 30_000 }).toEqual(project);
      const repo = (await core.dispatch("inf:repos:list", []))[0];
      const elsewhere = join(core.paths.personalWorkspaceDir, "elsewhere");
      for (const changes of [
        { origin: elsewhere },
        { path: elsewhere },
        { contributionDestination: "fork" },
      ]) {
        const value = { repoId: repo?.id ?? "no-project", changes };
        expect(
          await core.dispatch("inf:plugins:settings:change", ["look", "project-settings", value]),
        ).toEqual({ ok: false, text: englishOf(said("panelChangeOrigin")) });
      }
      expect((await core.dispatch("inf:repos:list", []))[0]).toEqual(repo);

      // The grant taken out of the manifest: the next change is refused.
      writeFileSync(at, JSON.stringify({ ...manifest, actions: ["window-size"] }));
      await core.services.personal.refresh();
      await expect.poll(granted, { timeout: 30_000 }).toEqual(["window-size"]);
      expect(
        (await core.dispatch("inf:plugins:settings:change", ["look", "theme", before])).ok,
      ).toBe(false);
      expect((await core.dispatch("inf:settings:appearance:get", [])).theme).toBe(other);
    } finally {
      detach();
      rmSync(folder, { recursive: true, force: true });
      await core.dispatch("inf:settings:appearance:set", [before]);
    }
  });

  // INF-13579: a Connect on a Windows welcome screen waited for hours behind
  // a Settings change that never ended, with nothing shown.
  it("starts a sign-in at once while an earlier Settings change still runs", async () => {
    let finish: () => void = () => {};
    const reading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let signalStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const held = vi
      .spyOn(core.services.deviceSignIns, "readAllowance")
      .mockImplementation(async () => {
        signalStarted();
        await reading;
      });
    const refresh = core.dispatch("inf:quota:refresh", []);
    await started;
    const add = vi.fn(async () => {
      throw new Error("the stand-in sign-in ran");
    });
    const port = vi
      .spyOn(core.services.computerPort, "at")
      .mockReturnValue({ signIns: { add } } as unknown as ReturnType<
        typeof core.services.computerPort.at
      >);
    try {
      await expect(
        core.dispatch("inf:accounts:add", ["anthropic-claude", "oauth"]),
      ).rejects.toThrow("the stand-in sign-in ran");
      expect(add).toHaveBeenCalledTimes(1);
    } finally {
      port.mockRestore();
      finish();
      await refresh;
      held.mockRestore();
    }
  });

  it("keeps Settings responsive while the voice model downloads", async () => {
    if (!shell.host.voice) throw new Error("Missing boxed voice host");
    let finish: () => void = () => {};
    const downloading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let signalStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const mock = vi.spyOn(shell.host.voice, "ensureModel").mockImplementation(async () => {
      signalStarted();
      await downloading;
    });
    const download = core.dispatch("inf:voice:ensure-model", []);
    await started;
    const previous = await core.dispatch("inf:settings:notifications:get", []);
    try {
      await expect(core.dispatch("inf:settings:notifications:set", [!previous])).resolves.toBe(
        !previous,
      );
    } finally {
      finish();
      await download;
      mock.mockRestore();
      await core.dispatch("inf:settings:notifications:set", [previous]);
    }
  });

  // INF-17153: Settings' Community tab. Opening the page is no star; only GitHub's answer is.
  it("keeps the first visit to the project's page, and says starred only once GitHub showed a star", async () => {
    const { settings } = core.services;
    const before = settings.getReleaseTracking();
    try {
      settings.setReleaseTracking({ ...before, starAsk: undefined });
      await core.dispatch("inf:star:opened", []);
      const openedAt = settings.getReleaseTracking().starAsk?.openedAt;
      expect(openedAt).toEqual(expect.any(Number));
      await core.dispatch("inf:star:opened", []);
      expect(settings.getReleaseTracking().starAsk?.openedAt).toBe(openedAt);
      expect(await core.dispatch("inf:star:get", [])).toEqual({ starred: false });

      settings.setReleaseTracking({
        ...before,
        starAsk: { shownAt: [], openedAt: null, star: { starred: true, readAt: 1 } },
      });
      expect(await core.dispatch("inf:star:get", [])).toEqual({ starred: true });
    } finally {
      settings.setReleaseTracking(before);
    }
  });
});
