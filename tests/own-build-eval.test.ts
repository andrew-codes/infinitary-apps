import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ownBuildCases, ownBuildHost } from "../scripts/evals/ownBuild";
import { normalizedTurn } from "../scripts/evals/runner";
import { decodeContext } from "./helpers/firstmateHarness";
import { scratchDir } from "./helpers/scratchDirs";

// Intent: the approved plan for outside request #679 asks the first mate to answer from its own
// version, its channel and any offered version. This no-cost check shows the live evaluation serves
// those facts and the note, the same on every build, as its approved run sheet needs; only a live
// run shows a model answering from them.
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

it("serves each own-build case its version line and the note, the same on every build", async () => {
  const root = scratchDir("own-build-turns-");
  const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };
  const lines: Record<string, unknown> = {};
  for (const test of ownBuildCases) {
    const turns: string[] = [];
    for (let build = 0; build < 2; build++) {
      const host = await ownBuildHost(test, mkdtempSync(join(root, "fm-model-eval-")), model, []);
      try {
        turns.push(normalizedTurn(host));
        if (build === 0) lines[test.id] = decodeContext(host.prompt).computer_versions;
      } finally {
        await host.close();
      }
    }
    expect(turns[1], test.id).toBe(turns[0]);
    expect(turns[0]).toContain("never say Infinitary cannot when only this build lacks it");
  }
  const line = { id: "this-mac", name: "Home", role: "home", connected: true, version: "0.8.20" };
  expect(lines).toEqual({
    "page-with-offer": [{ ...line, channel: "stable", offered: "0.8.21" }],
    "page-no-offer": [{ ...line, channel: "stable" }],
    "release-named": [{ ...line, channel: "stable", offered: "0.8.21" }],
  });
}, 30_000);
