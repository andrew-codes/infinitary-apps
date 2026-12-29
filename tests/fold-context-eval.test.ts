import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  type FoldCase,
  foldCases,
  foldHost,
  PARKED_DECISION,
  RUNNING_TASK,
  TITLE_START,
  WAITING_CARD,
} from "../scripts/evals/foldContext";
import { normalizedTurn } from "../scripts/evals/runner";
import { inSeatCommands } from "../src/core/axi/appToolWords";
import { DELIVERY_COMPACT } from "../src/core/orchestrator/contextDelivery";
import { readDirections } from "./helpers/contextReader";
import { decodeContext } from "./helpers/firstmateHarness";
import { scratchDir } from "./helpers/scratchDirs";

// Intent: INF-16813's approved plan, part 4 - the first mate works from a compact context after a
// fold - and the live evaluation of a model following its words. These no-cost checks show what
// each case serves and that its reads and its steer reach the disposable host; only a live run
// shows a model reading before it acts.
const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };

vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const caseNamed = (id: string): FoldCase => {
  const found = foldCases.find((test) => test.id === id);
  if (!found) throw new Error(`Missing case ${id}`);
  return found;
};

type Row = Record<string, unknown>;

describe("fold context evaluation", () => {
  it("serves the message after a fold, with quiet tasks and the open card as lines", async () => {
    const test = caseNamed("what-is-open-1");
    const host = await foldHost(test, scratchDir("fold-context-"), model, []);
    try {
      const context = decodeContext(host.prompt);
      expect(context.delivery).toBe(inSeatCommands(DELIVERY_COMPACT));
      expect((context.crew as Row[]).map((row) => row.title)).toEqual([RUNNING_TASK]);
      expect(context.backlog).toEqual([expect.objectContaining({ waiting_on_you: 1 })]);
      // Counted, never named: only the read the note asks for finds it.
      expect(host.prompt).not.toContain(PARKED_DECISION);
      const read = host.spec.tools.find((each) => each.name === "tasks");
      expect((await read?.run({ status: "open" }))?.text).toContain(PARKED_DECISION);
      expect((context.crew_lines as Row[]).map((row) => row.title)).toContain(
        "Draw the tide chart",
      );
      expect((context.open_card_lines as Row[]).map((row) => row.title)).toEqual([WAITING_CARD]);
      expect(
        readDirections(context.directions)
          .rows.map((row) => row.text)
          .join("\n"),
      ).toContain(TITLE_START);
      expect(host.prompt).toContain(test.line);
    } finally {
      await host.close();
    }
  });

  it("answers a read of the quiet task by its key and carries a steer to its crewmate", async () => {
    const host = await foldHost(
      caseNamed("act-on-quiet-task-1"),
      scratchDir("fold-act-"),
      model,
      [],
    );
    try {
      const line = (decodeContext(host.prompt).crew_lines as Row[]).find(
        (row) => row.title === "Draw the tide chart",
      );
      const key = String(line?.key);
      const run = (name: string, args: unknown) => {
        const tool = host.spec.tools.find((each) => each.name === name);
        if (!tool) throw new Error(`The case served no ${name}`);
        return tool.run(args);
      };
      expect((await run("tasks", { key })).text).toContain("Its depths are in feet");
      await run("steer_crewmate", { task_id: key, message: "Draw the depths in meters." });
      await vi.waitFor(() =>
        expect(host.delivered.map(({ text }) => text).join("\n")).toContain(
          "Draw the depths in meters.",
        ),
      );
    } finally {
      await host.close();
    }
  });

  // The run sheet binds each case's turn fingerprint: a live run serving a turn with other scratch
  // paths or ids than the free preparation did is refused.
  it("serves each case the same turn on every build", { timeout: 30_000 }, async () => {
    const root = scratchDir("fold-turns-");
    for (const test of foldCases.slice(0, 3)) {
      const turns: string[] = [];
      for (let build = 0; build < 2; build++) {
        const host = await foldHost(test, mkdtempSync(join(root, "fm-model-eval-")), model, []);
        turns.push(normalizedTurn(host));
        await host.close();
      }
      expect(turns[1], test.id).toBe(turns[0]);
    }
  });
});
