import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { failedPasses, LAST_ATTEMPT, verdict } from "../scripts/phone-daily";
import { endPhoneGate, type PhoneJob } from "../scripts/phone-test-plan";
import { loadYamlFile, root, workflowValue } from "./helpers/releaseWorkflows";

// The ask (DOP-535's part daily-phone-run, a repo rule): "Once a day, at about 3 AM Pacific, every phone part runs on
// every device its row names, on main's newest version ... Skip a day when no phone input changed since the last full
// pass, or when a phone release already ran every part at that version. It never blocks a merge or a release. On a
// failure, rerun the failed part once to tell a flake from a break; a break opens one task that names the part, the
// device and the changes merged since the last full pass."

const PARTS = ["iphone rest", "ipad cards-share", "duo join-read"];
type End = "passed" | "failed" | "never started";

describe("what follows a daily phone run's attempts", () => {
  // Every way three parts can end across three attempts, each attempt running what has not passed, as GitHub's rerun
  // of the failed jobs does.
  it("calls a part broken once its rerun failed too, and never before, for every order of ends", () => {
    const ends: End[] = ["passed", "failed", "never started"];
    const plans = ends.flatMap((one) =>
      ends.flatMap((two) => ends.map((three) => [one, two, three])),
    );
    let cases = 0;
    for (const a of plans)
      for (const b of plans)
        for (const c of plans) {
          cases++;
          const plan = [a, b, c];
          const said = JSON.stringify(plan);
          const passed = new Set<string>();
          const failures: Record<string, number> = {};
          const attempts: string[][] = [];
          for (;;) {
            const at = attempts.length;
            const ran = PARTS.filter((part) => !passed.has(part));
            const failed = ran.filter((part) => plan[PARTS.indexOf(part)]![at] === "failed");
            for (const part of ran)
              if (plan[PARTS.indexOf(part)]![at] === "passed") passed.add(part);
            for (const part of failed) failures[part] = (failures[part] ?? 0) + 1;
            attempts.push(failed);
            const { act, parts } = verdict(attempts, passed.size === PARTS.length);
            const twice = PARTS.filter((part) => failures[part] === 2);
            expect(act === "break", said).toBe(twice.length > 0);
            if (act === "break") expect(parts, said).toEqual(twice);
            expect(act === "pass" || act === "flake", said).toBe(passed.size === PARTS.length);
            if (act === "pass") expect(failures, said).toEqual({});
            if (act === "flake")
              expect(parts.toSorted(), said).toEqual(Object.keys(failures).toSorted());
            // A part that failed once is run again while an attempt is left.
            if (failed.length && !twice.length && attempts.length < 3)
              expect(act, said).toBe("rerun");
            if (act !== "rerun") break;
            expect(failed.length, said).toBeGreaterThan(0);
            expect(attempts.length, said).toBeLessThan(LAST_ATTEMPT);
          }
        }
    expect(cases).toBe(19_683);
  });
});

describe("the parts a failed phone job's log names", () => {
  const job = "Daily · Phone checks / Daily · Phone checks (job 1 of 11: iPhone)";
  const stamp = (lines: string[]) =>
    lines.map((line) => `2026-12-26T01:12:30.7672780Z ${line}`).join("\n");

  // The gate's own last words, thrown by the code that writes them, below the source line Node prints with them.
  it("reads the gate's last words", () => {
    const dir = mkdtempSync(join(tmpdir(), "phone-daily-"));
    const passes: PhoneJob[] = [
      { device: "iphone", part: "talk-drafts", round: 1 },
      { device: "ipad", part: "cards-share", round: 1 },
      { device: "iphone", part: "rest", round: 1 },
    ];
    let words = "";
    try {
      endPhoneGate(
        passes,
        [{ outcome: "failed", ms: 1 }, { outcome: "failed", ms: 1 }, undefined],
        dir,
      );
    } catch (error) {
      words = String(error);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const source =
      '  if (failed.length) throw new Error([`The phone gate failed: ${failed.join(", ")}`,';
    expect(failedPasses(stamp([source, ...words.split("\n")]), job)).toEqual([
      "iphone talk-drafts",
      "ipad cards-share",
    ]);
  });

  // The lines of TestFlight run 51872548133's job 1, cut off before its gate ended.
  it("names what began and never passed when the gate was cut off", () => {
    const log = stamp([
      "iphone weak-link: began on the Mac at 2026-12-26T00:56:15.309Z",
      "iphone rest: began at 2026-12-26T00:57:34.309Z",
      "iphone talk-drafts: began at 2026-12-26T00:58:23.878Z",
      "iphone weak-link: ended with 0 after 9.2 minutes on the Mac",
      "iphone rest: ended with 0 after 14.9 minutes",
    ]);
    expect(failedPasses(log, job)).toEqual(["iphone talk-drafts"]);
  });

  it("names the job when no part began", () => {
    expect(failedPasses("", job)).toEqual(["job 1 of 11: iPhone (its log names no part)"]);
  });
});

describe("phone-daily.yml", () => {
  type Workflow = {
    on: { schedule?: { cron: string; timezone?: string }[] };
    jobs: Record<
      string,
      {
        if?: string;
        uses?: string;
        with?: Record<string, unknown>;
        steps?: { with?: { script?: string } }[];
      }
    >;
  };
  const workflow = loadYamlFile(".github/workflows/phone-daily.yml") as Workflow;

  it("runs once a day in the 3 AM hour, Pacific time, on every part at the ordinary priority", () => {
    expect(workflow.on.schedule).toHaveLength(1);
    expect(workflow.on.schedule![0]!.cron).toMatch(/^\d+ 3 \* \* \*$/);
    expect(workflow.on.schedule![0]!.timezone).toBe("America/Los_Angeles");
    // No device, so phone.yml deals every part; no release, so the ordinary phone queue.
    expect(Object.keys(workflow.jobs.phone!.with!).toSorted()).toEqual([
      "source_commit",
      "trigger",
    ]);
  });

  it("asks for its reading after a failed check, and not after a skipped day", () => {
    const asks = (run: string) =>
      workflowValue(
        workflow.jobs.result!.if!,
        { needs: { choose: { outputs: { run } } } },
        { success: false, failure: true, always: true, cancelled: false },
      );
    expect([asks("true"), asks("false")]).toEqual([true, false]);
  });

  it("is read by no other workflow, so a red run holds no merge or release", () => {
    const readers = readdirSync(join(root, ".github/workflows"))
      .filter((file) => /\.ya?ml$/.test(file) && !file.startsWith("phone-daily"))
      .filter((file) =>
        /phone-daily/.test(readFileSync(join(root, ".github/workflows", file), "utf8")),
      );
    expect(readers).toEqual([]);
  });
});
