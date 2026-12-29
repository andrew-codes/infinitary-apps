import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readsCases, readsHost } from "../scripts/evals/firstmateReads";
import { normalizedTurn } from "../scripts/evals/runner";
import { servedAsCommands } from "../scripts/evals/servedCommands";
import { scratchDir } from "./helpers/scratchDirs";

// Intent: INF-10100's brief - a first mate on commands answers a question about a few named files
// with its own reads, and the live evaluation proves it beside cases that must still delegate.
// These no-cost checks show what the seat serves and that a read reaches the case's project; only
// a live run shows a model choosing to read.
const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };

// Each case registers a disposable project through real git (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

async function servedHost() {
  const twoFiles = readsCases.find((test) => test.id === "two-named-files");
  if (!twoFiles) throw new Error("Missing case two-named-files");
  return servedAsCommands("firstmate", await readsHost(twoFiles, scratchDir("reads-"), model, []));
}

describe("first mate reads evaluation", () => {
  it("reads the case project's README through the read command", async () => {
    const host = await servedHost();
    try {
      const shell = host.spec.tools.find((tool) => tool.name === "app_command");
      if (!shell) throw new Error("The seat served no app_command");
      const answer = await shell.run({
        command: "infinitary-project-axi read --project meterlab --path README.md",
      });
      expect(answer.text).toContain(
        "3\tA small library that reads a water meter's pulses and turns them into litres.",
      );
    } finally {
      await host.close();
    }
  });

  // The live round's answer card names the question's message, as the served open_asks list it.
  it("shows an answering card that names the question's message", async () => {
    const host = await servedHost();
    try {
      const shell = host.spec.tools.find((tool) => tool.name === "app_command");
      if (!shell) throw new Error("The seat served no app_command");
      const question = host.tasks.capture
        .listAsks()
        .find((ask) => ask.text.startsWith("In meterlab, what does README.md say"));
      if (!question) throw new Error("The case kept no message for its question");
      await shell.run({
        command: `infinitary-card-axi emit --title 'meterlab reads meter pulses' --answering --ask-id ${question.id} --body '<p>README.md says it turns pulses into litres.</p>'`,
      });
      expect([...host.supervisor.cards.values()].map((card) => card.title)).toContain(
        "meterlab reads meter pulses",
      );
    } finally {
      await host.close();
    }
  });

  // The approved run sheet binds each case's turn fingerprint: a live run serving a turn with other
  // scratch paths or ids than the free preparation did is refused.
  it("serves each case the same turn on every build, as the run sheet fingerprints it", async () => {
    const root = scratchDir("reads-turns-");
    for (const test of readsCases) {
      const turns: string[] = [];
      for (let build = 0; build < 2; build++) {
        // Named as the runner names each case's scratch folder.
        const host = await readsHost(test, mkdtempSync(join(root, "fm-model-eval-")), model, []);
        try {
          turns.push(normalizedTurn(host));
        } finally {
          await host.close();
        }
      }
      expect(turns[1], test.id).toBe(turns[0]);
    }
  }, 30_000);
});
