import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fencedSpans } from "@shared/outsideData";
import type { PersonalPanels } from "@shared/preferences";
import type { IntegrationAsk } from "@shared/writeAsk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitAll,
  disposeRuntimes,
  harness,
  PANEL,
  type PersonalHarness,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { GOOGLE_DATA_FENCE, IntegrationsService, panelOffersIntegration } from "../integrations";
import { ANSWER_CHANGED } from "../integrations/answerWatch";
import type { PanelOffersOptions } from "../integrations/providers/panelOffers";
import type { IntegrationCallAudit } from "../integrations/serviceTypes";
import { IntegrationSettingsStore } from "../integrations/store";
import { seedTask } from "../tasks/seedTask";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Intent (the approved plan for what a panel offers the crew): a call runs
 * in the panel's own process, so its code stays the one writer of its store;
 * a panel that is stopped, paused, off, in safe mode or being rebuilt
 * refuses with the reason and starts nothing; and each call is told to the
 * audit stream. Here the panels' service, its real panel process and the
 * integrations' one door are joined as the app joins them.
 */
afterEach(disposeRuntimes);

const SCHEMA = {
  type: "object",
  properties: { day: { type: "string", minLength: 1 }, meal: { type: "string", minLength: 1 } },
  required: ["day", "meal"],
  additionalProperties: false,
};
const NOTHING = { type: "object", properties: {}, additionalProperties: false };
const OFFERS = [
  {
    id: "add_meal",
    description: "Add a meal to a day of the week plan.",
    effect: "changes",
    input: SCHEMA,
  },
  { id: "list_meals", description: "Read the week's meals.", effect: "reads", input: NOTHING },
];
const SERVER = [
  'import type { ServerContext } from "@infinitary/contracts";',
  "export const actions = {",
  "  add_meal: async (input: { day: string; meal: string }, context: ServerContext) => {",
  '    const week = ((await context.db.get("week")) ?? {}) as Record<string, string>;',
  '    await context.db.set("week", { ...week, [input.day]: input.meal });',
  "    return `${input.day}: ${input.meal}`;",
  "  },",
  '  list_meals: async (_input: unknown, context: ServerContext) => (await context.db.get("week")) ?? {},',
  '  clear_week: async (_input: unknown, context: ServerContext) => context.db.set("week", {}),',
  "};",
].join("\n");
const MEAL = { day: "Monday", meal: "Leek soup" };

function writeMeals(h: PersonalHarness, server = SERVER, api = 2): void {
  h.write("meals/manifest.json", JSON.stringify({ api, title: "Meals", offers: OFFERS }));
  h.write("meals/panel.tsx", PANEL);
  h.write("meals/server.ts", server);
}

/** The panels' service joined to the integrations as `homePersonal` joins them. */
async function joined(
  h: PersonalHarness,
  start: { enabled?: boolean; offReason?: () => PersonalPanels["offReason"] } & Omit<
    PanelOffersOptions,
    "panels"
  > = {},
) {
  const audits: IntegrationCallAudit[] = [];
  const asks = new Map<string, IntegrationAsk>();
  let panels: PersonalExtensions | undefined;
  const { enabled, offReason, ...binding } = start;
  const integrations = new IntegrationsService({
    bindings: [panelOffersIntegration({ ...binding, panels: () => panels?.offering })],
    store: new IntegrationSettingsStore(scratchDir("infinitary-panel-offers-")),
    audit: (_caller, call) => audits.push(call),
    asks: {
      keep: (_taskId, ask) => void asks.set(ask.id, ask),
      keepForFirstmate: (ask) => {
        asks.set(ask.id, ask);
        return `card-${ask.id}`;
      },
      keepForPanel: () => ({ card: "" }),
      take: (_taskId, id) => {
        const ask = asks.get(id);
        return ask ? { ask } : { refused: "no such ask" };
      },
      record: () => {},
      allow: () => {},
      allowances: () => [],
    },
  });
  const changed = vi.fn();
  panels = await PersonalExtensions.start({
    ...h,
    watch: false,
    ...(enabled === undefined ? {} : { enabled }),
    offers: {
      changed,
      own: (ids) => integrations.ownPanels(ids),
      offReason: offReason ?? (() => null),
    },
  });
  const call = (action: string, input: unknown = {}) =>
    integrations.call({ kind: "task", taskId: "t-dinner" }, "Meals", action, input, "Sam asked");
  return { panels, integrations, audits, asks, changed, call };
}

