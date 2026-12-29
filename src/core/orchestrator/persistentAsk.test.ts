import type { Slot } from "@shared/modelSlots";
import { PERSISTENT_BUDGET_MS, reasoningWord } from "@shared/reasoning";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import { crewmateTimeBudgetNote } from "../pi/piResources";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { CrewToolHooks } from "./crewToolHooks";
import {
  asksPersistent,
  persistentAskFor,
  persistentNote,
  startPersistentBudget,
} from "./persistentAsk";
import { timeBudgetNoteFor } from "./promptContext";

/**
 * Whether a crew task asks for OpenAI's Persistent level, and its 24-hour
 * time budget (INF-16713's approved plan, part persistent-level, items 2 and
 * 5: "override_reasoning and update_task reasoning take it when the captain
 * names it ... Quick steps a Settings choice down to Max, never a named
 * one"; the captain's pick on INF-16722's live check: a 24-hour budget).
 */

const ASTRA = { provider: "openai-codex", id: "gpt-6.3-astra" };

function setup(
  options: { settingsPersistent?: boolean; rigor?: "quick" | "reviewed"; offered?: boolean } = {},
) {
  let now = 1_000;
  const tasks = new TaskService({ db: freshDatabase(), now: () => now, strict: true });
  seedTask(tasks, { id: "build", title: "Build the export", status: "running" });
  const core = {
    options: {
      tasks,
      router: {
        servedChoice: () => ({ model: ASTRA, slot: "high" as Slot }),
        persistentChoice: (_ref: unknown, slot: Slot) =>
          options.settingsPersistent === true && slot === "high",
      },
    },
    briefs: { deriveRigor: () => options.rigor ?? "reviewed" },
    facts: { machineOf: () => "local" },
    now: () => now,
  } as unknown as CrewCore;
  (core.options as { persistentOffered?: () => boolean }).persistentOffered = () =>
    options.offered ?? true;
  return { tasks, core, tick: (ms: number) => (now += ms) };
}

describe("a task's Persistent ask", () => {
  it("follows a Settings Persistent choice, which Quick steps down to Max", () => {
    expect(asksPersistent(setup({ settingsPersistent: true }).core, "build", ASTRA)).toBe(true);
    expect(
      asksPersistent(setup({ settingsPersistent: true, rigor: "quick" }).core, "build", ASTRA),
    ).toBe(false);
    expect(asksPersistent(setup().core, "build", ASTRA)).toBe(false);
  });

  it("keeps a named Persistent under Quick, and a named other effort outranks a Settings Persistent", () => {
    const quick = setup({ rigor: "quick" });
    quick.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(asksPersistent(quick.core, "build", ASTRA)).toBe(true);
    const named = setup({ settingsPersistent: true });
    named.tasks.updateFields("build", { reasoning: "max" }, "firstmate");
    expect(asksPersistent(named.core, "build", ASTRA)).toBe(false);
  });

  it("reads its deadline without writing, and keeps the one its first Persistent request started", () => {
    // INF-16723 review finding F1: the budget runs from the first request sent at Persistent.
    const { core, tasks, tick } = setup();
    tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(persistentAskFor(core, "build", ASTRA)).toEqual({ until: 1_000 + 24 * 60 * 60 * 1000 });
    expect(tasks.get("build")?.shape?.persistent_since).toBeUndefined();
    tick(60_000);
    const sent = persistentAskFor(core, "build", ASTRA);
    expect(sent).toEqual({ until: 61_000 + 24 * 60 * 60 * 1000 });
    startPersistentBudget(core, "build", {
      sent: "max",
      reason: "OpenAI refused Persistent before any output",
      until: sent?.until,
    });
    expect(tasks.get("build")?.shape?.persistent_since).toBeUndefined();
    startPersistentBudget(core, "build", { sent: "persistent", until: sent?.until });
    expect(tasks.get("build")?.shape?.persistent_since).toBe(61_000);
    tick(60_000);
    expect(persistentAskFor(core, "build", ASTRA)).toEqual({
      until: 61_000 + PERSISTENT_BUDGET_MS,
    });
  });

  it("starts the budget when the home hears of the first request sent at Persistent, and only then", () => {
    // INF-16723 review finding F12: the deadline rides the note of what a request went at.
    const { core, tasks, tick } = setup();
    (core.options as unknown as { broadcastEvent: () => void }).broadcastEvent = () => {};
    const hooks = new CrewToolHooks(core);
    tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    const refused = persistentAskFor(core, "build", ASTRA);
    hooks.notePersistent("build", ASTRA, {
      sent: "max",
      until: refused?.until,
      reason: "OpenAI refused Persistent before any output",
    });
    expect(tasks.get("build")?.shape?.persistent_since).toBeUndefined();
    tick(60_000);
    const sent = persistentAskFor(core, "build", ASTRA);
    hooks.notePersistent("build", ASTRA, { sent: "persistent", until: sent?.until });
    expect(tasks.get("build")?.shape?.persistent_since).toBe(61_000);
    tick(60 * 60 * 1000);
    expect(persistentAskFor(core, "build", ASTRA)).toEqual({
      until: 61_000 + PERSISTENT_BUDGET_MS,
    });
  });

  it("names Persistent in the task's record and crew status while its requests go at Persistent, and Max once it stops", () => {
    // Plan part persistent-level, item 7: "the task record and crew status name the reasoning Persistent".
    const { tasks, protocol } = taskProtocolFixture();
    seedTask(tasks, { id: "run", title: "Run the export", status: "running", model: ASTRA });
    const core = {
      options: { tasks, broadcastEvent: () => {} },
      now: () => 1_000,
    } as unknown as CrewCore;
    const hooks = new CrewToolHooks(core);
    const astra = { ...ASTRA, name: "GPT-6.3 Astra" };
    hooks.notePersistent("run", astra, { sent: "persistent", until: 5_000 });
    const atPersistent = protocol.detail("run");
    expect(atPersistent.reasoning).toEqual({ level: "max", persistent: true });
    expect(reasoningWord(atPersistent.reasoning ?? { level: "off" })).toBe("Persistent");
    expect(tasks.timeline("run").at(-1)?.text).toMatch(
      /^GPT-6\.3 Astra: Persistent reasoning until /,
    );
    hooks.notePersistent("run", astra, { sent: "max" });
    const stopped = protocol.detail("run");
    expect(stopped.reasoning).toEqual({ level: "max" });
    expect(reasoningWord(stopped.reasoning ?? { level: "off" })).toBe("Max");
  });

  it("records what a request went at, with the reason for Max", () => {
    expect(
      persistentNote(
        { ...ASTRA, name: "GPT-6.3 Astra" },
        { sent: "max", reason: "OpenAI refused Persistent before any output" },
      ),
    ).toBe(
      "GPT-6.3 Astra: Persistent requested. Using Max on the same model and account because OpenAI refused Persistent before any output.",
    );
    // INF-16723 review finding F2: a conversation whose Persistent stopped says it is back at Max.
    expect(persistentNote({ ...ASTRA, name: "GPT-6.3 Astra" }, { sent: "max" })).toBe(
      "GPT-6.3 Astra: Persistent stopped. Back to Max reasoning.",
    );
  });
});

