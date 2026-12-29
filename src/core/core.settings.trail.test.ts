import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIONS } from "@shared/actions";
import type { DeviceView } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { feedLineFrom } from "@shared/feed";
import type { KeptFilesLength } from "@shared/keptFiles";
import { remoteLoginWords } from "@shared/remoteLogin";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { giveToAnother, takeBack } from "../../tests/helpers/anothersFolders";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { SAMPLE_NOTES } from "../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { SETTLE_MS } from "./dispatcher/actionTrail";
import { type Core, startCore } from "./index";
import { actionValue, createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { removeUnlocking } from "./removePastRefusals";
import { KeptFilesStore } from "./tasks/keptFilesStore";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The trail a change leaves (src/core/dispatcher/actionTrail.ts), driven
 * through the whole core: one operation and one Activity line per actual
 * change, a run of the captain's steps settled into one, and each line naming
 * who acted and on what.
 */
describe("the trail a change leaves, driven through the core with no Electron in the process", () => {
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

  // Intent: INF-10769's approved answer, "your first mate can answer it from your words", and
  // INF-10774's review finding that its feed line named undefined: the operation the first
  // mate's answer leaves names the level, the computer and the model as the card did.
  it("names the computer and the model as the card did when the first mate answers the spent-start card", async () => {
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const spent = core.services.supervisor.starts.spent;
    // The card a spent Claude allowance put up on this Mac for hard tasks.
    const up = vi.spyOn(spent, "cardsUp").mockReturnValue([
      {
        computer: "local",
        who: "This computer",
        level: "high",
        tasks: ["INF-2604 Rework the sync engine"],
        models: [{ model: "anthropic-claude/claude-haiku-5-5", label: "Claude Haiku 5.5" }],
      },
    ]);
    const answered = vi.spyOn(spent, "answerFromWords").mockImplementation(() => undefined);
    const titles = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation")
        .map((task) => task.title);
    const answer = (choice: string) =>
      change.run({
        action: "spent-start",
        value: { computer: "local", level: "high", choice },
        evidence: "The captain said to run the stopped work on Haiku.",
      });
    try {
      await answer("anthropic-claude/claude-haiku-5-5");
      expect(answered).toHaveBeenCalledWith("local", "high", "anthropic-claude/claude-haiku-5-5");
      expect(titles()).toContain("the stopped hard work on this computer runs on Claude Haiku 5.5");
      await answer("wait");
      expect(titles()).toContain("the stopped hard work on this computer waits for its allowance");
    } finally {
      up.mockRestore();
      answered.mockRestore();
    }
  });

  // Users ask to set "how fast it talks and which voice it uses" (INF-16688): Activity once named
  // the pace and wait for a chosen voice, and nothing for a voice of a model not picked.
  it("names only what a change to how calls sound changed, in one Activity line", async () => {
    const grok = { source: "xai", model: "grok-voice-latest" } as const;
    const realtime = { source: "openai", model: "gpt-realtime-2.1" } as const;
    const feed = async () =>
      (await core.dispatch("inf:feed:recent", []))
        .map((entry) => entry.text)
        .filter((text) => text.includes("set calls to"));
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
    /** The titles of the operations one asked change files. */
    const asked = async (value: Record<string, unknown>) => {
      const before = operations().length;
      const evidence = "From now on, change how calls sound.";
      const { text } = await change.run({ action: "live-voice-style", value, evidence });
      expect(JSON.parse(text)).toHaveProperty("current");
      return operations()
        .slice(before)
        .map((task) => task.title);
    };
    core.services.settings.setLiveVoice({ version: 1, pick: grok, approvals: {} });
    const titles = [
      ["set calls to pace slower", { pace: "slower" }],
      ["set calls to grok-voice-latest voice ara", { speaker: { ...grok, speaker: "ara" } }],
      ["set calls to gpt-realtime-2.1 voice cedar", { speaker: { ...realtime, speaker: "cedar" } }],
      ["set calls to grok-voice-latest voice standard", { speaker: { ...grok, speaker: null } }],
    ] as const;
    for (const [title, value] of titles) {
      const heard = await feed();
      expect(await asked(value)).toEqual([title]);
      const now = await feed();
      expect(now).toHaveLength(heard.length + 1);
      expect(now.filter((text) => text.includes(title))).toHaveLength(1);
    }
    expect(await asked({ pace: "slower" })).toEqual([]);

    // The captain's own steps in Settings: a voice set and set back leaves no line.
    const heard = await feed();
    const press = (speaker: string | null) =>
      core.dispatch("inf:settings:live-voice:style", [{ speaker: { ...grok, speaker } }]);
    await press("leo");
    const pressed = await feed();
    expect(pressed).toHaveLength(heard.length + 1);
    expect(pressed.filter((text) => text.includes("grok-voice-latest voice leo"))).toHaveLength(1);
    await press("eve");
    expect(await feed()).toEqual(heard);
    core.services.settings.setLiveVoice({ version: 1, pick: null, approvals: {} });
  });

  it("records overlapping Settings writes once per actual change, as one settled run", async () => {
    const initial = await core.dispatch("inf:settings:notifications:get", []);
    const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
    const before = operations().length;
    await Promise.all([
      core.dispatch("inf:settings:notifications:set", [!initial]),
      core.dispatch("inf:settings:notifications:set", [!initial]),
    ]);
    expect(await core.dispatch("inf:settings:notifications:get", [])).toBe(!initial);
    expect(operations()).toHaveLength(before + 1);
    // Back where the run started: its line and its change are withdrawn.
    await core.dispatch("inf:settings:notifications:set", [initial]);
    expect(operations()).toHaveLength(before);
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    const changes: string[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      if (channel === "inf:event" && (payload as FmEvent).type === "personalized")
        changes.push((payload as { text: string }).text);
    });
    await Promise.all([
      core.dispatch("inf:settings:appearance:set", [{ ...appearance, washStrength: 25 }]),
      core.dispatch("inf:settings:appearance:set", [{ ...appearance, washStrength: 35 }]),
    ]);
    detach();
    // One run: its line is rewritten in place, from where it started to where it settled.
    const wash = ACTIONS["window-wash"];
    const start = actionValue("window-wash", appearance);
    const settledAt = (strength: number) =>
      wash.settled?.(start, { strength }) ?? wash.done({ strength });
    expect(changes).toEqual([settledAt(25), settledAt(35)]);
    expect((await core.dispatch("inf:settings:appearance:get", [])).washStrength).toBe(35);
    const line = (strength: number) =>
      feedLineFrom({ type: "personalized", actor: "captain", text: settledAt(strength) })?.text;
    const feed = (await core.dispatch("inf:feed:recent", [])).map((entry) => entry.text);
    expect(feed.at(-1)).toBe(line(35));
    expect(feed).not.toContain(line(25));
    expect(operations().map((task) => task.title)).toEqual([
      ...operations()
        .slice(0, before)
        .map((task) => task.title),
      settledAt(35),
    ]);
    await core.dispatch("inf:settings:appearance:set", [appearance]);
    expect(operations()).toHaveLength(before);
    expect((await core.dispatch("inf:feed:recent", [])).map((entry) => entry.text)).not.toContain(
      line(35),
    );
  });

  it("trails each whole-window size change once, whether the captain or Firstmate makes it", async () => {
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    const changes: string[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      const event = payload as FmEvent;
      if (channel === "inf:event" && event.type === "personalized")
        changes.push(`${event.actor} · ${event.text}`);
    });
    const operations = () =>
      core.services.tasks.list().filter((task) => task.kind === "operation").length;
    const before = operations();
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    });
    const change = tools.find((tool) => tool.name === "app_change");
    const state = tools.find((tool) => tool.name === "app_state");
    if (!change || !state) throw new Error("Missing catalog tools");
    const other = appearance.theme === "dark" ? "light" : "dark";
    try {
      // The picker, the size keys and the View menu all write the whole look as the captain.
      await core.dispatch("inf:settings:appearance:set", [{ ...appearance, size: 110 }]);
      // A theme change keeps the size, and is no size change.
      await core.dispatch("inf:settings:appearance:set", [
        { ...appearance, size: 110, theme: other },
      ]);
      const asked = await change.run({
        action: "window-size",
        value: { size: 150 },
        evidence: "make everything bigger",
      });
      expect(JSON.parse(asked.text).current).toEqual({ size: 150 });
      expect(await core.dispatch("inf:settings:appearance:get", [])).toEqual({
        ...appearance,
        theme: other,
        size: 150,
      });
      // The same size again changes nothing; a size that is not a choice is refused in words.
      await change.run({ action: "window-size", value: { size: 150 }, evidence: "same again" });
      expect(
        (await change.run({ action: "window-size", value: { size: 120 }, evidence: "120" })).text,
      ).toMatch(/size/);
      // Named window-size, Firstmate changes nothing else.
      await expect(
        core.dispatch("inf:settings:appearance:set", [{ ...appearance, size: 125 }], {
          kind: "firstmate",
          wake: "captain",
          action: "window-size",
          evidence: "bigger",
        }),
      ).rejects.toThrow("named appearance");
      // The captain's step names where the size started; Firstmate's names where it went.
      expect(changes).toEqual([
        `captain · ${ACTIONS["window-size"].settled?.(actionValue("window-size", appearance), { size: 110 })}`,
        `captain · switched to the ${other} theme`,
        "firstmate · window size 150%",
      ]);
      expect(operations()).toBe(before + 3);
      expect(JSON.parse((await state.run({ action: "window-size" })).text)).toMatchObject({
        tier: "asked",
        captainAllowed: true,
        firstmateAllowed: true,
        allowedNow: true,
        current: { size: 150 },
      });
    } finally {
      detach();
      await core.dispatch("inf:settings:appearance:set", [appearance]);
    }
  });

  // The captain's ask (INF-13224) turned the crew model names switch into the
  // crew labels choice; a panel's older switch still changes the same look,
  // and one step writes one Activity line, never one for each line it moves.
  // Shown again, the labels take the default the captain chose, Short title.
  it("writes one Activity line for a crew labels step, whichever line made it", async () => {
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    const changes: string[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      const event = payload as FmEvent;
      if (channel === "inf:event" && event.type === "personalized")
        changes.push(`${event.actor} · ${event.text}`);
    });
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    try {
      await core.dispatch("inf:settings:appearance:set", [
        { ...appearance, crewLabels: "off", showCrewModelNames: false },
      ]);
      await change.run({
        action: "crew-model-names",
        value: { visible: true },
        evidence: "show the crew labels again",
      });
      expect(changes).toEqual([
        "captain · crew labels off",
        "firstmate · crew labels show short titles",
      ]);
    } finally {
      detach();
      await core.dispatch("inf:settings:appearance:set", [appearance]);
    }
  });

  it("settles a run of the captain's steps on one setting into one line and one operation", async () => {
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    const wash = ACTIONS["window-wash"];
    const words = (from: number, to: number) =>
      wash.settled?.({ strength: from }, { strength: to }) ?? "";
    const captain = (text: string) =>
      feedLineFrom({ type: "personalized", actor: "captain", text })?.text;
    const operations = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation")
        .map((task) => task.title);
    const feed = async () => (await core.dispatch("inf:feed:recent", [])).map((line) => line.text);
    const setWash = (washStrength: number, actor?: Parameters<typeof core.dispatch>[2]) =>
      core.dispatch("inf:settings:appearance:set", [{ ...appearance, washStrength }], actor);
    const layout = await core.dispatch("inf:settings:layout:get", []);
    // Any other line ends an open run, so this test's first step starts its own.
    core.services.broadcastEvent({ type: "firstmate_note", text: "Firstmate · a fresh start" });
    const start = (actionValue("window-wash", appearance) as { strength: number }).strength;
    const before = operations();
    try {
      await setWash(10);
      await setWash(20);
      await setWash(30);
      expect((await feed()).slice(-1)).toEqual([captain(words(start, 30))]);
      expect(operations()).toEqual([...before, words(start, 30)]);
      // Any other line in Activity ends the run: the next step writes a new line.
      core.services.broadcastEvent({ type: "firstmate_note", text: "Firstmate · a line between" });
      await setWash(40);
      expect((await feed()).slice(-3)).toEqual([
        captain(words(start, 30)),
        "Firstmate · a line between",
        captain(words(30, 40)),
      ]);
      // Firstmate's change is its own line and change, and ends the captain's run.
      await setWash(45, {
        kind: "firstmate",
        wake: "captain",
        action: "window-wash",
        evidence: "a little more",
      });
      await setWash(50);
      expect((await feed()).slice(-3)).toEqual([
        captain(words(30, 40)),
        feedLineFrom({
          type: "personalized",
          actor: "firstmate",
          text: wash.done({ strength: 45 }),
        })?.text,
        captain(words(45, 50)),
      ]);
      expect(operations()).toEqual([
        ...before,
        words(start, 30),
        words(30, 40),
        wash.done({ strength: 45 }),
        words(45, 50),
      ]);
      const fold = (collapsed: boolean) =>
        core.dispatch("inf:settings:layout:set", [
          { ...layout, collapsedPanels: { ...layout.collapsedPanels, activity: collapsed } },
        ]);
      const lines = (await feed()).length;
      await fold(!layout.collapsedPanels.activity);
      expect(await feed()).toHaveLength(lines + 1);
      await fold(!!layout.collapsedPanels.activity);
      expect(await feed()).toHaveLength(lines);
      expect(operations()).toHaveLength(before.length + 4);
    } finally {
      await setWash(appearance.washStrength ?? 0);
    }
  });

  it("keeps a copy's count of what it sent as one line, rewritten in place while it is Activity's newest", async () => {
    const feed = async () => (await core.dispatch("inf:feed:recent", [])).map((line) => line.text);
    const count = (sent: number): FmEvent => ({
      type: "device_setup",
      address: "sam@mini.local",
      doing: "add",
      stage: "setting-up",
      name: "Mac mini",
      text: remoteLoginWords.sending("Mac mini", sent),
      tone: "info",
      copy: { state: "sending", sent },
      run: { id: "copy-to-the-mini" },
    });
    core.services.broadcastEvent({ type: "firstmate_note", text: "Firstmate · a fresh start" });
    core.services.broadcastEvent(count(65_536));
    core.services.broadcastEvent(count(4_000_000));
    expect((await feed()).slice(-2)).toEqual([
      "Firstmate · a fresh start",
      remoteLoginWords.sending("Mac mini", 4_000_000),
    ]);
    // Any other line ends the run: the next count writes a line of its own.
    core.services.broadcastEvent({ type: "firstmate_note", text: "Firstmate · a line between" });
    core.services.broadcastEvent(count(8_000_000));
    expect((await feed()).slice(-3)).toEqual([
      remoteLoginWords.sending("Mac mini", 4_000_000),
      "Firstmate · a line between",
      remoteLoginWords.sending("Mac mini", 8_000_000),
    ]);
  });

  it("starts a new run once the captain's setting has rested for the wait", async () => {
    const appearance = await core.dispatch("inf:settings:appearance:get", []);
    const size = ACTIONS["window-size"];
    const setSize = (to: number) =>
      core.dispatch("inf:settings:appearance:set", [
        { ...appearance, size: to as (typeof appearance)["size"] },
      ]);
    const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
    const known = new Set(operations().map((task) => task.id));
    const added = () =>
      operations()
        .filter((task) => !known.has(task.id))
        .sort((x, y) => x.createdAt - y.createdAt)
        .map((task) => task.title);
    const start = actionValue("window-size", appearance) as { size: number };
    const first = start.size === 125 ? 150 : 125;
    // Any other line ends an open run, so this test's first step starts its own.
    core.services.broadcastEvent({ type: "firstmate_note", text: "Firstmate · a fresh start" });
    try {
      // The first step lands a moment longer ago than the wait.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() - SETTLE_MS - 1_000);
      await setSize(first);
      vi.useRealTimers();
      await setSize(110);
      expect(added()).toEqual([
        size.settled?.(start, { size: first }),
        size.settled?.({ size: first }, { size: 110 }),
      ]);
    } finally {
      vi.useRealTimers();
      await setSize(start.size);
    }
  });

  // INF-18986's review, from docs/orchestrator-contract.md: "Each applied catalog change leaves a
  // feed line and an operation". A shorter time is saved though a file it ends cannot be deleted.
  it("leaves the trail of a shorter time for kept files that could not delete one, and tells the first mate what stayed", async () => {
    const { paths, tasks } = core.services;
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const keepFor = async (length: KeptFilesLength) =>
      JSON.parse(
        (
          await change.run({
            action: "kept-files",
            value: { length },
            evidence: "Keep a closed task's files for that long.",
          })
        ).text,
      );
    const evidence = join(paths.keptFilesDir, "HUL-1", "evidence");
    try {
      expect(await keepFor("forever")).not.toHaveProperty("answer");
      const from = join(scratchDir("kept-files-trail-"), "t-hull");
      mkdirSync(join(from, "evidence"), { recursive: true });
      writeFileSync(join(from, "evidence", "after.png"), "x".repeat(3000));
      await new KeptFilesStore(
        paths.keptFilesDir,
        paths.worktreeTrashDir,
        removeUnlocking,
      ).keepLeftovers("t-hull", from, ["evidence"], {
        key: "HUL-1",
        title: "Rivet the hull",
        closedAt: 1,
        until: null,
        at: 1,
      });
      giveToAnother(evidence);

      const answer = await keepFor("week");

      expect(answer.answer.refused).toMatch(/ could not delete some of the files: .*after\.png/);
      expect(answer.current).toMatchObject({ length: "week", tasks: 0 });
    } finally {
      takeBack(userDataDir);
      await core.dispatch("inf:retention:kept-files:set", ["week"]);
    }
    const text = "working files kept for a week";
    const operations = tasks.list().filter((task) => task.kind === "operation");
    expect(operations.filter((task) => task.title === text)).toHaveLength(1);
    const lines = await core.dispatch("inf:feed:recent", []);
    expect(lines.filter((line) => line.text.includes(text))).toHaveLength(1);
  }, 20_000);

  // INF-1110: adding a server names that server in its operation and Activity,
  // through Settings or app_change; additions are separate acts, not a slider run.
  // It starts three servers as programs, so its budget is five times its fastest
  // run on the Linux checks, 3.567 s (docs/test-cohorts.md, "Budgets"; INF-1465).
  it("names each added MCP server in its own attributed operation and Activity line", async () => {
    const notes = join(scratchDir("catalog-mcp-notes-"), "notes.json");
    writeFileSync(notes, JSON.stringify({ notes: SAMPLE_NOTES }));
    const runs = `'${process.execPath}' '${join(process.cwd(), "tests/helpers/mcpStandIn.ts")}' stdio modern '${notes}'`;
    const events: FmEvent[] = [];
    const off = core.events.subscribe((channel, event) => {
      if (channel === "inf:event") events.push(event as FmEvent);
    });
    // Hold the settle clock: even back-to-back additions must keep separate records.
    const clock = vi.spyOn(core.services.ticker, "now").mockReturnValue(Date.now());
    const before = new Set(core.services.tasks.list().map((task) => task.id));
    const operations = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation" && !before.has(task.id));
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const names = ["Notes", "Recipes", "Reading list"];
    // A limit that ends this test leaves its additions running, so the next
    // test starts only once they and this cleanup have ended (INF-1465).
    const adding = (async () => {
      try {
        // The same channel Settings calls, including its schema's name trimming.
        for (const name of names.slice(0, 2))
          await core.dispatch("inf:integrations:add", [{ name: `  ${name}  `, runs }]);
        const answer = await change.run({
          action: "integration-add-mcp",
          value: { name: names[2], runs },
          evidence: "Add my Reading list server.",
        });
        expect(JSON.parse(answer.text).action).toBe("integration-add-mcp");
        const titles = names.map((name) => ACTIONS["integration-add-mcp"].done({ name }));
        expect(
          operations()
            .map((task) => task.title)
            .sort(),
        ).toEqual([...titles].sort());
        for (const task of operations()) {
          expect(task.status).toBe("done");
          expect(task.outcome).toBe(task.title);
        }
        const added = events.filter((event) => event.type === "personalized");
        expect(added).toEqual(
          titles.map((text, index) => ({
            type: "personalized",
            actor: index === 2 ? "firstmate" : "captain",
            text,
          })),
        );
        const lines = await core.dispatch("inf:feed:recent", []);
        for (const event of added)
          expect(lines.filter((line) => line.text === feedLineFrom(event)?.text)).toHaveLength(1);

        // A refused duplicate and a program that cannot start write no success.
        const kept = operations().map((task) => task.id);
        await expect(
          core.dispatch("inf:integrations:add", [{ name: names[0], runs }]),
        ).rejects.toThrow();
        await expect(
          core.dispatch("inf:integrations:add", [
            { name: "Unavailable notes", runs: `'${join(scratchDir("missing-mcp-"), "missing")}'` },
          ]),
        ).rejects.toThrow();
        expect(operations().map((task) => task.id)).toEqual(kept);
        expect(events.filter((event) => event.type === "personalized")).toEqual(added);
      } finally {
        off();
        clock.mockRestore();
        for (const row of core.services.integrations.view().integrations)
          if (names.includes(row.name)) await core.services.integrations.remove(row.id);
      }
    })();
    onTestFinished(() => adding.catch(() => undefined));
    await adding;
  }, 20_000);

  // #1325: Settings' Always allow on an MCP server's action wrote "Changed approval for
  // undefined's undefined", and its Remove wrote "Removed integration undefined". Each
  // line names the server and the action, and steps on two actions never settle together.
  it("names the MCP server and action whose approval the captain changed, and the server removed", async () => {
    const notes = join(scratchDir("catalog-mcp-rule-"), "notes.json");
    writeFileSync(notes, JSON.stringify({ notes: SAMPLE_NOTES }));
    const runs = `'${process.execPath}' '${join(process.cwd(), "tests/helpers/mcpStandIn.ts")}' stdio modern '${notes}'`;
    // Every step lands inside one settle window.
    const clock = vi.spyOn(core.services.ticker, "now").mockReturnValue(Date.now());
    const before = new Set(core.services.tasks.list().map((task) => task.id));
    const operations = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation" && !before.has(task.id))
        // The title is cut to the board's length; the outcome keeps the whole line.
        .map((task) => task.outcome);
    const captain = (text: string) =>
      feedLineFrom({ type: "personalized", actor: "captain", text })?.text;
    const feed = async () => (await core.dispatch("inf:feed:recent", [])).map((line) => line.text);
    let id: string | undefined;
    try {
      await core.dispatch("inf:integrations:add", [{ name: "Kitchen notes", runs }]);
      const row = () => {
        const found = core.services.integrations
          .view()
          .integrations.find((entry) => entry.name === "Kitchen notes");
        if (!found) throw new Error("Missing the Kitchen notes row");
        return found;
      };
      id = row().id;
      const rule = (action: string, allowed: boolean) =>
        core.dispatch("inf:integrations:rule", [row().id, action, allowed, row().runsRevision]);
      await rule("list_notes", true);
      await rule("add_note", true);
      expect((await feed()).slice(-3)).toEqual([
        captain("Added MCP server Kitchen notes"),
        captain("Changed approval for Kitchen notes's list_notes to Always allowed"),
        captain("Changed approval for Kitchen notes's add_note to Always allowed"),
      ]);
      // add_note back where its run started withdraws its line; list_notes' stays.
      await rule("add_note", false);
      expect((await feed()).slice(-2)).toEqual([
        captain("Added MCP server Kitchen notes"),
        captain("Changed approval for Kitchen notes's list_notes to Always allowed"),
      ]);
      expect(operations()).toEqual([
        "Added MCP server Kitchen notes",
        "Changed approval for Kitchen notes's list_notes to Always allowed",
      ]);
      await core.dispatch("inf:integrations:remove", [row().id]);
      id = undefined;
      expect(operations()).toEqual([
        "Added MCP server Kitchen notes",
        "Changed approval for Kitchen notes's list_notes to Always allowed",
        "Removed integration Kitchen notes",
      ]);
      expect((await feed()).at(-1)).toBe(captain("Removed integration Kitchen notes"));
    } finally {
      clock.mockRestore();
      if (id) await core.services.integrations.remove(id);
    }
  }, 20_000);

  // SCR-523 (INF-1137 friction 10): the captain connected Google and the
  // operation read "undefined sign-in started"; a click names what it signed in to.
  it("names the integration a captain's sign-in click started", async () => {
    const before = new Set(core.services.tasks.list().map((task) => task.id));
    const titles = () =>
      core.services.tasks
        .list()
        .filter((task) => task.kind === "operation" && !before.has(task.id))
        .map((task) => task.title)
        .sort();
    const google = vi
      .spyOn(core.services.integrations, "signIn")
      .mockResolvedValue({ id: "google-1", view: core.services.integrations.view() });
    const server = vi
      .spyOn(core.services.forges, "signInWithKey")
      .mockResolvedValue({ ok: false, problem: "address", host: null });
    // Sign in again on a further account's row names that account's key (#2834).
    const there = vi
      .spyOn(core.services.deviceSignIns, "startForge")
      .mockResolvedValue({ signInId: "again-1" });
    try {
      await core.dispatch("inf:forges:sign-in", ["github.com+96e8e841738464d4", "mini"]);
      await core.dispatch("inf:integrations:sign-in", ["google", { noticeAccepted: true }]);
      await core.dispatch("inf:forges:sign-in-key", [
        { kind: "github", address: "https://code.example.com/team/app", key: "disposable-key" },
      ]);
      expect(titles()).toEqual(
        [
          "GitHub sign-in started",
          "Google sign-in started",
          "GitHub Enterprise sign-in started for code.example.com",
        ].sort(),
      );
    } finally {
      there.mockRestore();
      google.mockRestore();
      server.mockRestore();
    }
  });

  // INF-12223: the captain can ask the first mate to show a panel only in
  // some projects, named as a person names them, and Activity says which.
  it("sets the projects a panel shows in by name or key, refuses an unknown one with the list, and keeps them through a reset", async () => {
    const old = await core.dispatch("inf:settings:layout:get", []);
    await core.services.repos.setup({ kind: "init", name: "panel-site" });
    await core.services.repos.setup({ kind: "init", name: "panel-api" });
    const listed = await core.dispatch("inf:projects:list", []);
    const projectOf = (name: string) => {
      const found = listed.find((project) => project.name === name);
      if (!found) throw new Error(`no project ${name}`);
      return found;
    };
    const [siteProject, apiProject] = [projectOf("panel-site"), projectOf("panel-api")];
    const feed: string[] = [];
    let detach = () => {};
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((t) => t.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const projectsOfTasks = async () =>
      (await core.dispatch("inf:settings:layout:get", [])).panelProjects?.now;
    try {
      detach = core.events.subscribe((channel, payload) => {
        const event = payload as { type: string; text?: string };
        if (channel === "inf:event" && event.type === "personalized") feed.push(event.text ?? "");
      });
      await change.run({
        action: "panel",
        value: { surface: "now", projects: ["Panel-Site", apiProject.key] },
        evidence: "show tasks only in panel-site and panel-api",
      });
      expect(await projectsOfTasks()).toEqual([siteProject.id, apiProject.id]);
      const refused = await change.run({
        action: "panel",
        value: { surface: "now", projects: ["nowhere"] },
        evidence: "show tasks only in nowhere",
      });
      expect(refused.text).toContain('No project "nowhere"');
      expect(refused.text).toContain(`panel-site (${siteProject.key})`);
      expect(await projectsOfTasks()).toEqual([siteProject.id, apiProject.id]);
      // Settings → Panels' Reset to defaults leaves each panel's projects.
      await change.run({ action: "panel", value: { reset: true }, evidence: "reset my panels" });
      expect(await projectsOfTasks()).toEqual([siteProject.id, apiProject.id]);
      await change.run({
        action: "panel",
        value: { surface: "now", projects: "all" },
        evidence: "show tasks in every project again",
      });
      expect(await projectsOfTasks()).toBeUndefined();
      expect(feed.filter((line) => line.startsWith("Tasks"))).toEqual([
        "Tasks shown only in panel-site, panel-api",
        "Tasks shown in every project",
      ]);
    } finally {
      detach();
      await core.dispatch("inf:settings:layout:set", [{ ...old, panelProjects: {} }]);
    }
  });

  // Intent: INF-16603's plan, part 1: the first mate sets a computer's hours from the captain's
  // words with device-hours, and each change, the captain's own from the Devices row too, leaves
  // one Activity line naming the computer, in words that describe what the hours do.
  it("sets and clears a computer's work hours from the first mate or the captain, one line each", async () => {
    const change = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    }).find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const operations = () => core.services.tasks.list().filter((task) => task.kind === "operation");
    const asked = async (value: Record<string, unknown>) => {
      const before = new Set(operations().map((task) => task.id));
      const { text } = await change.run({
        action: "device-hours",
        value,
        evidence: "The captain said when Mac mini should take work.",
      });
      return {
        reply: JSON.parse(text) as { current?: unknown },
        lines: operations()
          .filter((task) => !before.has(task.id))
          .map((task) => task.title),
      };
    };
    const mini = {
      id: "mini",
      kind: "work",
      name: "Mac mini",
      inReach: true,
    } as DeviceView;
    const list = vi.spyOn(core.services.computers, "list").mockImplementation(() => [mini]);
    const setHours = vi.spyOn(core.services.devices, "setHours").mockReturnValue({ ok: true });
    const lines: string[] = [];
    const detach = core.events.subscribe((channel, payload) => {
      const event = payload as FmEvent;
      if (channel === "inf:event" && event.type === "personalized") lines.push(event.text);
    });
    try {
      const set = await asked({
        deviceId: "mini",
        hours: {
          zone: "America/Los_Angeles",
          windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], from: "22:00", to: "06:00" }],
        },
      });
      expect(setHours).toHaveBeenCalledWith("mini", {
        zone: "America/Los_Angeles",
        windows: [{ days: [1, 2, 3, 4, 5], from: 22 * 60, to: 6 * 60 }],
      });
      // The Activity line is the event's text; the operation's title is clipped to a task title's
      // length, so its outcome holds the whole line.
      const setLine =
        "set Mac mini to take work the app places on its own only on Monday, Tuesday, Wednesday, Thursday, Friday from 22:00 to 06:00 (America/Los_Angeles)";
      expect(lines).toEqual([setLine]);
      expect(operations().filter((task) => task.outcome === setLine)).toHaveLength(1);
      expect(set.lines).toHaveLength(1);
      lines.length = 0;
      const cleared = await asked({ deviceId: "mini", hours: null });
      expect(setHours).toHaveBeenLastCalledWith("mini", null);
      expect(cleared.lines).toEqual([
        "Mac mini takes work the app places on its own at any time again",
      ]);
      expect(lines).toEqual(["Mac mini takes work the app places on its own at any time again"]);
      lines.length = 0;
      await core.dispatch(
        "inf:devices:set-hours",
        ["this", { zone: "America/Los_Angeles", windows: [{ days: [0, 6], from: 120, to: 480 }] }],
        { kind: "captain" },
      );
      expect(lines).toEqual([
        "set this computer to take work the app places on its own only on Sunday, Saturday from 02:00 to 08:00 (America/Los_Angeles)",
      ]);
      // The first mate reads this computer's hours back, which the device list leaves out.
      const own = vi
        .spyOn(core.services.devices.hours, "of")
        .mockImplementation((id) =>
          id === null
            ? { zone: "America/Los_Angeles", windows: [{ days: [0, 6], from: 120, to: 480 }] }
            : undefined,
        );
      try {
        const read = await asked({ deviceId: "this", hours: null });
        expect(read.reply.current).toMatchObject({
          this: "on Sunday, Saturday from 02:00 to 08:00 (America/Los_Angeles)",
          devices: [expect.objectContaining({ id: "mini" })],
        });
      } finally {
        own.mockRestore();
      }
    } finally {
      detach();
      list.mockRestore();
      setHours.mockRestore();
    }
  });
});
