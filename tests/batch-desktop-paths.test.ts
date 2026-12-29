import { describe, expect, it } from "vitest";
import { skipsDesktopSweep } from "../scripts/batch-desktop-paths.ts";
import { PASSED, passedRun, workflow } from "./helpers/batchPullFixtures";
import { runJobNames } from "./helpers/ciJobNames";
import { workflowValue } from "./helpers/releaseWorkflows";

const androidApp = "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneSession.kt";
const sharedFontNotice = "ios/Infinitary/InfinitaryApp/Fonts/Font-licenses.txt";
const iphoneProject = "ios/Infinitary/Infinitary.xcodeproj/project.pbxproj";
const ledger = "release-notes/changes/android-session-owner-files.json";
const desktopInput = "docs/contract.json";
const docs = "docs/testing.md";
const jobs = workflow("batch-checks.yml").jobs;
const skipped = { result: "skipped" };
const success = { result: "success" };
const desktopSkipped = {
  ...passedRun.needs,
  sweep: skipped,
  "critical-path": skipped,
  startup: skipped,
};

// The daily velocity review's fix 3 adopts main's phone path exclusions for the batch.
describe("phone-only batch desktop routing", () => {
  it("skips only for a phone change without a desktop or non-phone companion path other than its ledger", () => {
    const paths = [androidApp, iphoneProject, ledger, sharedFontNotice, desktopInput, docs];
    // The first three bits are phone and ledger paths; the remaining bits block a skip.
    const skipCases = new Set([1, 2, 3, 5, 6, 7]);
    for (let mask = 0; mask < 2 ** paths.length; mask++) {
      const changed = paths.filter((_, bit) => mask & (1 << bit));
      expect(skipsDesktopSweep(changed), changed.join(", ")).toBe(skipCases.has(mask));
    }
    expect(skipsDesktopSweep(undefined)).toBe(false);
  });

  it("skips the desktop jobs and confirms but keeps the Android and notes checks for the Kotlin-only batch", () => {
    const scenario = {
      ...passedRun,
      needs: {
        ...desktopSkipped,
        regenerate: { ...success, outputs: { changed: "false" } },
        "desktop-paths": {
          ...success,
          outputs: { "desktop-skip": String(skipsDesktopSweep([androidApp, ledger])) },
        },
        "android-paths": { ...success, outputs: { android: "true" } },
        android: success,
      },
    };
    const names = runJobNames("batch-pull-request.yml", scenario);
    expect(names).toContain(PASSED);
    expect(names.some((name) => name.includes(" · Android checks / "))).toBe(true);
    expect(names.some((name) => name.endsWith(" · Release notes and phone contract flag"))).toBe(
      true,
    );
    expect(
      names.filter((name) =>
        /Desktop checks|Critical-path journey|Linux startup|allocation retry|confirm|Read the failures|Watch for a stop/i.test(
          name,
        ),
      ),
    ).toEqual([]);
    for (const paths of [
      [iphoneProject, ledger],
      [iphoneProject, sharedFontNotice, ledger],
    ]) {
      const decision = { "desktop-skip": String(skipsDesktopSweep(paths)) };
      const needs = {
        ...scenario.needs,
        "desktop-paths": { ...success, outputs: decision },
        "android-paths": { ...success, outputs: { android: "false" } },
        android: skipped,
      };
      const phoneOnly = paths.length === 2;
      const result = runJobNames("batch-pull-request.yml", {
        ...scenario,
        needs: phoneOnly
          ? needs
          : { ...needs, sweep: success, "critical-path": success, startup: success },
      });
      expect(result).toContain(PASSED);
      expect(result.some((name) => name.includes(" · Desktop checks / "))).toBe(!phoneOnly);
    }
  });

  it("requires a deliberate skip and a passing non-desktop gate to name the tree without desktop results", () => {
    const statuses = { success: true, failure: false, always: true, cancelled: false };
    const verdict = (needs: NonNullable<typeof passedRun.needs>, cancelled = false) =>
      workflowValue(String(jobs.passed?.if), { needs }, { ...statuses, cancelled });
    const routed: NonNullable<typeof passedRun.needs> = {
      ...desktopSkipped,
      "desktop-paths": { ...success, outputs: { "desktop-skip": "true" } },
    };
    expect(verdict(routed)).toBe(true);
    expect(verdict(routed, true)).toBe(false);
    for (const output of [undefined, "false"])
      expect(
        verdict({
          ...routed,
          "desktop-paths": { ...success, outputs: { "desktop-skip": output ?? "" } },
        }),
      ).toBe(false);
    for (const gate of [
      "notes",
      "desktop-paths",
      "android-paths",
      "windows-paths",
      "sweep",
      "critical-path",
      "startup",
    ])
      for (const result of ["failure", "cancelled", "success", "skipped"])
        expect(
          verdict({ ...routed, [gate]: { ...routed[gate], result } }),
          `${gate}: ${result}`,
        ).toBe(
          result === (["sweep", "critical-path", "startup"].includes(gate) ? "skipped" : "success"),
        );
    for (const gate of ["android", "windows"])
      for (const result of ["failure", "cancelled", "success", "skipped"])
        expect(verdict({ ...routed, [gate]: { result } }), `${gate}: ${result}`).toBe(
          result === "success" || result === "skipped",
        );
  });
});
