import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ACTION_NAMES, ACTIONS } from "@shared/actions";
import { SCHEDULE_DETAILS } from "@shared/automation";
import { type KeymapSnapshot, keymapSnapshot } from "@shared/keymap";
import { PANEL_SETTING_NAMES } from "@shared/panelSettingNames";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { validateToolArgs } from "./session/toolArgs";
import { keptRoot } from "./tasks/taskStops";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("what the first mate and panels read of Settings, driven through the core with no Electron in the process", () => {
  let userDataDir: string;
  let core: Core;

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
    core = await startCore(fakeHost(userDataDir).host);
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

  // INF-5326's approved piece 4: a panel reads the settings the action
  // catalog gives a panel value, cut to that value, and no other line.
  it("answers a panel's settings read with each line's panel value, refusing a line without one", async () => {
    const look = await core.dispatch("inf:settings:appearance:get", []);
    const layout = await core.dispatch("inf:settings:layout:get", []);
    await core.dispatch("inf:settings:appearance:set", [
      {
        ...look,
        theme: "light",
        ambientMusic: true,
        ambientStyle: "quiet-cove",
        ambientVolume: 25,
      },
    ]);
    // A hidden panel rides the same preferences the panels switch reads.
    await core.dispatch("inf:settings:layout:set", [
      { ...layout, hiddenPanels: { ...layout.hiddenPanels, activity: true } },
    ]);
    const read = await core.dispatch("inf:settings:current", [
      ["ambient-music", "theme", "panels-switch"],
    ]);
    expect(read).toEqual({
      "ambient-music": { on: true, paused: false, style: "quiet-cove", volume: 25 },
      theme: { theme: "light" },
      "panels-switch": {
        enabled: (await core.dispatch("inf:shell:preferences", [])).panels.enabled,
      },
    });
    // Every readable line at once is exactly its panel value: none of what sits
    // beside it in the answer it was read from (a hidden panel's id, the
    // language, the cost limit's recent tasks) reaches a panel.
    const notifications = await core.dispatch("inf:settings:notifications:get", []);
    const resources = await core.dispatch("inf:settings:personal-resources:get", []);
    const limit = await core.dispatch("inf:settings:cost-limit:get", []);
    const summary = await core.dispatch("inf:settings:summary-point:get", []);
    await core.dispatch("inf:settings:appearance:set", [
      {
        ...(await core.dispatch("inf:settings:appearance:get", [])),
        language: "fr",
        fonts: { reading: "Iowan Old Style" },
        washStrength: 30,
        size: 110,
        showCrewModelNames: false,
      },
    ]);
    await core.dispatch("inf:settings:notifications:set", [false]);
    await core.dispatch("inf:settings:personal-resources:set", [true]);
    await core.dispatch("inf:settings:cost-limit:set", [{ usd: 75 }]);
    await core.dispatch("inf:settings:summary-point:set", [200_000]);
    const all = await core.dispatch("inf:settings:current", [[...PANEL_SETTING_NAMES]]);
    expect(all).toEqual({
      theme: { theme: "light" },
      font: { fonts: { reading: "Iowan Old Style" } },
      "window-wash": { strength: 30 },
      "window-size": { size: 110 },
      "crew-model-names": { visible: false },
      "crew-labels": { label: "off" },
      "ambient-music": { on: true, paused: false, style: "quiet-cove", volume: 25 },
      notifications: { enabled: false },
      "cost-limit": { limit: { usd: 75 } },
      // INF-6693: a panel reads the point alone, never the models it names.
      "summary-point": { point: 200_000 },
      "personal-resources": { enabled: true },
      "panels-switch": {
        enabled: (await core.dispatch("inf:shell:preferences", [])).panels.enabled,
      },
    });
    await core.dispatch("inf:settings:notifications:set", [notifications]);
    await core.dispatch("inf:settings:personal-resources:set", [resources]);
    await core.dispatch("inf:settings:cost-limit:set", [limit.limit]);
    await core.dispatch("inf:settings:summary-point:set", [summary.point]);
    // A line with no panel value is refused, and so is one the catalog lacks.
    for (const name of ["project-settings", "firstmate-account", "dictation", "nothing-at-all"])
      await expect(core.dispatch("inf:settings:current", [[name]])).rejects.toThrow(
        "malformed request",
      );
    await core.dispatch("inf:settings:appearance:set", [look]);
    await core.dispatch("inf:settings:layout:set", [layout]);
  });

  // INF-16337 finding 2, which the captain chose to build: a bare read answers
  // a short index of each area's action names. The full list once ran past what a
  // conversation holds.
  it("answers a bare app_state read with each area's action names, an area with a line for each action, and an action whole", async () => {
    const state = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_state");
    if (!state) throw new Error("Missing app_state");
    const bare = (await state.run({})).text;
    const index = JSON.parse(bare) as {
      areas: { area: string; actions: string[] }[];
      next: string;
    };
    for (const { area, actions } of index.areas)
      expect(actions).toEqual(ACTION_NAMES.filter((name) => ACTIONS[name].area === area));
    expect(index.areas.flatMap(({ actions }) => actions).sort()).toEqual([...ACTION_NAMES].sort());
    expect(index.next).toBe(
      "--area <area> answers a line for each of an area's actions, --action <name> one action whole; --area reads lists the reads.",
    );
    expect(bare).not.toContain("valueSchema");
    const general = (await state.run({ area: "general" })).text;
    const pages = await Promise.all(
      ACTION_NAMES.filter((name) => ACTIONS[name].area === "general").map((action) =>
        state.run({ action }),
      ),
    );
    expect(bare.length * 10).toBeLessThan(pages.map(({ text }) => text).join().length);
    const lines = general.split("\n").slice(1);
    expect(lines.map((line) => line.match(/^- ([a-z-]+) \(/)?.[1])).toEqual(
      ACTION_NAMES.filter((name) => ACTIONS[name].area === "general"),
    );
    // INF-16543 finding 4, which the captain chose to add here: saving one
    // standing direction read whole areas of about 100,000 characters, so a
    // read naming one action answers that action alone, and a refused area or
    // read names that flag. INF-19696's plan: "an action's own page keeps every word".
    const one = JSON.parse((await state.run({ action: "notifications" })).text);
    expect(Object.keys(one).sort()).toEqual([
      "action",
      "allowedNow",
      "area",
      "captainAllowed",
      "current",
      "firstmateAllowed",
      "line",
      "tier",
      "valueSchema",
    ]);
    expect(one.line).toBe(ACTIONS.notifications.line);
    expect(lines.find((line) => line.startsWith("- notifications ("))).toContain(
      ` Now: ${JSON.stringify(one.current)}`,
    );
    expect((await state.run({ action: "no-such-action" })).text).toBe(
      `No such app action "no-such-action". ${index.next}`,
    );
    const pointer =
      "--action <name> answers one action's value format, current value and who may act.";
    expect((await state.run({ read: "no-such-read" })).text.endsWith(` ${pointer}`)).toBe(true);
    const refusedArea = validateToolArgs(state, { area: "settings" });
    expect(refusedArea.ok).toBe(false);
    expect(!refusedArea.ok && refusedArea.message.endsWith(` ${pointer}`)).toBe(true);
  });

  // INF-5326's piece 3: the first mate reads what Settings shows beyond the
  // action list's current values, on demand, through app_state's read.
  it("answers the first mate's named reads with what Settings reads, and refuses a read off the list", async () => {
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
      platform: "darwin",
    });
    const state = tools.find((tool) => tool.name === "app_state");
    if (!state) throw new Error("Missing app_state");
    const read = async (name: string, args?: Record<string, unknown>) => {
      const text = (await state.run({ read: name, ...(args ? { args } : {}) })).text;
      return text.startsWith("{") ? JSON.parse(text) : text;
    };
    const jobs = core.services.leftovers.keptJobs;
    const folder = join(keptRoot(core.services.paths.crewmatesDir), "task-7-s1");
    mkdirSync(folder, { recursive: true });
    jobs.record(
      [
        {
          id: "s1",
          label: "Daily notes backup",
          check: "true",
          remove: "true",
          folder,
          account: "captain",
        },
      ],
      { computer: null, task: "task-7", key: "INF-7" },
    );
    const rule = await core.dispatch("inf:automation:save", [
      {
        name: "Morning review",
        spec: { kind: "daily", hour: 8, minute: 30, timeZone: "America/Los_Angeles" },
        prompt: "Review what waits on me.",
        enable: true,
      },
    ]);
    const savedKeys = await core.dispatch("inf:settings:keys:get", []);
    try {
      // Each read answers what the request Settings asks answers, and changes nothing.
      // Usage stamps when it was read, so the rest of the answer is compared.
      const withoutAt = ({ at: _at, ...rest }: { at: number }) => rest;
      const summary = await read("usage.summary");
      expect(summary.read).toBe("usage.summary");
      expect(withoutAt(summary.value)).toEqual(
        withoutAt(await core.dispatch("inf:usage:summary", [{ period: "30d", scope: "all" }])),
      );
      expect((await read("usage.tasks", { period: "7d" })).value).toEqual(
        await core.dispatch("inf:usage:tasks", [{ period: "7d", scope: "all", limit: 10 }]),
      );
      expect((await read("automation.history", { id: rule.id })).value).toEqual(
        await core.dispatch("inf:automation:history", [rule.id]),
      );
      // INF-6925 finding 1: asked whether a rule had run, the first mate
      // said none had, because its list carried no last run. It now reads
      // the run Settings shows, from the same record.
      const due = await core.dispatch("inf:automation:list", []);
      const dueAt = due.rules.find((entry) => entry.id === rule.id)?.nextFire;
      if (typeof dueAt !== "number") throw new Error("The rule has no next run");
      core.services.scheduler.tick(dueAt);
      const [ran] = await core.dispatch("inf:automation:history", [rule.id]);
      expect(ran?.firedAt).toBe(dueAt);
      // INF-17684: one read of a rule's runs answered 383,688 characters, its
      // prompt repeated for each run. Settings keeps the prompt as sent; the
      // first mate's list leaves it out and answers it for the run it names.
      if (!ran) throw new Error("The rule has no run");
      expect(ran.prompt).toContain("Review what waits on me.");
      const { prompt: _sent, ...listedRun } = ran;
      expect((await read("automation.history", { id: rule.id })).value).toEqual([listedRun]);
      expect((await read("automation.history", { id: rule.id, run: ran.id })).value).toEqual(ran);
      expect(await read("automation.history", { id: rule.id, run: ran.id + 1 })).toBe(
        `The read automation.history could not answer: The rule "${rule.id}" has no recent run ${ran.id + 1}.`,
      );
      const automationLines = (await state.run({ area: "automation" })).text;
      const editLine = JSON.parse((await state.run({ action: "automation-edit" })).text);
      expect(
        editLine.current.rules.find((entry: { id: string }) => entry.id === rule.id),
      ).toMatchObject({ lastFired: dueAt });
      expect(editLine.line).toContain("infinitary-app-axi state --read automation.history");
      // No automation line's current value carries a rule's prompt (the
      // captain's follow-up on INF-17684); automation.rule answers it.
      for (const text of [automationLines, JSON.stringify(editLine)])
        expect(text).not.toContain("Review what waits on me.");
      expect((await read("automation.rule", { id: rule.id })).value.prompt).toBe(
        "Review what waits on me.",
      );
      const kept = (await read("automation.kept")).value;
      expect(kept).toEqual(await core.dispatch("inf:automation:kept", []));
      expect(kept.jobs.map((job: { label: string }) => job.label)).toContain("Daily notes backup");
      expect((await read("update.status")).value).toEqual(
        await core.dispatch("inf:update:status", []),
      );
      // A reading carries live figures, so each computer's stable facts are
      // compared, after the feed's first sample has landed: a read starts
      // one, which would move the status between the two answers.
      await core.services.computerResourceFeed.readCurrent();
      const stable = (answer: {
        computers: { computerId: string | null; label: string; reading: { status: string } }[];
      }) =>
        answer.computers.map(({ computerId, label, reading }) => ({
          computerId,
          label,
          status: reading.status,
        }));
      const measured = stable(await core.dispatch("inf:computers:resources", []));
      expect(measured.length).toBeGreaterThan(0);
      const lines = await read("computers.resources");
      for (const { label, computerId } of measured) {
        expect(lines).toContain(`\n${label} (${computerId ?? "this-mac, the first mate's own"}): `);
        const whole = await read("computers.resources", { computer: label });
        expect(stable(whole.value)).toEqual(measured.filter((entry) => entry.label === label));
      }
      const preview = await read("automation.preview", { spec: rule.spec });
      expect(preview.value).toEqual(await core.dispatch("inf:automation:preview", [rule.spec]));
      expect(preview.value.dates.length).toBeGreaterThan(0);
      expect((await read("devices.copies")).value).toEqual(
        await core.dispatch("inf:standby:list", []),
      );
      // The keys a person changed read as changed; the first mate reads them only.
      await core.dispatch("inf:settings:keys:set", [
        {
          ...savedKeys.saved,
          keys: {
            ...savedKeys.saved.keys,
            "commands.search": [{ key: "p", meta: true, shift: true }],
          },
        },
      ]);
      const keys = (await read("keyboard.keys")).value;
      const search = keys.commands.find(
        (command: { id: string }) => command.id === "commands.search",
      );
      // This core has no window, so the keys read are the saved ones, and say so.
      expect(keys.source).toBe("saved");
      expect(search).toMatchObject({ changed: true, keys: ["⇧⌘P"] });
      expect(keys.commands.filter((command: { changed: boolean }) => command.changed)).toHaveLength(
        1,
      );
      // The names, what each answers and its args are listed on demand, not in the tool's words.
      const listed = (await state.run({ area: "reads" })).text;
      expect(listed).toMatch(/^- keyboard\.keys: /m);
      expect(listed).toMatch(/^- automation\.history args \{id: string\b.*; run\?: /m);
      expect(await read("accounts.list")).toMatch(/^No read "accounts.list"\. Reads:\n- /);
      expect(await read("automation.history")).toMatch(/refused its args/);
      // Args left out read with the defaults; args that are not one object are refused.
      expect(await read("usage.summary", ["30d"] as never)).toMatch(/must be one object/);
      expect((await state.run({ read: "usage.summary", args: "30d" as never })).text).toMatch(
        /must be one object/,
      );
      expect(await read("devices.move-ready", { id: "no-such-computer" })).toMatch(
        /could not answer: This first mate cannot move to another computer\./,
      );
      for (const detail of SCHEDULE_DETAILS) expect(editLine.line).toContain(detail.token);
    } finally {
      await core.dispatch("inf:settings:keys:set", [savedKeys.saved]);
      await core.dispatch("inf:automation:delete", [rule.id]);
      jobs.forget(null, folder);
    }
  });

  // The captain's choice on the review: with a window, the keys read is the
  // map the window installed, as Keyboard settings shows it, so a panel's
  // command given a built-in key takes it from that built-in command.
  it("reads the window's installed keys, a panel's command included, when a window installed them", async () => {
    const read = await core.dispatch("inf:settings:keys:get", []);
    const panels = [
      { id: "panel:notes/open" as const, label: "Open notes", panel: "Notes", keys: [] },
    ];
    const saved = {
      ...read.saved,
      keys: { ...read.saved.keys, "panel:notes/open": [{ key: "k", meta: true }] },
    };
    const keysRead = async (installedKeys?: () => KeymapSnapshot | null) => {
      const state = createAppTools({
        dispatch: core.dispatch,
        actor: () => ({ kind: "firstmate", wake: "captain" }),
        platform: "darwin",
        ...(installedKeys ? { installedKeys } : {}),
      }).find((tool) => tool.name === "app_state");
      if (!state) throw new Error("Missing app_state");
      return JSON.parse((await state.run({ read: "keyboard.keys" })).text).value;
    };
    const installed = await keysRead(() =>
      keymapSnapshot({ saved, unreadable: false }, 1, panels, "mac"),
    );
    type Command = { id: string; keys: string[]; changed: boolean };
    const byId = (answer: { commands: Command[] }, id: string) =>
      answer.commands.find((command) => command.id === id);
    expect(installed.source).toBe("installed");
    expect(byId(installed, "panel:notes/open")).toEqual({
      id: "panel:notes/open",
      label: "Open notes",
      panel: "Notes",
      keys: ["⌘K"],
      changed: true,
    });
    expect(byId(installed, "commands.search")?.changed).toBe(false);
    expect(byId(installed, "commands.search")?.keys).not.toContain("⌘K");
    // With no window the saved keys read the built-in key where it was.
    const without = await keysRead();
    expect(without.source).toBe("saved");
    expect(byId(without, "commands.search")?.keys).toContain("⌘K");
    expect(byId(without, "panel:notes/open")).toBeUndefined();
    // A window that closed hands no map, which reads as no window at all.
    expect(await keysRead(() => null)).toEqual(without);
  });

  // The device reads answer what Settings -> Devices asks, from a first mate
  // that can move and keep copies: a disposable core of its own.
  it("answers the first mate's device reads with what Settings -> Devices reads", async () => {
    const movable = await startCore(fakeHost(scratchDir("infinitary-core-move-")).host, {
      onHomeMoved: () => {},
    });
    try {
      const state = createAppTools({
        dispatch: movable.dispatch,
        actor: () => ({ kind: "firstmate", wake: "captain" }),
      }).find((tool) => tool.name === "app_state");
      if (!state) throw new Error("Missing app_state");
      const read = async (name: string, id: string) =>
        JSON.parse((await state.run({ read: name, args: { id } })).text);
      const move = await read("devices.move-ready", "other-mac");
      expect(move.value).toEqual(await movable.dispatch("inf:home-move:ready", ["other-mac"]));
      expect(move.value.gaps.map((gap: { id: string }) => gap.id)).toEqual(["not-work"]);
      const copy = await read("devices.copy-ready", "other-mac");
      expect(copy.read).toBe("devices.copy-ready");
      expect(copy.value).toEqual(await movable.dispatch("inf:standby:ready", ["other-mac"]));
    } finally {
      await movable.dispose();
    }
  }, 60_000);
});
