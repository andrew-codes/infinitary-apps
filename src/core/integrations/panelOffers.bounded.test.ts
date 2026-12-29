import { rmSync } from "node:fs";
import type { PanelOffer } from "@shared/personal/contracts";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { OfferedPanels, type OfferingEntry } from "../personal/offeredPanels";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationAnswer } from "./binding";
import { panelOffersIntegration } from "./providers/panelOffers";
import { IntegrationsService } from "./service";
import { IntegrationSettingsStore } from "./store";

/**
 * The approved plan's rule for what a panel offers, checked on every case up
 * to its bound (method bounded):
 *
 * A caller reaches only the actions a panel's manifest offers, each under its
 * own rule.
 *
 * Reaching is the panel's own code running. An action's own rule is Asks you,
 * where nothing runs before the captain's click, Always allow, where it runs,
 * or Off, where it does not; a rule on another action changes nothing. A
 * panel never reaches another panel, and a panel that cannot run reaches
 * nothing. A click runs an ask only while the panel still offers its action
 * and can run it.
 *
 * Bound: one panel, Meals, whose module exports three actions; every set of
 * them offered (8); four callers (the first mate, a task, an unsafe data
 * reader's task and another panel granted Meals in its manifest); five called
 * names (the three, one the module does not have and one that is not an
 * action's name); three rules on the called action and three on every other;
 * the panel running or stopped; and for an ask, what became of the panel
 * before the click (as it was, no longer offering the action, stopped, or
 * offering it with other words).
 */

const EXPORTED = ["add_meal", "list_meals", "clear_week"] as const;
const CALLED = [...EXPORTED, "drop_tables", "constructor"] as const;
const OFFER: Record<(typeof EXPORTED)[number], PanelOffer> = {
  add_meal: offer("add_meal", "Add a meal to a day.", "changes"),
  list_meals: offer("list_meals", "Read the week's meals.", "reads"),
  clear_week: offer("clear_week", "Take every meal off the week.", "changes"),
};
const RULES = ["asks", "always", "off"] as const;
const CALLERS = ["firstmate", "task", "reader", "panel"] as const;
const BEFORE_CLICK = ["same", "withdrawn", "stopped", "reworded"] as const;
type Rule = (typeof RULES)[number];
type Caller = (typeof CALLERS)[number];
type Called = (typeof CALLED)[number];

function offer(id: string, description: string, effect: PanelOffer["effect"]): PanelOffer {
  return {
    id,
    description,
    effect,
    input: { type: "object", properties: {}, additionalProperties: false },
  };
}

function subsets(): (typeof EXPORTED)[number][][] {
  return Array.from({ length: 2 ** EXPORTED.length }, (_, mask) =>
    EXPORTED.filter((_action, bit) => mask & (1 << bit)),
  );
}

/** Asks kept in memory, as the task record and the first mate's rows keep them. */
function memoryAsks() {
  const asks = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const store: IntegrationAskStore = {
    keep: (_taskId, ask) => {
      asks.set(ask.id, ask);
    },
    keepForFirstmate: (ask) => {
      asks.set(ask.id, ask);
      return `card-${ask.id}`;
    },
    keepForPanel: (ask) => {
      asks.set(ask.id, ask);
      return { card: `card-${ask.id}` };
    },
    take: (_taskId, askId) => {
      const ask = asks.get(askId);
      if (!ask) return { refused: "no such ask" };
      asks.delete(askId);
      return { ask };
    },
    record: () => {},
    allow: (taskId, allowance) => {
      allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
    },
    allowances: (taskId) => allowances.get(taskId) ?? [],
  };
  return { store, asks };
}

function home(root: string, offered: readonly PanelOffer[]) {
  const ran: string[] = [];
  const entry: OfferingEntry = {
    id: "meals",
    source: "yours",
    manifest: { api: 2, title: "Meals", offers: [...offered] },
    // Stands in for the panel's process, which `personalExtensions` starts: it runs any name it is given.
    server: {
      state: "running",
      invoke: async (action: string) => {
        ran.push(action);
        return "Done.";
      },
    } as never,
    stopped: null,
    paused: null,
    error: null,
    builder: null,
  };
  const panels = new OfferedPanels({
    loaded: () => [entry],
    get: (id) => (id === entry.id ? entry : undefined),
    isDrafted: () => false,
    enabled: () => true,
    offReason: () => null,
    workspaceDir: root,
    folders: async () => ["meals"],
    changed: () => {},
    own: () => {},
    log: () => {},
  });
  const kept = memoryAsks();
  const service = new IntegrationsService({
    bindings: [
      panelOffersIntegration({
        panels: () => ({
          offering: () => panels.list(),
          runOffer: (id, action, input) => panels.run(id, action, input),
        }),
      }),
    ],
    store: new IntegrationSettingsStore(root),
    asks: kept.store,
    projectOf: () => "home-site",
    readers: { is: (taskId) => taskId === "t-reader", holds: () => {} },
  });
  return { ran, entry, service, asks: kept.asks };
}

