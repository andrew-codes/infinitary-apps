import { expect, it } from "vitest";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// INF-16806: a task branch's own Linux check images, about 5 GB for one version's 13, pushed main's Gradle and
// Robolectric entries out of the project's Actions cache, and the next batch's Android build fetched everything from
// Maven Central. Only main's entries serve other refs, so only a run on main keeps an image it filled.

type Step = { id?: string; if?: string; uses?: string; run?: string };

const steps = (
  loadYamlFile(".github/actions/linux-check-image/action.yml") as { runs: { steps: Step[] } }
).runs.steps;
const save = steps.find((step) => step.id === "save");
const prune = steps.find((step) => step.run?.includes("gh cache delete"));

function runs(step: Step | undefined, contexts: Record<string, unknown>): boolean {
  if (step?.if === undefined) throw new Error("the step has no condition");
  return Boolean(workflowValue(step.if, contexts));
}

const filled = (ref: string) => ({ github: { ref }, steps: { fill: { outcome: "success" } } });

it("keeps a filled image only on main", () => {
  expect(runs(save, filled("refs/heads/main"))).toBe(true);
  expect(runs(save, filled("refs/heads/inf/linux-package-dependencies-4f2a"))).toBe(false);
  expect(runs(save, filled("refs/pull/2557/merge"))).toBe(false);
  expect(runs(save, filled("refs/tags/v0.8.21-alpha.247"))).toBe(false);
});

it("deletes main's older images only once the new one is saved", () => {
  const prunes = (outcome: string) =>
    runs(prune, {
      github: { ref: "refs/heads/main" },
      inputs: { prune: "true" },
      steps: { fill: { outcome: "success" }, save: { outcome } },
    });
  expect(prunes("success")).toBe(true);
  expect(prunes("skipped")).toBe(false);
  expect(prunes("failure")).toBe(false);
});
