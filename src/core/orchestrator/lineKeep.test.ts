/**
 * INF-12506 finding 3, which the captain chose to build: on Dec 12 the
 * captain kept every task on seven move cards for the Mac mini's heavy-run
 * line, and two tasks came back on the next card after a keep. A keep is
 * now recorded on the task (move_task's stay_from), and later waits on that
 * computer leave the kept task off the card.
 */
import { join } from "node:path";
import type { ComputerResourcesView } from "@shared/resources";
import { expect, it, vi } from "vitest";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { EVERYWHERE_SCOPE, PRIVATE_SCOPE } from "../knowledge/access";
import type { LineWaitFacts } from "../placed/lineWait";
import { LineWait } from "../placed/lineWait";
import { LoadLine } from "../placed/loadLine";
import { processesFromPs } from "../placed/processResources";
import type { BoundTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import { keptOn } from "./lineKeep";

const GIB = 1024 ** 3;
const WAIT = 30 * 60_000;
const MINI = "mac-mini";
const reading = {
  status: "fresh",
  ageMs: 0,
  memoryUsedBytes: 8 * GIB,
  observation: {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence: 1,
    status: "sampled",
    sampleMs: 2000,
    cpu: { logicalCpus: 14, idleFraction: 0.8 },
    memory: {
      totalBytes: 24 * GIB,
      freeBytes: 16 * GIB,
      availableBytes: 16 * GIB,
      memoryPressure: "normal",
    },
  },
} as const;
const CARD = {
  id: "line-move-mac-mini",
  title: "Move waiting work off the Mac mini",
  body: "<p>INF-11061 and INF-12185 have waited 30 minutes in the Mac mini's heavy-run line.</p>",
  actions: [
    { id: "move", label: "Move them to this computer" },
    { id: "keep", label: "Keep both", default: true },
  ],
};

async function seat() {
  const found = await firstmateSeat();
  const run = async (name: string, params: Record<string, unknown>) => {
    const tool = found.tools.find((each: BoundTool) => each.name === name);
    if (!tool) throw new Error(`the first mate has no ${name}`);
    return (await tool.run(params)).text;
  };
  for (const [id, title] of [
    ["0b11061a", "Split the board's sort into its own file"],
    ["0b12185a", "Run the desktop checks for the meter"],
    ["0b12178a", "Repair the held batch's journey"],
  ] as const)
    seedTask(found.tasks, { id, title, status: "running", deviceId: MINI });
  return { ...found, run, key: (id: string) => found.tasks.get(id)?.key ?? id };
}

it("leaves a task the captain kept on the line's card off the next card for that line", async () => {
  const { tasks, run, key } = await seat();
  await run("emit_card", CARD);

  const kept = await run("move_task", { task_id: "0b11061a", stay_from: "line-move-mac-mini" });

  expect(kept).toContain(`Kept ${key("0b11061a")} where it waits`);
  expect(tasks.get("0b11061a")?.shape?.line_kept).toMatchObject({
    on: MINI,
    from: "card-fm-line-move-mac-mini",
  });
  expect(tasks.timeline("0b11061a").at(-1)).toMatchObject({
    actor: "firstmate",
    feed: true,
    text: "Stays in the heavy-run line here: you kept it, so moving it is not offered again",
  });

  // The real line, with three runs of these tasks waiting past the bound on the Mac mini.
  const dir = scratchDir("line-keep-");
  let now = Date.parse("2026-12-12T21:32:00Z");
  const rows =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
  120 1 120 0:01.12 6110 Tue Oct 27 11:03:40 2026
  121 1 121 0:01.09 6020 Tue Oct 27 11:03:41 2026
  122 1 122 0:01.02 6010 Tue Oct 27 11:03:42 2026`) ?? [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => now,
    wallClock: () => now,
    processes: async () => rows,
    groupExists: () => true,
  });
  const notify = vi.fn();
  try {
    await line.forTask("c0ffee01").claim({ pid: 118, demand: { cpu: 4, memoryBytes: 8 * GIB } });
    line.observe(reading.observation, rows, now);
    const big = { cpu: 8, memoryBytes: 8 * GIB };
    await line.forTask("0b11061a").claim({ pid: 119, demand: big });
    await line.forTask("0b12185a").claim({ pid: 120, demand: big });
    await line.forTask("0b12178a").claim({ pid: 121, demand: big });
    const view = (): ComputerResourcesView => ({
      computers: [
        {
          computerId: MINI,
          label: "Mac mini",
          reading,
          load: { status: "fresh", runs: line.snapshot().runs },
        },
        { computerId: null, label: "This computer", reading, load: { status: "fresh", runs: [] } },
      ],
    });
    const watch = new LineWait({
      task: (id) => ({ key: key(id), taskState: "open" }),
      takesWork: () => true,
      // The run holding the line belongs to work no other computer can take.
      moveDestinations: async (task, computers) => (task === "c0ffee01" ? [] : computers),
      kept: keptOn(tasks),
      snapshot: view,
      notify,
      heard: () => [],
      now: () => now,
    });
    now += WAIT;
    watch.observe(view());
    // INF-16813 part quiet-line-wakes: three long waits in one line make one wake, which
    // names only what can move; the kept task stays out of it.
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const [offer] = notify.mock.calls.map(([wake]) => wake.facts as LineWaitFacts);
    expect(offer?.movable?.map((each) => each.key)).toEqual([key("0b12185a"), key("0b12178a")]);
    expect(offer).not.toHaveProperty("kept");

    // The captain then keeps the other two, as on Dec 12 at 6:21 PM: a later wait shows no card.
    await run("move_task", { task_id: "0b12185a", stay_from: "line-move-mac-mini" });
    await run("move_task", { task_id: "0b12178a", stay_from: "line-move-mac-mini" });
    await line.forTask("0b12185a").claim({ pid: 122, demand: big });
    now += WAIT;
    watch.observe(view());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(line.snapshot().runs.filter(({ taskId }) => taskId === "0b12185a")).toMatchObject([
      { state: "waiting" },
      { state: "waiting" },
    ]);
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    line.dispose();
  }
});

it("holds a keep only on the computer it was made on", async () => {
  const { tasks, run } = await seat();
  await run("emit_card", CARD);
  await run("move_task", { task_id: "0b11061a", stay_from: "line-move-mac-mini" });

  const kept = keptOn(tasks);

  expect(kept("0b11061a", MINI)).toBe(true);
  expect(kept("0b11061a", null)).toBe(false);
  expect(kept("0b12185a", MINI)).toBe(false);
});

it("keeps a task by a standing direction that says where such work runs, quoting it in the feed", async () => {
  const { tasks, run, knowledge, key } = await seat();
  knowledge.directions.change({
    op: "add",
    id: "code-on-mini",
    scope: EVERYWHERE_SCOPE,
    text: "Every crewmate that ships code runs on the Mac mini, never on the MacBook, even when the Mac mini is busy.",
    reason: "The captain said so.",
    heard: { from: "turn" },
  });

  const kept = await run("move_task", { task_id: "0b12185a", stay_from: "d:code-on-mini" });

  expect(kept).toContain(`Kept ${key("0b12185a")} where it waits, from d:code-on-mini.`);
  expect(tasks.get("0b12185a")?.shape?.line_kept).toMatchObject({
    on: MINI,
    from: "d:code-on-mini",
  });
  expect(tasks.timeline("0b12185a").at(-1)).toMatchObject({
    feed: true,
    text: "Stays in the heavy-run line here, as your direction says: Every crewmate that ships code runs on the Mac mini, never on the MacBook, even when the Mac mini is busy.",
  });
});

it("keeps a task by a First mate only direction without quoting its words where the crew reads", async () => {
  // The Dec 12 direction behind finding 3 is First mate only: docs/knowledge.md
  // gives that scope to how the first mate runs the work, routing included.
  const { tasks, run, knowledge, key } = await seat();
  knowledge.directions.change({
    op: "add",
    id: "d-uidqyu",
    scope: PRIVATE_SCOPE,
    text: "Every crewmate that ships code runs on the Mac mini, never on the MacBook, even when the Mac mini is busy.",
    reason: "The captain said so.",
    heard: { from: "turn" },
  });

  const kept = await run("move_task", { task_id: "0b12185a", stay_from: "d:d-uidqyu" });

  expect(kept).toContain(`Kept ${key("0b12185a")} where it waits, from d:d-uidqyu.`);
  expect(tasks.get("0b12185a")?.shape?.line_kept).toMatchObject({ on: MINI, from: "d:d-uidqyu" });
  expect(tasks.timeline("0b12185a").at(-1)).toMatchObject({
    feed: true,
    text: "Stays in the heavy-run line here: you kept it, so moving it is not offered again",
  });
});

it("records no keep from a card or direction that does not exist, or beside a move", async () => {
  const { tasks, run } = await seat();
  await run("emit_card", CARD);

  expect(await run("move_task", { task_id: "0b11061a", stay_from: "line-move-studio" })).toBe(
    "Not kept: there is no card line-move-studio.",
  );
  expect(await run("move_task", { task_id: "0b11061a", stay_from: "d:code-on-mini" })).toBe(
    "Not kept: No direction d:code-on-mini exists. Read your standing directions for its whole d: id, or a start of it of 8 characters or more, and change that one; never add it again.",
  );
  expect(
    await run("move_task", {
      task_id: "0b11061a",
      computer: "this-mac",
      stay_from: "line-move-mac-mini",
    }),
  ).toBe("Pass stay_from alone, without computer or cancel.");
  expect(tasks.get("0b11061a")?.shape?.line_kept).toBeUndefined();
});

// INF-16603's plan, part 3, lets the app move waiting work by itself "unless
// you named or kept its computer", and a crewmate says in a report when its
// next steps need the computer it is on, "so the first mate keeps the task
// there" (INF-14952): that keep has no card or direction to name.
it("keeps a task whose crewmate reported that its next steps need its computer, and none without a report", async () => {
  const { tasks, run, key } = await seat();
  expect(await run("move_task", { task_id: "0b12185a", stay_from: "report" })).toBe(
    `Not kept: ${key("0b12185a")} has no report.`,
  );
  tasks.turns.recordReport("0b12185a", {
    text: "The next checks drive the simulator only this Mac has.",
  });

  expect(await run("move_task", { task_id: "0b12185a", stay_from: "report" })).toContain(
    `Kept ${key("0b12185a")} where it waits, from report:`,
  );

  expect(keptOn(tasks)("0b12185a", MINI)).toBe(true);
  expect(tasks.timeline("0b12185a").at(-1)).toMatchObject({
    feed: true,
    text: "Stays in the heavy-run line here: its next steps need the computer it runs on",
  });
});
