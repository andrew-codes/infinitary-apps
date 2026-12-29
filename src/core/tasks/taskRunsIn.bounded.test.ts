/**
 * The approved plan of INF-18770: a project's Runs in decides each task as it
 * starts, and a started task stays where it is. A bounded check: every order
 * of up to six choices, starts and returned starts, on the real records.
 */
import type { RunsIn } from "@shared/runsIn";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

const STEPS = ["choose docker", "choose a working copy", "start", "return"] as const;
type Step = (typeof STEPS)[number];
const LONGEST = 6;

function* orders(length: number): Generator<Step[]> {
  if (length === 0) yield [];
  else for (const before of orders(length - 1)) for (const step of STEPS) yield [...before, step];
}

const project = {
  delivery: "local-only" as const,
  kind: "project" as const,
  runsIn: null as RunsIn,
};

function service() {
  return new TaskService({
    db: freshDatabase(),
    strict: true,
    repos: { get: (id) => (id === "website" ? project : undefined) },
  });
}

describe("where a started task runs its commands", () => {
  it("is what its project said as it started, in every order of choices, starts and returns", () => {
    const tasks = service();
    let tried = 0;
    for (const order of orders(LONGEST)) {
      const id = `t${tried++}`;
      project.runsIn = null;
      seedTask(tasks, { id, title: id, status: "queued", repoId: "website" });
      let started: { runsIn: RunsIn } | undefined;
      for (const step of order) {
        if (step === "choose docker") project.runsIn = "docker";
        else if (step === "choose a working copy") project.runsIn = null;
        else if (step === "start") {
          if (tasks.starts.claimForDispatch(id)) started = { runsIn: project.runsIn };
        } else if (started) {
          tasks.starts.returnStart(id, { kind: "retry", text: "not confirmed" });
          started = undefined;
        }
        if (started)
          expect(tasks.placement.settleRunsIn(id, project), order.join(", ")).toBe(started.runsIn);
      }
    }
    expect(tried).toBe(STEPS.length ** LONGEST);
  });
});