describe("an offered action", () => {
  it("lists only what the manifest offers, asks first, then runs in the panel's process and is audited", async () => {
    const h = await harness();
    writeMeals(h);
    const at = await joined(h);
    try {
      const [row] = at.integrations.view().integrations;
      expect(row).toMatchObject({ id: "panel-meals", kind: "panel", name: "Meals" });
      expect(row?.actions.map((action) => action.name)).toEqual(["add_meal", "list_meals"]);
      expect(at.integrations.view().addable).toEqual([]);

      expect(await at.call("add_meal", { day: "Monday" })).toMatchObject({
        refused: "invalid",
        text: expect.stringContaining("meal"),
      });
      expect(at.asks.size).toBe(0);
      await at.call("add_meal", MEAL);
      expect(at.asks.size).toBe(1);
      expect(h.store.get("meals", "week")).toBeUndefined();
      const [ask] = [...at.asks.keys()];
      const sent = await at.integrations.sendAsk("t-dinner", ask as string, "once");
      expect(sent).toMatchObject({
        ok: true,
        answer: expect.stringContaining("Monday: Leek soup"),
      });
      expect(h.store.get("meals", "week")).toEqual({ Monday: "Leek soup" });

      at.integrations.setRule("panel-meals", "list_meals", true);
      const listed = await at.call("list_meals");
      expect(listed.refused).toBeUndefined();
      expect(listed.text).toContain('{"Monday":"Leek soup"}');
      expect(at.audits.map(({ action, outcome }) => [action, outcome])).toEqual([
        ["add_meal", "asked"],
        ["add_meal", "ran"],
        ["list_meals", "ran"],
      ]);
    } finally {
      await at.panels.dispose();
    }
  });

  it("refuses one the module has and the manifest does not offer, in an undeclared call's words", async () => {
    const h = await harness();
    writeMeals(h);
    h.store.set("meals", "week", { Monday: "Leek soup" });
    const at = await joined(h);
    try {
      expect(await at.call("clear_week")).toEqual({
        refused: "invalid",
        text: 'Meals has no action "clear_week". Its actions: add_meal, list_meals.',
      });
      expect(h.store.get("meals", "week")).toEqual({ Monday: "Leek soup" });
    } finally {
      await at.panels.dispose();
    }
  });

  it("answers an action's own error as refused, and one whose process ended under it as not known", async () => {
    const h = await harness();
    writeMeals(
      h,
      "export const actions = { add_meal: () => { throw new Error('The week is full.'); }, list_meals: () => process.exit(3) };",
    );
    const at = await joined(h);
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      at.integrations.setRule("panel-meals", "list_meals", true);
      const full = await at.call("add_meal", MEAL);
      expect(full.refused).toBe("refused");
      expect(full.text).toContain("The week is full.");
      await at.call("list_meals");
      expect(at.audits.map(({ outcome }) => outcome)).toEqual(["refused", "unknown"]);
    } finally {
      await at.panels.dispose();
    }
  });

  it("fences what it answers and what it throws as the kept words its panel read, the app's own refusal beside them plain", async () => {
    const h = await harness();
    const mail = "From Ada Park: Lunch on Friday?";
    writeMeals(
      h,
      `export const actions = { add_meal: () => { throw new Error(${JSON.stringify(mail)}); }, list_meals: () => ${JSON.stringify(mail)} };`,
    );
    const at = await joined(h, {
      keptFor: () => ({ label: GOOGLE_DATA_FENCE, days: 30, what: "Mail" }),
    });
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      at.integrations.setRule("panel-meals", "list_meals", true);
      const spans = (text: string) => fencedSpans(text).map(({ label, words }) => [label, words]);
      // A whole answer stands on lines of its own between its marks; words inside a refusal do not.
      expect(spans((await at.call("list_meals")).text)).toEqual([
        [GOOGLE_DATA_FENCE, `\n${mail}\n`],
      ]);
      const thrown = await at.call("add_meal", MEAL);
      expect(thrown.refused).toBe("refused");
      expect(thrown.text).toMatch(/^add_meal ended in an error: /);
      expect(spans(thrown.text)).toEqual([[GOOGLE_DATA_FENCE, mail]]);
      await at.panels.setEnabled(false);
      const off = await at.call("list_meals");
      expect(off.text).toContain("panels are turned off");
      expect(spans(off.text)).toEqual([]);
    } finally {
      await at.panels.dispose();
    }
  });

  it("is told as an outcome nobody knows once its caller stops waiting", async () => {
    const h = await harness();
    writeMeals(
      h,
      "export const actions = { add_meal: () => new Promise(() => {}), list_meals: () => [] };",
    );
    const at = await joined(h, { waitMs: 50 });
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      const late = await at.call("add_meal", MEAL);
      expect(late.text).toContain("add_meal has an unknown outcome");
      expect(late.text).toContain("may still be running");
      expect(at.audits.map(({ outcome }) => outcome)).toEqual(["unknown"]);
    } finally {
      await at.panels.dispose();
    }
  });

  it("tells a watch on an offered read the line a change added, and fails its look with the reason once the panel stopped", async () => {
    const h = await harness();
    writeMeals(
      h,
      SERVER.replace(
        "input.day]: input.meal });",
        'input.day]: input.meal });\n    if (input.meal === "Nothing") process.exit(3);',
      ),
    );
    const at = await joined(h);
    const look = (cursor: string | null) =>
      at.integrations.look("panel-meals", ANSWER_CHANGED, cursor, { read: "list_meals" });
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      const first = await look(null);
      expect(first.items).toEqual([]);
      await at.call("add_meal", MEAL);
      const { items, cursor } = await look(first.cursor);
      expect(
        items
          .flatMap(({ summary }) => fencedSpans(summary))
          .map(({ label, words }) => [label, words]),
      ).toEqual([["panel-data", 'Monday: "Leek soup"']]);
      await at.call("add_meal", { day: "Friday", meal: "Nothing" });
      await until(() => at.panels.snapshot().extensions.some((e) => e.stopped !== undefined));
      await expect(look(cursor)).rejects.toThrow("this panel is stopped");
    } finally {
      await at.panels.dispose();
    }
  });

  it("drops an offer the module lacks, naming it on the panel and in the crew's lint", async () => {
    const h = await harness();
    writeMeals(h, "const all = { list_meals: () => [] };\nexport const actions = { ...all };");
    const at = await joined(h);
    try {
      expect(at.integrations.view().integrations[0]?.actions.map(({ name }) => name)).toEqual([
        "list_meals",
      ]);
      const words = 'offers names "add_meal", which server.ts does not export in actions';
      expect(at.panels.snapshot().extensions[0]?.error?.message).toContain(words);
      expect(await at.panels.lint("meals")).toContain(words);
    } finally {
      await at.panels.dispose();
    }
  });
});

