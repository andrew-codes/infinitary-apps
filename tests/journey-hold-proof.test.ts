import { describe, expect, it } from "vitest";
import { loadYamlFile, type WorkflowStep as Step, workflowValue } from "./helpers/releaseWorkflows";

type Job = { if?: string; needs?: string[]; steps?: Step[] };

describe("the journey hold after a proof (ci.yml, journeys.yml)", () => {
  // INF-20199's review, the captain's pick to skip the hold once the journeys
  // passed, keeping INF-10364's red status whenever the proof is missing.
  it("skips the hold only when the same run's journeys call posted the proof", async () => {
    const ci = loadYamlFile(".github/workflows/ci.yml") as { jobs: Record<string, Job> };
    const call = loadYamlFile(".github/workflows/journeys.yml") as {
      on: { workflow_call: { outputs: Record<string, { value: string }> } };
      jobs: Record<string, Job & { outputs?: Record<string, string> }>;
    };
    const mark = call.jobs["mark-the-change-proved"];
    const step = mark?.steps?.[0];
    /** What the call hands ci.yml after the real mark script ran, or after its job skipped. */
    const provedAfter = async (post: "posts" | "refused" | "skipped") => {
      const outputs: Record<string, string> = {};
      if (post !== "skipped") {
        const script = new Function(
          "github",
          "context",
          "core",
          "process",
          `return (async () => {${step?.with?.script}})()`,
        );
        const createCommitStatus = async () => {
          if (post === "refused") throw new Error("Resource not accessible by integration");
        };
        await script(
          { rest: { repos: { createCommitStatus } } },
          { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, sha: "6073f48", runId: 1 },
          { setOutput: (name: string, value: string) => (outputs[name] = value) },
          { env: { JOURNEYS: "3" } },
        ).catch(() => undefined);
      }
      const posted = workflowValue(mark?.outputs?.posted ?? "", {
        steps: { [step?.id ?? ""]: { outputs } },
      });
      return workflowValue(call.on.workflow_call.outputs.proved?.value ?? "", {
        jobs: { "mark-the-change-proved": { outputs: { posted } } },
      });
    };
    const hold = ci.jobs["hold-for-journeys"];
    const needs = hold?.needs ?? [];
    for (const post of ["posts", "refused", "skipped"] as const) {
      const proved = await provedAfter(post);
      for (const listed of ["", "3"])
        for (const job of needs)
          for (const result of ["success", "skipped", "failure", "cancelled"]) {
            const ran = workflowValue(
              hold?.if ?? "",
              {
                needs: Object.fromEntries(
                  needs.map((id) => [
                    id,
                    {
                      result: id === job ? result : "success",
                      outputs:
                        id === "journeys-list"
                          ? { journeys: listed }
                          : id === "journeys"
                            ? { proved }
                            : {},
                    },
                  ]),
                ),
              },
              { success: false, failure: false, always: true, cancelled: false },
            );
            const due =
              listed === "3" && post !== "posts" && result !== "failure" && result !== "cancelled";
            expect(ran, `${post}, ${listed || "none"} listed, ${job} ${result}`).toBe(due);
          }
    }
  });
});
