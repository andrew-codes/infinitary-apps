import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { git } from "../workspace/git";
import { seedProject } from "../workspace/seedProject";
import { makeTaskClone } from "../workspace/taskClone";
import { keptRefFor } from "../workspace/workspaceService";

// docs/worker-environments.md, "In the app": a contained task's clone holds only copies, so the
// saved work its brief names is put there for the crewmate to read.
it("puts the saved work a contained task's brief names in the task's own clone", async () => {
  const { dir } = gitRepo("tides");
  const crewmate = fakeCrewmate();
  const { db, repos, supervisor, tasks, workspace } = setup(crewmate, {
    environments: {
      fact: async (runtime) => ({ runtime, state: "ready" }),
      open: async ({ runtime }) => ({
        runtime,
        enter: "/app/environments/enter/task",
        size: { cpus: 2, memoryMiB: 4096 },
      }),
    },
  });
  seedProject(db, { id: "tides", name: "Tides", path: dir, delivery: "local-only" });
  repos.configure("tides", { runsIn: "docker" });

  const saved = { ref: keptRefFor("gauge"), sha: await git(dir, ["rev-parse", "HEAD"]) };
  await git(dir, ["update-ref", saved.ref, saved.sha]);
  seedTask(tasks, { id: "gauge", title: "Read the gauge", status: "idle", repoId: "tides" });
  tasks.note("gauge", "working copy removed - work saved first", {
    news: false,
    data: { saved },
  });
  tasks.close("gauge", { status: "done", reason: "landed", actor: "host" });
  vi.mocked(workspace.createTaskWorktree).mockImplementation(async (taskId: string) => {
    const cwd = join(scratchDir("contained-clone-"), taskId);
    const branch = `inf/${taskId}`;
    await git(dir, ["branch", branch]);
    await makeTaskClone({ cwd, taskId, repoDir: dir, branch });
    return { taskId, cwd, branch, repoDir: dir };
  });

  const { taskId } = await supervisor.intake.commission({
    title: "Chart the tides",
    intent: intentOf("chart the tides"),
    repoId: "tides",
    shape: { basis: "gauge" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  expect(crewmate.promptCalls[0]).toContain(saved.ref);
  expect(await git(tasks.get(taskId)?.worktreeDir ?? "", ["rev-parse", saved.ref])).toBe(saved.sha);
});