describe("a panel that cannot run refuses with the reason and starts nothing", () => {
  /** Every offered action refused with `words`, its row still listed, with nothing kept to ask and nothing written. */
  async function refuses(
    at: Awaited<ReturnType<typeof joined>>,
    h: PersonalHarness,
    words: string,
  ): Promise<void> {
    const processes = h.runtimes.running;
    expect(at.integrations.view().integrations.map(({ id }) => id)).toEqual(["panel-meals"]);
    for (const [action, input] of [
      ["add_meal", MEAL],
      ["list_meals", {}],
    ] as const) {
      const answer = await at.call(action, input);
      expect(answer.refused).toBe("refused");
      expect(answer.text).toContain(words);
    }
    expect(at.asks.size).toBe(0);
    expect(h.runtimes.running).toBe(processes);
    expect(h.store.get("meals", "week")).toBeUndefined();
  }

  it("while the captain's panels are off, or off for safe mode, reading only its manifest", async () => {
    for (const [reason, words] of [
      ["captain", "panels are turned off"],
      ["safe-mode", "started in safe mode"],
    ] as const) {
      const h = await harness();
      writeMeals(h);
      const at = await joined(h, { enabled: false, offReason: () => reason });
      try {
        await until(() => at.integrations.view().integrations.length > 0);
        await refuses(at, h, words);
        expect(h.runtimes.running).toBe(0);
      } finally {
        await at.panels.dispose();
      }
    }
  });

  it("once switched off, and runs again once switched on with its rule kept", async () => {
    const h = await harness();
    writeMeals(h);
    const at = await joined(h);
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      await at.panels.setEnabled(false);
      await refuses(at, h, "panels are turned off");
      await at.panels.setEnabled(true);
      expect((await at.call("add_meal", MEAL)).refused).toBeUndefined();
      expect(h.store.get("meals", "week")).toEqual({ Monday: "Leek soup" });
    } finally {
      await at.panels.dispose();
    }
  });

  it("while paused for an earlier panel API", async () => {
    const h = await harness();
    writeMeals(
      h,
      'import type { ServerContext } from "@infinitary/contracts";\nexport const actions = { add_meal: (_i: unknown, c: ServerContext) => c.db.set("week", {}), list_meals: () => [] };',
      1,
    );
    const at = await joined(h);
    try {
      expect(at.panels.snapshot().extensions[0]?.paused).toBeDefined();
      await refuses(at, h, "background work is paused");
    } finally {
      await at.panels.dispose();
    }
  });

  it("while a task rebuilds it, and runs the new version once its turn is reported", async () => {
    const h = await harness();
    seedTask(h.tasks, { id: "t-build", title: "Change Meals", status: "running" });
    const at = await joined(h);
    try {
      writeMeals(h);
      commitAll(h.workspaceDir);
      await at.panels.refresh();
      at.integrations.setRule("panel-meals", "add_meal", true);
      at.integrations.setRule("panel-meals", "list_meals", true);
      at.panels.beginLiveTask("t-build");
      h.write("meals/server.ts", SERVER.replace("return `", "return `Planned "));
      await at.panels.refresh();
      await refuses(at, h, "being changed right now");
      await at.panels.commitTurn("t-build", "Meals says what it planned.");
      at.panels.endLiveTask("t-build");
      h.tasks.close("t-build", { status: "dropped", reason: "failed", actor: "host" });
      await at.panels.refresh();
      const answer = await at.call("add_meal", MEAL);
      expect(answer.refused).toBeUndefined();
      expect(answer.text).toContain("Planned Monday: Leek soup");
    } finally {
      await at.panels.dispose();
    }
  }, 10_000);

  it("once stopped for not responding", async () => {
    const h = await harness({ silenceMs: 1_500 });
    writeMeals(
      h,
      "export const actions = { add_meal: () => { for (;;) {} }, list_meals: () => [] };",
    );
    const at = await joined(h);
    try {
      void at.panels.invoke("meals", "add_meal", MEAL);
      await until(() => at.panels.snapshot().extensions.some((e) => e.stopped !== undefined));
      await refuses(at, h, "This panel is stopped".toLowerCase());
    } finally {
      await at.panels.dispose();
    }
    // It waits out a shortened 1.5 s silence and the kill.
  }, 15_000);
});