describe("every case of a task's Persistent ask", () => {
  // INF-16723 review finding F5: a bounded check over the whole table of
  // INF-16713's plan item 2: a named effort decides alone, Persistent only
  // when it is Persistent; with none named, a Settings Persistent choice
  // asks it unless the task is Quick.
  it("asks Persistent exactly when it is named, or chosen in Settings for a task that is not Quick", () => {
    const named = ["persistent", "max", "high", undefined] as const;
    const wrong: string[] = [];
    let cases = 0;
    for (const effort of named)
      for (const settingsPersistent of [true, false])
        for (const rigor of ["quick", "reviewed"] as const) {
          cases++;
          const { core, tasks } = setup({ settingsPersistent, rigor });
          if (effort) tasks.updateFields("build", { reasoning: effort }, "firstmate");
          const expected =
            effort === undefined
              ? settingsPersistent && rigor !== "quick"
              : effort === "persistent";
          const asked = asksPersistent(core, "build", ASTRA);
          const deadline = persistentAskFor(core, "build", ASTRA);
          if (asked !== expected || (deadline !== undefined) !== expected)
            wrong.push(`${effort ?? "none"}, Settings ${settingsPersistent}, ${rigor}: ${asked}`);
        }
    expect(cases).toBe(16);
    expect(wrong).toEqual([]);
  });
});

describe("a Persistent turn's time budget", () => {
  it("names the deadline and the time now, and says how to use and wait out the time", () => {
    const note = crewmateTimeBudgetNote("Thu, Dec 24, 9:00 AM PST", "Wed, Dec 23, 9:00 AM PST");
    expect(note).toContain("You have until Thu, Dec 24, 9:00 AM PST for this task.");
    expect(note).toContain("It is Wed, Dec 23, 9:00 AM PST now.");
    expect(note).toContain("Read the time with `date`");
    expect(note).toContain("keep improving and verifying your result");
    expect(note).toContain("end your turn: the app wakes you when it arrives");
    expect(note).toContain("Stay within this task's scope");
    expect(note).toContain("Send your report before the deadline.");
  });
});

describe("the time budget on a crew turn", () => {
  const runtime = (sent?: "persistent" | "max") =>
    ({
      accountId: "acct_chatgpt",
      ...(sent ? { persistentSent: sent } : {}),
      session: { modelRef: () => ASTRA, reasoning: () => ({ level: "max", persistent: true }) },
    }) as unknown as TaskRuntime;

  it("rides every Persistent turn until the deadline, and none after it", () => {
    const { core, tasks, tick } = setup();
    tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    const first = timeBudgetNoteFor(core, "build", runtime());
    expect(first).toMatch(/^Time budget \(Persistent reasoning\):/);
    const sent = persistentAskFor(core, "build", ASTRA);
    startPersistentBudget(core, "build", { sent: "persistent", until: sent?.until });
    tick(60_000);
    const second = timeBudgetNoteFor(core, "build", runtime("persistent"));
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    tick(PERSISTENT_BUDGET_MS);
    expect(timeBudgetNoteFor(core, "build", runtime("persistent"))).toBeUndefined();
  });

  it("rides no turn of a task that runs Max", () => {
    const named = setup();
    named.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(timeBudgetNoteFor(named.core, "build", runtime("max"))).toBeUndefined();
    const unoffered = setup({ offered: false });
    unoffered.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(timeBudgetNoteFor(unoffered.core, "build", runtime())).toBeUndefined();
    expect(timeBudgetNoteFor(setup().core, "build", runtime())).toBeUndefined();
  });
});
