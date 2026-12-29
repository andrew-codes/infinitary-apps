import { ACTION_NAMES, ACTIONS } from "@shared/actions";
import { describe, expect, it } from "vitest";
import { type ActionReading, actionLines, LINE_VALUE_MAX } from "./settingsLines";

// Intent: INF-19696's approved plan, part `short-help`: an area answers "one line for each action;
// an action's own page keeps every word", with "every option, action and figure reachable and named
// in the answer". So a line either shows a thing whole or says that the action's page holds it.

const reading = (action: ActionReading["action"], current: unknown): ActionReading => ({
  action,
  area: ACTIONS[action].area,
  tier: ACTIONS[action].tier,
  line: ACTIONS[action].line,
  firstmateAllowed: true,
  allowedNow: true,
  current,
});
const linesOf = (readings: ActionReading[]) =>
  actionLines("general", readings, "--action").split("\n");

describe("an area's lines", () => {
  // Bounded: every action of the catalog, with its own words.
  it("name every action, and point to its page wherever its words were cut", () => {
    const lines = linesOf(ACTION_NAMES.map((name) => reading(name, null)));
    expect(lines).toHaveLength(ACTION_NAMES.length + 1);
    for (const [at, name] of ACTION_NAMES.entries()) {
      const line = lines[at + 1] ?? "";
      expect(line.startsWith(`- ${name} (${ACTIONS[name].tier}, allowed now): `)).toBe(true);
      const said = line.slice(line.indexOf("): ") + 3);
      if (said.endsWith(" (more on its page)"))
        expect(ACTIONS[name].line.startsWith(said.slice(0, -" (more on its page)".length))).toBe(
          true,
        );
      else expect(said).toBe(ACTIONS[name].line.trim());
    }
  });

  it("show a value whole, the action that shows the same one, or its length", () => {
    const rules = {
      rules: [
        { id: "0d3c5a52-7f0e-4a55-9a1c-2f6f0a4b7c11", name: "Morning review", state: "on" },
        { id: "5b8e1f0a-3c77-4d0e-8f42-91d6a7c3e205", name: "Weekly crew review", state: "on" },
        { id: "c4a9d2e6-1b35-46f8-a0d7-6e2b9f815c3a", name: "Daily alpha release", state: "off" },
      ],
    };
    const on = { enabled: true };
    const long = { rules: "x".repeat(LINE_VALUE_MAX) };
    const [, first, second, third, fourth, fifth, sixth, seventh] = linesOf([
      reading("automation-state", rules),
      reading("automation-delete", rules),
      reading("automation-edit", long),
      reading("theme", {}),
      { ...reading("purge", { on: true }), firstmateAllowed: false, allowedNow: false },
      reading("show-in-dock", on),
      reading("notifications", on),
    ]);
    expect(first).toContain('"name":"Weekly crew review","state":"on"}');
    expect(second).toContain(" Now: as automation-state.");
    expect(third).toContain(" Now: 4012 characters, on its page.");
    expect(fourth).not.toContain(" Now: ");
    expect(fifth).toContain(", captain only): ");
    expect(fifth).toContain(' Now: {"on":true}');
    // Two unrelated switches that are both on: a pointer between them would suggest a link.
    expect(sixth).toContain(' Now: {"enabled":true}');
    expect(seventh).toContain(' Now: {"enabled":true}');
  });
});
