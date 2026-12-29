import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSteps, fixSteps, phoneGenerators } from "../scripts/check-quick.ts";
import { HOST_MODULES } from "../scripts/phone-card-modules.ts";

// The quick check contract (docs/testing/check-quick.md) selects phone generators by input and leaves types and tests to GitHub.
const modules = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", HOST_MODULES), "utf8"),
) as Record<string, string[]>;

describe("check:quick's phone generators", () => {
  it("generates the card files for every file the card hosts are built from", () => {
    const carried = [...new Set(Object.values(modules).flat())];
    expect(carried.length).toBeGreaterThan(0);
    expect(
      carried.filter((path) => !phoneGenerators([path], modules).includes("generate-phone-cards")),
    ).toEqual([]);
  });

  it("generates nothing for a change to docs, a release note and the app's own core", () => {
    expect(
      phoneGenerators(
        ["docs/forge.md", "release-notes/changes/quiet-line-wakes.json", "src/main/index.ts"],
        modules,
      ),
    ).toEqual([]);
  });

  it("generates the files that bundle the catalog when a message changes", () => {
    expect(phoneGenerators(["src/shared/i18n/messages/en/card.json"], modules)).toEqual(
      expect.arrayContaining(["generate-phone-cards", "generate-phone-settings"]),
    );
  });

  it("generates a file again when its output was edited by hand", () => {
    expect(
      phoneGenerators(["ios/Infinitary/InfinitaryApp/SettingsWords.generated.js"], modules),
    ).toContain("generate-phone-settings");
  });
});

describe("check:quick's steps", () => {
  // The approved quick-check-rules part of the Dec 25–26 development review calls for both input gates and five unconditional checks.
  it("selects the new rules across every subset of the relevant input classes, with or without a commit", () => {
    const cases = [
      ["docs/forge.md", false, false],
      ["src/renderer/index.html", false, false],
      ["src/shared/i18n/messages/fr/card.json", false, false],
      ["src/main/index.ts", true, true],
      ["src/shared/wordingMarks.test.ts", false, true],
      ["src/shared/i18n/messages/en/card.json", false, true],
      ["tests/e2e/architecture-map.spec.ts", false, true],
      ["tests/helpers/scratchDirs.ts", false, true],
      ["tests/lint/e2eFrameActions.ts", false, true],
      ["scripts/affected-journeys.ts", false, true],
      ["scripts/lint-e2e-frames.ts", false, true],
      ["scripts/second-copies-ledger.ts", true, false],
      ["scripts/hold-reads.ts", true, false],
      ["pnpm-lock.yaml", true, true],
    ] as const;
    expect(cases.filter(([path]) => !existsSync(join(import.meta.dirname, "..", path)))).toEqual(
      [],
    );
    const always = [
      "scripts/docs-site-languages.ts",
      "scripts/generate-review-fingerprints.ts",
      "scripts/limits.ts",
      "scripts/main-thread-waits.ts",
      "scripts/phone-owner-witnesses.ts",
    ];
    const copies = "scripts/second-copies.ts";
    const frames = "scripts/lint-e2e-frames.ts";
    const observed = new Set([...always, copies, frames]);
    const mismatches = [];
    for (const committed of [false, true]) {
      for (let mask = 0; mask < 2 ** cases.length; mask++) {
        const selected = cases.filter((_, index) => mask & (1 << index));
        const touched = selected.map(([path]) => path);
        const groups = checkSteps({ touched, generators: [], base: "HEAD", committed });
        const actual = groups
          .flat()
          .map(({ args }) => args[0])
          .filter((path) => path !== undefined && observed.has(path))
          .sort();
        const expected = [
          ...always,
          ...(selected.some(([, reads]) => reads) ? [copies] : []),
          ...(selected.some(([, , reads]) => reads) ? [frames] : []),
        ].sort();
        if (actual.join() !== expected.join())
          mismatches.push({ touched, committed, actual, expected });
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("repairs recorded fingerprints before checking the translated pages that use them", () => {
    const groups = checkSteps({ touched: [], generators: [], base: "HEAD", committed: false });
    expect(
      groups
        .find((group) => group.some(({ label }) => label === "docs-site-languages"))
        ?.map(({ command, args }) => [command, ...args]),
    ).toEqual([
      ["node", "scripts/generate-review-fingerprints.ts", "--write", "--check"],
      ["node", "scripts/docs-site-languages.ts", "--check"],
    ]);
  });
  it("runs no typecheck or test even when every optional check runs", () => {
    const steps = [
      ...fixSteps(["src/main/index.ts"]),
      ...checkSteps({
        touched: ["package.json"],
        generators: phoneGenerators(["package.json"], modules),
        base: "HEAD",
        committed: true,
      }).flat(),
    ];
    const ran = steps.map((step) => [step.command, ...step.args].join(" "));
    expect(
      ran.filter((command) =>
        /typecheck|\btsc\b|tsrs|vitest|playwright|unit-repeats|test-phone|pnpm (run )?test/.test(
          command,
        ),
      ),
    ).toEqual([]);
  });
});