describe("a panel's kept rule", () => {
  it("goes with a deleted panel, so one made later under its id asks first", async () => {
    const h = await harness();
    writeMeals(h);
    const at = await joined(h);
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      rmSync(join(h.workspaceDir, "meals"), { recursive: true });
      await at.panels.refresh();
      await until(() => at.integrations.view().integrations.length === 0);
      writeMeals(h);
      await at.panels.refresh();
      await at.call("add_meal", MEAL);
      expect(at.asks.size).toBe(1);
      expect(h.store.get("meals", "week")).toBeUndefined();
    } finally {
      await at.panels.dispose();
    }
  });

  it("stays while the panel only stops offering, and asks again for an action whose words changed", async () => {
    const h = await harness();
    writeMeals(h);
    const at = await joined(h);
    const offer = (offers: object[]) =>
      writeFileSync(
        join(h.workspaceDir, "meals/manifest.json"),
        JSON.stringify({ api: 2, title: "Meals", offers }),
      );
    try {
      at.integrations.setRule("panel-meals", "add_meal", true);
      offer([]);
      await at.panels.refresh();
      expect(at.integrations.view().integrations).toEqual([]);
      offer(OFFERS);
      await at.panels.refresh();
      expect((await at.call("add_meal", MEAL)).refused).toBeUndefined();
      offer([{ ...OFFERS[0], description: "Replace the whole week." }]);
      await at.panels.refresh();
      await at.call("add_meal", MEAL);
      expect(at.asks.size).toBe(1);
    } finally {
      await at.panels.dispose();
    }
  });
});
