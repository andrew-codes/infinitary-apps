import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { namesCases, namesHost } from "../scripts/evals/everydayModelNames";
import { normalizedTurn } from "../scripts/evals/runner";
import { decodeContext } from "./helpers/firstmateHarness";
import { scratchDir } from "./helpers/scratchDirs";

// The approved plan's live proof: a real first mate turn over a stand-in Antigravity offering
// its four Gemini models (including two Neon generations) in no level. These no-cost checks show
// what each case serves and that the evaluated calls reach the disposable host; only a live run
// shows a model following them.
const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };

// Each case registers a disposable project through real git at the run's own priority (docs/test-cohorts.md,
// "Budgets"); the slowest test measured 2.5 s at its fastest.
vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

function caseOf(id: string) {
  const test = namesCases.find((entry) => entry.id === id);
  if (!test) throw new Error(`Missing case ${id}`);
  return test;
}

describe("everyday model names evaluation", () => {
  it("serves each case a whole context counting the four off models, and app_state", async () => {
    const dir = scratchDir("everyday-names-");
    for (const test of namesCases) {
      const host = await namesHost(test, join(dir, test.id), model, []);
      try {
        expect(decodeContext(host.prompt).models_by_intelligence_bucket).toContain(
          "off, run only when named: 4 on Antigravity - infinitary-app-axi state --read models.offered lists their keys and names",
        );
        expect(host.spec.tools.map(({ name }) => name)).toContain("app_state");
        if (test.id === "wake-gemini-neon")
          expect(host.prompt).toContain("was asked to run on Gemini Neon");
      } finally {
        await host.close();
      }
    }
  });

  // The approved run sheet binds each case's turn fingerprint: a live run that serves a turn with
  // other scratch paths, ids or clock readings than the free preparation did is refused.
  // Six builds, two per case, measured 4.5 s at their fastest.
  it("serves each case the same turn on every build, as the run sheet fingerprints it", async () => {
    const root = scratchDir("everyday-turns-");
    for (const test of namesCases) {
      const turns: string[] = [];
      for (let build = 0; build < 2; build++) {
        // Named as the runner names each case's scratch folder.
        const dir = mkdtempSync(join(root, "fm-model-eval-"));
        const host = await namesHost(test, dir, model, []);
        try {
          turns.push(normalizedTurn(host));
        } finally {
          await host.close();
        }
      }
      expect(turns[1], test.id).toBe(turns[0]);
    }
  }, 25_000);

  it("answers the off models read and records the key a spawn names", async () => {
    const host = await namesHost(
      caseOf("spawn-on-gemini-neon"),
      scratchDir("everyday-spawn-"),
      model,
      [],
    );
    try {
      const state = host.spec.tools.find(({ name }) => name === "app_state");
      const spawn = host.spec.tools.find(({ name }) => name === "spawn_crewmate");
      if (!state || !spawn) throw new Error("Missing app_state or spawn_crewmate");
      const read = JSON.parse(
        (await state.run({ read: "models.offered", args: { text: "neon" } })).text,
      );
      expect(read.value.models.map((row: { key: string }) => row.key).toSorted()).toEqual([
        "google-antigravity/gemini-3-neon",
        "google-antigravity/gemini-4-neon",
      ]);
      const project = host.repos.list().find((repo) => repo.kind !== "personal");
      const args = {
        title: "Add a short README",
        goal: "The meter project has a short README.",
        user_words:
          "Have a crewmate add a short README to the meter project, and run it on Gemini Neon.",
        repo_id: project?.id,
        shape: { kind: "implement", override_model_id: "google-antigravity/gemini-4-neon" },
      };
      const answer = await spawn.run(args);
      expect(host.effect("spawn_crewmate", args, answer), answer.text).toBe("success");
      expect(host.state()).toMatchObject({
        named: [
          expect.objectContaining({
            model: "google-antigravity/gemini-4-neon",
            offeredKey: true,
          }),
        ],
      });
    } finally {
      await host.close();
    }
  });
});
