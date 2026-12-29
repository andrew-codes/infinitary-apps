/**
 * INF-15301's approved plan, part start-merge-setting: while the merge
 * decision use is on, the first mate may set a task to merge by itself as it
 * starts when it cites a standing direction heard from the captain, with the
 * item naming the task's kind. update_task and spawn_crewmate keep the
 * direction and item on the task's policy; a started task, or a direction the
 * captain was not heard for, is refused and nothing changes. Drives the first
 * mate's own tools over the real knowledge collection and task record.
 */
import { expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import type { KnowledgeService } from "../knowledge/knowledgeService";
import { DecisionStore } from "../storage/decisionStore";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

const FIXES =
  "In harbor, a pull request that is only one of these merges on its own once all its checks pass: 1. A fix for a broken main or a held batch. 2. Tests added or repaired, never weakened. Everything else asks first.";

async function harbor() {
  const db = (await import("../../../tests/helpers/database")).freshDatabase();
  const h = setup({
    db,
    silent: true,
    crewKnowledge: true,
    mergeDecision: {
      models: { allowsUse: () => true, switchMark: () => 0, decide: vi.fn(async () => ({})) },
      ledger: new DecisionStore(db),
      words: () => "",
      directions: () => [],
    },
  });
  const { repo } = await h.repos.setup({ kind: "init", name: "harbor" });
  const knowledge = h.knowledge as KnowledgeService;
  const add = (id: string, text: string, heard: boolean) =>
    knowledge.directions.change({
      op: "add",
      id,
      scope: repo.id,
      text,
      reason: "The captain said so.",
      ...(heard ? { heard: { from: "turn" as const } } : {}),
    });
  add("d-harbor-fixes", FIXES, true);
  add("d-harbor-guess", "In harbor, docs fixes merge on their own.", false);
  await h.agent.converse("Start the harbor fixes.");
  const tools = toolsOf(h.specs);
  const run = async (name: string, params: Record<string, unknown>) => {
    const tool = tools.get(name);
    if (!tool) throw Error(`Missing tool ${name}`);
    try {
      return (await tool.execute(name, params)).content[0]?.text ?? "";
    } catch (e) {
      return String(e);
    }
  };
  return { h, repo: repo.id, run };
}

it("sets merging by itself on an unstarted task from a heard direction's item, and keeps both on its policy", async () => {
  const { h, repo, run } = await harbor();
  seedTask(h.tasks, {
    id: "main-fix",
    title: "Fix the broken main",
    status: "queued",
    repoId: repo,
  });
  const answer = await run("update_task", {
    task: "main-fix",
    autonomy: "on",
    direction: "d:d-harbor-fixes",
    direction_item: "1",
  });
  expect(answer).toContain("Merging: Merges on its own (This task), from d:d-harbor-fixes item 1");
  expect(h.tasks.policiesOf(h.tasks.get("main-fix"))?.autonomy).toEqual({
    value: true,
    source: "task",
    direction: { id: "d-harbor-fixes", revision: 1, item: "1" },
  });
});

it("refuses a started task and a direction the captain was not heard for, changing nothing", async () => {
  const { h, repo, run } = await harbor();
  seedTask(h.tasks, { id: "split", title: "Split the harbor log", status: "idle", repoId: repo });
  seedTask(h.tasks, { id: "docs", title: "Fix the docs", status: "queued", repoId: repo });
  const before = (id: string) => h.tasks.policiesOf(h.tasks.get(id))?.autonomy;
  const started = before("split");
  expect(
    await run("update_task", { task: "split", autonomy: "on", direction: "d:d-harbor-fixes" }),
  ).toContain("only before the task starts");
  expect(before("split")).toEqual(started);
  const docs = before("docs");
  expect(
    await run("update_task", { task: "docs", autonomy: "on", direction: "d:d-harbor-guess" }),
  ).toContain("was not heard from the captain");
  expect(before("docs")).toEqual(docs);
  const spawn = {
    title: "Fix the docs links",
    goal: "Fix the broken links in the docs.",
    repo_id: repo,
    shape: { autonomy_ask: true },
    direction: "d:d-harbor-guess",
  };
  expect(await run("spawn_crewmate", spawn)).toContain("was not heard from the captain");
  expect(h.tasks.list().map((t) => t.title)).not.toContain(spawn.title);
});

it("starts a crewmate merging by itself under the cited item, and tells it to ask first for that direction's exception", async () => {
  const { h, repo, run } = await harbor();
  await run("spawn_crewmate", {
    title: "Repair the held batch",
    goal: "Fix the failing check that holds the batch.",
    repo_id: repo,
    shape: { autonomy_ask: true },
    direction: "d:d-harbor-fixes",
    direction_item: "1",
  });
  await tick();
  const task = h.tasks.list().find((t) => t.title === "Repair the held batch");
  expect(h.tasks.policiesOf(task)?.autonomy).toEqual({
    value: true,
    source: "task",
    direction: { id: "d-harbor-fixes", revision: 1, item: "1" },
  });
  await vi.waitFor(() =>
    expect(h.crewSessions[0]?.prompts[0]?.text).toContain(
      "Your task merges by itself under the captain's standing direction d:d-harbor-fixes item 1, set as it started. When your finished change falls under an exception that direction names, or outside what it covers, such as a weakened test or a change in behavior, declare asks_first on the merge effect citing it.",
    ),
  );
});

// INF-16583's finding: a held batch's repair the first mate spawned with no
// merging of its own started at once, so d:d-9yi5fx item 1 could no longer
// set it and the repair asked before merging. The captain chose that the
// spawn carry every citation itself, "so that we can save a wake and a turn".
it("refuses a change spawned with its merging unset in a project that asks first while a heard direction is served, and starts the same call citing the direction for merging and care with no wake", async () => {
  const { h, repo, run } = await harbor();
  // The project the held batch's repair ran in asks before merging.
  h.repos.configure(repo, { autonomy: false });
  const spawn = {
    title: "Repair the held batch",
    goal: "Fix the failing check that holds the batch.",
    repo_id: repo,
  };
  expect(await run("spawn_crewmate", spawn)).toContain(
    "Send the same call again with autonomy_ask true, direction and direction_item when one of them lets this work's kind merge on its own, or with leave_merging_to_project true when none does.",
  );
  expect(h.tasks.list().map((t) => t.title)).not.toContain(spawn.title);

  expect(
    await run("spawn_crewmate", {
      ...spawn,
      shape: { autonomy_ask: true, rigor_ask: "reviewed" },
      direction: "d:d-harbor-fixes",
      direction_item: "1",
    }),
  ).toContain("it is starting now");
  const task = h.tasks.list().find((t) => t.title === spawn.title);
  if (!task) throw new Error("The spawn filed no task");
  expect(h.tasks.policiesOf(task)?.autonomy).toEqual({
    value: true,
    source: "task",
    direction: { id: "d-harbor-fixes", revision: 1, item: "1" },
  });
  expect(h.tasks.policiesOf(task)?.rigor).toMatchObject({ value: "reviewed", source: "task" });
  await vi.waitFor(() =>
    expect(h.crewSessions[0]?.prompts[0]?.text).toContain(
      "Your task merges by itself under the captain's standing direction d:d-harbor-fixes item 1, set as it started.",
    ),
  );
  const wakes = new InboxStore(h.db)
    .allFor(FIRSTMATE_RECIPIENT)
    .filter((row) => row.ref === task.id)
    .map((row) => (row.facts as { kind?: string } | undefined)?.kind);
  expect(wakes).not.toContain("ready-start");
});
