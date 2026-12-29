import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedProject } from "../workspace/seedProject";

// INF-18976's goal: "Every crew command enters the container", "No command inside waits in the
// line of heavy runs", and "A missing runtime refuses the start, says what passes and never falls
// back to a working copy" - as the first mate's own computer starts a task.

fakeCrewTimersEachTest();

const ENTER = "/app/environments/enter/task";

async function started(runsIn: "docker" | null, state: "ready" | "missing" = "ready") {
  const crewmate = fakeCrewmate();
  const opened: { cwd: string; runtime: string }[] = [];
  const h = setup(crewmate, {
    taskCommands: {
      grant: () => ({ env: {}, path: ["/app/axi-bin"] }),
      grantAppTools: () => ({ env: {}, path: ["/app/axi-bin"] }),
    },
    load: { available: () => true, forTask: () => ({}) as never },
    environments: {
      fact: async (runtime) => ({ runtime, state }),
      open: async ({ cwd, runtime }) => {
        opened.push({ cwd, runtime });
        return { runtime, enter: ENTER, size: { cpus: 2, memoryMiB: 4096 } };
      },
    },
  });
  seedProject(h.db, {
    id: "tides",
    name: "Tides",
    path: scratchDir("contained-start-"),
    delivery: "local-only",
  });
  h.repos.configure("tides", { runsIn });
  const { taskId, started: start } = await h.supervisor.intake.commission({
    title: "Chart the tides",
    intent: intentOf("chart the tides"),
    repoId: "tides",
  });
  await start?.catch(() => undefined);
  return { h, opened, crewmate, spec: h.sessionSpecs.at(-1), task: () => h.tasks.get(taskId) };
}

it("opens a session whose shell enters its task's container, with no word of the heavy-run line", async () => {
  const contained = await started("docker");
  await vi.waitFor(() => expect(contained.crewmate.promptCalls).toHaveLength(1));
  expect(contained.opened).toEqual([{ cwd: contained.task()?.worktreeDir, runtime: "docker" }]);
  expect(contained.spec?.shell?.enter).toBe(ENTER);
  expect(contained.spec?.instructions.base).not.toContain("infinitary-load-axi run");

  const plain = await started(null);
  await vi.waitFor(() => expect(plain.crewmate.promptCalls).toHaveLength(1));
  expect(plain.opened).toEqual([]);
  expect(plain.spec?.shell?.enter).toBeUndefined();
  expect(plain.spec?.instructions.base).toContain("infinitary-load-axi run");
});

it("opens no session and makes no copy where the runtime is missing", async () => {
  const { h, opened, spec } = await started("docker", "missing");
  expect(spec).toBeUndefined();
  expect(opened).toEqual([]);
  expect(h.workspace.createTaskWorktree).not.toHaveBeenCalled();
});
