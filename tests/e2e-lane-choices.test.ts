import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { laneFiles } from "../scripts/journey-groups.ts";
import { DESKTOP_SUITES } from "./e2e/desktop-suites.ts";
import { APPLICATION_SUITES, RENDERER_SUITES } from "./e2e/lanes.ts";
import { laneChoices, lintLaneChoices } from "./lint/e2eLaneChoices.ts";

// INF-19035's first fix: adding a desktop journey requires choosing one lane.
it("requires a single explicit lane choice for every desktop journey", () => {
  const file = "routine-reports.spec.ts";
  const validSelections = new Set([1, 2, 4]);
  for (let mask = 0; mask < 8; mask++) {
    const chosen = (bit: number) => (mask & bit ? [file] : []);
    const diagnostics = lintLaneChoices([file], {
      renderer: chosen(1),
      application: chosen(2),
      desktop: chosen(4),
    });
    expect(
      diagnostics.map((diagnostic) => diagnostic.file),
      `lane choices ${mask}`,
    ).toEqual(validSelections.has(mask) ? [] : [file]);
  }

  const actualSpecs = readdirSync("tests/e2e", { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".spec.ts"),
  );
  expect(
    lintLaneChoices(actualSpecs, laneChoices(RENDERER_SUITES, APPLICATION_SUITES, DESKTOP_SUITES)),
  ).toEqual([]);
});

// INF-19035's fix must not move trials whose assertions need a quiet machine.
it("keeps real load and elapsed budgets in the serial journey groups", () => {
  const desktop = laneFiles("desktop");
  for (const file of [
    "main-thread-freeze.spec.ts",
    "routine-reports.spec.ts",
    "silence-guard.spec.ts",
    "task-browser-offscreen.spec.ts",
    "task-browser-pictures.spec.ts",
    "task-markers.spec.ts",
    "waiting-move.spec.ts",
  ]) {
    expect(desktop, file).toContain(`tests/e2e/${file}`);
  }
});
