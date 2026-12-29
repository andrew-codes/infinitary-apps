import type { Card } from "@shared/cards";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { type StatementRun, watchStatements } from "../../../tests/helpers/statementRuns";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

// INF-17271: once a minute the look for local branches merged by hand worked
// out the delivery of every task with a crewmate's card open, 0.3 percent of
// the time the captain's app stood still, though only a merge card that
// closes its task can lead anywhere. Counts the statements SQLite ran.
it("reads nothing saved for a task whose open card cannot close it, and looks up the branch of one whose card can", async () => {
  const h = setup(fakeCrewmate());
  const landedHead = vi.fn(async (_work: { taskId: string }) => undefined);
  Object.assign(h.workspace, { landedHead });
  const work = (id: string, title: string) =>
    seedTask(h.tasks, {
      id,
      title,
      status: "idle",
      repoDir: "/projects/meter",
      worktreeDir: `/worktrees/${id}`,
      branch: `inf/${id}`,
    });
  const card = (taskId: string, title: string, actions: Card["actions"]) =>
    h.supervisor.cards.put({
      id: `card-${taskId}`,
      author: "crewmate",
      taskId,
      priority: 0,
      title,
      meta: "crewmate",
      body: `<p>${title}.</p>`,
      actions,
      status: "ready",
      createdAt: Date.now(),
    });
  const pass = async () => {
    // A new supervisor resumes kept approvals in a queued microtask, whose reads are not the look's.
    await tick();
    const runs: StatementRun[] = [];
    const restore = watchStatements(h.db.prepare("SELECT 1"), (run) => runs.push(run));
    try {
      await h.supervisor.watch.readLocalLands();
    } finally {
      restore();
    }
    return runs.map((run) => run.source);
  };
  work("units", "Choose the meter's units");
  card("units", "Show liters or gallons first", [{ id: "liters", label: "Liters", default: true }]);
  work("import", "Import old readings in two parts");
  card("import", "Merge the first part of the import", [
    { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "continue" } },
  ]);

  expect(await pass()).toEqual([]);

  work("receipt", "Keep the upload receipt");
  card("receipt", "The upload receipt survives restart", [
    { id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE },
  ]);
  await pass();
  expect(landedHead.mock.calls.map(([asked]) => asked.taskId)).toEqual(["receipt"]);
  await h.supervisor.disposeAll();
});
