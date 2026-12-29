import { expect, it } from "vitest";
import { jobStarts, loadYamlFile } from "./helpers/releaseWorkflows";

// The ask (INF-13091): an Android journeys job that fails in setup ends quickly. In run 49179783676, job 6's second
// attempt failed setting Gradle up after three minutes, then sat in the step that keeps the journeys' reports, with no
// report to keep, until GitHub ended the job 55 minutes after it started.

type Step = {
  id?: string;
  name?: string;
  uses?: string;
  if?: string;
  "continue-on-error"?: boolean;
  "timeout-minutes"?: number;
};
const { steps } = (
  loadYamlFile(".github/workflows/android.yml") as { jobs: { journeys: { steps: Step[] } } }
).jobs.journeys;
const emulator = steps.findIndex(({ id }) => id === "emulator");
const reports = steps.findIndex(({ name }) => name === "Keep the failed journeys' reports");
const linkRecords = steps.findIndex(({ name }) => name === "Keep the adb link records");

/**
 * Whether the step at `keeping` starts in a job whose step at `failing` fails (none for a job that passed), each step's
 * `if:` read as GitHub reads it.
 */
function keeps(failing: number | undefined, keeping = reports): boolean {
  // A rerun of a tier's job that holds the address part, so every setup step starts.
  const classes = "com.getinfinitary.app.journeys.AddressJourney";
  const ran: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
  const contexts = {
    github: { run_attempt: "2" },
    matrix: { device: "tablet", number: 6, classes },
    steps: ran,
  };
  let failed = false;
  for (const [index, step] of steps.entries()) {
    const starts = jobStarts(step.if ?? "success()", contexts, {
      success: !failed,
      failure: failed,
      always: true,
      cancelled: false,
    });
    if (index === keeping) return starts;
    if (index === failing) {
      expect(starts, `${step.name ?? step.uses} starts`).toBe(true);
      failed = true;
    }
    if (step.id)
      ran[step.id] = {
        outcome: index === failing ? "failure" : starts ? "success" : "skipped",
        outputs: starts && index !== failing ? { classes } : {},
      };
  }
  throw new Error(`The journeys job has no step ${keeping}.`);
}

it("starts no reports step in a journeys job that failed in setup", () => {
  const setup = steps.slice(0, emulator);
  expect(setup.some(({ uses }) => uses?.startsWith("gradle/actions/setup-gradle@"))).toBe(true);
  for (const [index, step] of setup.entries())
    if (!step["continue-on-error"])
      expect(keeps(index), `${step.name ?? step.uses} failed`).toBe(false);
});

it("keeps a failed journey's reports, within five minutes", () => {
  expect(keeps(emulator)).toBe(true);
  expect(steps[reports]?.["timeout-minutes"]).toBeLessThanOrEqual(5);
});

// INF-16480's answer: a class runs on through an adb drop, and the drop's record is kept whether the job passed or not.
it("keeps the adb link records of a job that passed or failed, within five minutes, and none after a failed setup", () => {
  expect(linkRecords).toBeGreaterThan(emulator);
  expect(keeps(undefined, linkRecords)).toBe(true);
  expect(keeps(emulator, linkRecords)).toBe(true);
  for (const [index, step] of steps.slice(0, emulator).entries())
    if (!step["continue-on-error"])
      expect(keeps(index, linkRecords), `${step.name} failed`).toBe(false);
  expect(steps[linkRecords]?.["timeout-minutes"]).toBeLessThanOrEqual(5);
});