const stop = (entry: OfferingEntry) => {
  entry.stopped = { reason: "unresponsive" } as never;
};

function call(service: IntegrationsService, caller: Caller, action: string) {
  if (caller === "firstmate")
    return service.call({ kind: "firstmate" }, "Meals", action, {}, "Sam asked");
  if (caller === "task")
    return service.forTask("t-dinner").call("Meals", action, {}, undefined, "Sam asked");
  if (caller === "reader")
    return service.forReader("t-reader").call("Meals", action, {}, undefined, "Sam asked");
  return service
    .forPanel({
      key: "yours:shopping",
      title: "Shopping",
      uses: [{ integration: "Meals", actions: [...EXPORTED], why: "Lists what to buy." }],
    })
    .call("Meals", action, {});
}

function setRules(
  service: IntegrationsService,
  offered: string[],
  called: Called,
  own: Rule,
  others: Rule,
) {
  for (const action of offered) {
    const rule = action === called ? own : others;
    if (rule === "always") service.setRule("panel-meals", action, true);
    if (rule === "off") service.configure("panel-meals", { actions: { [action]: false } });
  }
}

describe("a caller reaches only the actions a panel's manifest offers, each under its own rule", () => {
  it("holds for every offered set, caller, name, rule and panel state", async () => {
    let cases = 0;
    let reached = 0;
    for (const offered of subsets())
      for (const caller of CALLERS)
        for (const called of CALLED)
          for (const own of RULES)
            for (const others of RULES)
              for (const stopped of [false, true]) {
                const root = scratchDir("infinitary-panel-offers-");
                const at = home(
                  root,
                  offered.map((action) => OFFER[action]),
                );
                setRules(at.service, offered, called, own, others);
                if (stopped) stop(at.entry);
                const answer = (await call(at.service, caller, called)) as IntegrationAnswer;
                const label = `[${offered}] ${caller} calls ${called}, own ${own}, others ${others}${stopped ? ", stopped" : ""}`;
                const isOffered = (offered as string[]).includes(called);
                const mayReach = isOffered && own === "always" && !stopped && caller !== "panel";
                // A reader is held further by its own limits, so it may be refused where another caller runs.
                if (caller === "reader") expect(at.ran.length && !mayReach, label).toBeFalsy();
                else expect(at.ran, label).toEqual(mayReach ? [called] : []);
                expect(
                  at.ran.every((one) => one === called),
                  label,
                ).toBe(true);
                const asks = isOffered && own === "asks" && !stopped && caller !== "panel";
                if (caller !== "reader") expect(at.asks.size, label).toBe(asks ? 1 : 0);
                if (!asks && !mayReach) expect(answer.refused, label).toBeDefined();
                reached += at.ran.length;
                cases += 1;
                rmSync(root, { recursive: true, force: true });
              }
    // 8 offered sets × 4 callers × 5 names × 3 own rules × 3 others' rules × 2 states.
    expect(cases).toBe(2_880);
    expect(reached).toBeGreaterThan(70);
  }, 300_000);

  it("holds at the click, whatever became of the panel while the card waited", async () => {
    let cases = 0;
    for (const caller of ["firstmate", "task"] as const)
      for (const called of EXPORTED)
        for (const change of BEFORE_CLICK)
          for (const choice of ["once", "always", "deny"] as const) {
            const root = scratchDir("infinitary-panel-offers-click-");
            const at = home(root, Object.values(OFFER));
            await call(at.service, caller, called);
            const label = `${caller}, ${called}, ${change}, ${choice}`;
            const [ask] = [...at.asks.keys()];
            expect(ask, label).toBeDefined();
            if (change === "stopped") stop(at.entry);
            if (change === "withdrawn")
              at.entry.manifest.offers = Object.values(OFFER).filter((one) => one.id !== called);
            if (change === "reworded")
              at.entry.manifest.offers = Object.values(OFFER).map((one) =>
                one.id === called ? { ...one, description: "Do something else entirely." } : one,
              );
            await at.service.sendAsk(
              caller === "task" ? "t-dinner" : "host",
              ask as string,
              choice,
            );
            const runs = choice !== "deny" && change === "same";
            expect(at.ran, label).toEqual(runs ? [called] : []);
            // The click's rule is that action's alone: every other one still asks.
            const before = at.ran.length;
            for (const other of EXPORTED.filter((one) => one !== called))
              await call(at.service, caller, other);
            expect(at.ran.length, label).toBe(before);
            cases += 1;
            rmSync(root, { recursive: true, force: true });
          }
    // 2 callers × 3 actions × 4 changes × 3 choices.
    expect(cases).toBe(72);
  }, 60_000);
});
