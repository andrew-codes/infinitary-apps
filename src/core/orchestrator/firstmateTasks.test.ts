/**
 * A task assigned to the first mate (docs/task-graph.md, "A task assigned to
 * the first mate"). The captain's words it follows, on INF-8452's merge card:
 * these tasks are "assigned to first mate", so "starting" one means asking
 * the first mate to work on it, a wait is a link, and the assignment is a
 * primitive of tasks, not only of after-merge steps. Its first use keeps
 * INF-8221's part 1 and the captain's step_reminder answer, "Keep it listed
 * for the first mate, and on Heartbeat's list": each first-mate step of a
 * merged story is one such task, listed until the first mate closes it.
 */

import { registerViewFunctions } from "@core/storage/views";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { setup as crewSetup, fakeCrewmate, tick } from "../../../tests/helpers/crewHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import {
  decodeContext,
  fakeClockEachTest,
  setup as firstmateSetup,
  heldContext,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import {
  DIRECTION_STEP,
  declareFirstmateSteps,
  RULE_STEP,
} from "../../../tests/helpers/firstmateStepStory";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { settleWorld, standingApproval, TASK } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskRecord } from "../storage/taskRecords";
import { liveFirstmateTasks } from "../tasks/firstmateTasks";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";

fakeClockEachTest();

const stepTasksOf = (tasks: TaskService, origin: string) =>
  tasks.list().filter((record) => record.delivery?.firstmateStep?.origin === origin);

const liveStepTasksOf = (tasks: TaskService, origin: string) =>
  liveFirstmateTasks(tasks).filter((row) => row.delivery?.firstmateStep?.origin === origin);

function merging() {
  const world = settleWorld();
  declareFirstmateSteps(world.tasks, TASK, [RULE_STEP, DIRECTION_STEP]);
  return world;
}

/** A crew with one task assigned to the first mate, filed on request the way create_task files it. */
function assigned(
  options: { startPolicy?: "on-request" | "when-ready"; blockedBy?: string[] } = {},
) {
  const crew = crewSetup(fakeCrewmate());
  const row = seedTask(crew.tasks, {
    id: "ruleoff",
    title: "Turn off the nightly batch rule",
    goal: "Automation has no nightly rule that starts a batch repair.",
    shape: { kind: "unclear", doer: "firstmate" },
    startPolicy: options.startPolicy ?? "on-request",
    ...(options.blockedBy ? { blockedBy: options.blockedBy } : {}),
    status: "queued",
  });
  return { ...crew, row };
}

const handedWakes = (ops: string[]) => ops.filter((line) => line.includes("assigned to you"));

describe("a start on a task assigned to the first mate", () => {
  it("hands it over on the first mate's start_now, with no crewmate and no wake", async () => {
    const { supervisor, sessions, tasks, ops, row } = assigned();
    const answer = await supervisor.starts.startQueuedNow(row.key);
    expect(answer).toContain(`${row.key} "${row.title}" is assigned to you, so it is yours now`);
    expect(answer).toContain("infinitary-task-axi settle done, why finished, with evidence");
    await tick();
    expect(tasks.get(row.id)).toMatchObject({
      status: "open",
      startPolicy: "on-request",
      startedAt: null,
      assignee: null,
    });
    expect(tasks.starts.handedToFirstmate(row.id)).toBe(true);
    expect(sessions.open).not.toHaveBeenCalled();
    // The first mate made the start itself, so no wake repeats its own answer.
    expect(handedWakes(ops)).toEqual([]);
  });

  it("refuses a second start once it was handed over", async () => {
    const { supervisor, tasks, row } = assigned();
    await supervisor.starts.startQueuedNow(row.key);
    const again = await supervisor.starts.startQueuedNow(row.key);
    expect(again).toContain("was handed to you already");
    // The record refuses a second hand-off too, for a start already past the refusal.
    expect(tasks.starts.handToFirstmate(row.id, "host")).toBe(false);
    expect(
      tasks.timeline(row.id).filter((event) => event.data?.handedToFirstmate === true),
    ).toHaveLength(1);
  });

  it("hands it over on the captain's Start and wakes the first mate with its key and goal", async () => {
    const { supervisor, sessions, tasks, ops, row } = assigned();
    supervisor.hostOps.runTaskOp(row.id, "start-task");
    await tick();
    expect(tasks.starts.handedToFirstmate(row.id)).toBe(true);
    expect(sessions.open).not.toHaveBeenCalled();
    expect(handedWakes(ops)).toEqual([
      `[fm-op] the captain pressed Start on task ${row.id} ${row.key} "${row.title}", which is assigned to you. It is yours now and no crewmate starts on it. Its goal: Automation has no nightly rule that starts a batch repair. Do it with your own tools, then close it with infinitary-task-axi settle done, why finished, with evidence of what you changed and what shows it, and a closing sentence naming it; drop it with infinitary-task-axi update drop and a reason when other work covers it.`,
    ]);
    // The captain's Start on a task already handed says so, in their words.
    expect(supervisor.hostOps.runTaskOp(row.id, "start-task")).toBe(
      `${row.key} "${row.title}" is with your first mate already: it does the work with its own tools, so no crewmate starts it.`,
    );
  });

  it("waits for its blocked_by task, then the ready sweep hands it over", async () => {
    const crew = crewSetup(fakeCrewmate());
    const blocker = seedTask(crew.tasks, {
      id: "shipq",
      title: "Ship the repairing queue",
      status: "queued",
      startPolicy: "on-request",
    });
    const row = seedTask(crew.tasks, {
      id: "ruleoff",
      title: "Turn off the nightly batch rule",
      goal: "Automation has no nightly rule that starts a batch repair.",
      shape: { kind: "unclear", doer: "firstmate" },
      startPolicy: "when-ready",
      blockedBy: [blocker.id],
      status: "queued",
    });
    expect(crew.supervisor.hostOps.runTaskOp(row.id, "start-task")).toContain(
      `waits on ${blocker.key}`,
    );
    await crew.supervisor.watch.sweepGates(Date.now());
    expect(crew.tasks.starts.handedToFirstmate(row.id)).toBe(false);

    crew.tasks.close(blocker.id, { status: "done", reason: "merged", actor: "host" });
    await crew.supervisor.watch.sweepGates(Date.now());
    expect(crew.tasks.starts.handedToFirstmate(row.id)).toBe(true);
    expect(crew.sessions.open).not.toHaveBeenCalled();
    expect(handedWakes(crew.ops)).toEqual([
      expect.stringContaining(
        `task ${row.id} ${row.key} "${row.title}", assigned to you, is ready: nothing it waits for is still open.`,
      ),
    ]);
    // Handed back on request, so the next sweep hands nothing again.
    await crew.supervisor.watch.sweepGates(Date.now());
    expect(handedWakes(crew.ops)).toHaveLength(1);
  });
});

describe("a handed task set to start on its own again", () => {
  // Review INF-8483 finding R1's drag to Queued: a handed task set when-ready
  // must not stay ready, or every sweep would hand it again for nothing.
  it("goes back on request at the next sweep, with no second hand-off or wake", async () => {
    const { supervisor, tasks, ops, row } = assigned();
    supervisor.hostOps.runTaskOp(row.id, "start-task");
    await tick();
    tasks.updateFields(row.id, { startPolicy: "when-ready" }, "captain");
    await supervisor.watch.sweepGates(Date.now());
    expect(tasks.get(row.id)?.startPolicy).toBe("on-request");
    expect(tasks.graph.listReady().map((ready) => ready.id)).not.toContain(row.id);
    expect(
      tasks.timeline(row.id).filter((event) => event.data?.handedToFirstmate === true),
    ).toHaveLength(1);
    expect(handedWakes(ops)).toHaveLength(1);
  });
});

describe("closing a task assigned to the first mate", () => {
  it("closes with why finished and records what the first mate changed", async () => {
    const world = settleWorld();
    const row = seedTask(world.tasks, {
      id: "ruleoff",
      title: "Turn off the nightly batch rule",
      shape: { kind: "unclear", doer: "firstmate" },
      startPolicy: "on-request",
      status: "queued",
    });
    const answer = await world.done.close(row.id, {
      why: "finished",
      evidence: "Deleted the rule Repair held batches from Automation.",
    });
    expect(answer).toMatchObject({ ok: true });
    expect(answer.text).toContain(`Closed ${row.key} "${row.title}" as finished.`);
    expect(world.tasks.get(row.id)).toMatchObject({ status: "done", closedReason: "finished" });
    expect(world.tasks.timeline(row.id).map((event) => event.text)).toContainEqual(
      "finished: Deleted the rule Repair held batches from Automation.",
    );
  });

  it.each(["carried_on", "merged", "answered", "released"] as const)(
    "refuses why %s and leaves it open",
    async (why) => {
      const world = settleWorld();
      const row = seedTask(world.tasks, {
        id: "ruleoff",
        title: "Turn off the nightly batch rule",
        shape: { kind: "unclear", doer: "firstmate" },
        startPolicy: "on-request",
        status: "queued",
      });
      const answer = await world.done.close(row.id, { why });
      expect(answer.ok).toBe(false);
      expect(answer.text).toContain("it is assigned to you, so it closes as finished");
      expect(world.tasks.get(row.id)?.status).toBe("open");
    },
  );

  it("refuses why finished with no word of what the first mate changed", async () => {
    const world = settleWorld();
    const row = seedTask(world.tasks, {
      id: "ruleoff",
      title: "Turn off the nightly batch rule",
      shape: { kind: "unclear", doer: "firstmate" },
      startPolicy: "on-request",
      status: "queued",
    });
    const answer = await world.done.close(row.id, { why: "finished" });
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("finished needs evidence");
    expect(world.tasks.get(row.id)?.status).toBe("open");
  });

  // Review INF-8483 finding R4: the captain closes it from its record, or in
  // their own words, with no why or evidence asked.
  it.each([
    ["Close as done on its record", { fromRecord: true as const }, "captain"],
    [
      "the captain's own words",
      { captainWords: "The rule is gone, I removed it myself." },
      "firstmate",
    ],
  ] as const)("closes on %s with no evidence asked", async (_how, input, actor) => {
    const world = settleWorld();
    const row = seedTask(world.tasks, {
      id: "ruleoff",
      title: "Turn off the nightly batch rule",
      shape: { kind: "unclear", doer: "firstmate" },
      startPolicy: "on-request",
      status: "queued",
    });
    const answer = await world.done.close(row.id, input);
    expect(answer).toMatchObject({ ok: true });
    expect(world.tasks.get(row.id)).toMatchObject({ status: "done", closedReason: "finished" });
    const closed = world.tasks.timeline(row.id).find((event) => event.data?.firstmateTask === true);
    expect(closed).toMatchObject({ actor });
    expect(closed?.data?.captainWords).toBeTruthy();
    expect(closed?.data?.completionEvidence).toBeUndefined();
  });

  it("drops a handed task through update_task drop with a reason", async () => {
    const { supervisor, tasks, row } = assigned();
    await supervisor.starts.startQueuedNow(row.key);
    supervisor.intake.dropTask(row.key, { reason: "Another task already removed the rule." });
    expect(tasks.get(row.id)?.status).toBe("dropped");
  });
});

describe("a first-mate step of a merged story", () => {
  // Every path the plan's "Done when" names; each files one task per step.
  const paths: [string, (world: ReturnType<typeof merging>) => Promise<unknown>][] = [
    [
      "the captain's click on the merge card, through the kept approval",
      async (world) => {
        seedDelivery(world.tasks, TASK, { mergeAuthorization: standingApproval() });
        await world.settle.reportCardSettle(TASK, "merge-pr");
      },
    ],
    [
      "a batch member's merge, closed by the host",
      (world) =>
        world.closing.closeTask(TASK, {
          status: "done",
          reason: "merged",
          actor: "host",
          delivery: { landedMode: "pr" },
        }),
    ],
    [
      "a land into the default branch",
      (world) =>
        world.closing.closeTask(TASK, {
          status: "done",
          reason: "landed",
          actor: "firstmate",
          delivery: { landedMode: "merge" },
        }),
    ],
    [
      "the first mate's own settle_task merge-pr",
      (world) => {
        world.live.autonomy = true;
        return world.settle.settleTaskDetailed(TASK, "merge-pr");
      },
    ],
    [
      "a merge that leaves its task open",
      async (world) =>
        world.settle.finishContinued(TASK, undefined, {
          ok: true,
          text: "Merged into main.",
          continued: true,
        }),
    ],
  ];

  it.each(paths)(
    "files one task assigned to the first mate per step after %s",
    async (_path, close) => {
      const world = merging();
      await close(world);
      const rows = liveStepTasksOf(world.tasks, TASK);
      expect(rows.map((row) => row.title)).toEqual([RULE_STEP.title, DIRECTION_STEP.title]);
      for (const row of rows) {
        expect(row).toMatchObject({ kind: "work", status: "open", goal: expect.any(String) });
        expect(row.shape?.doer).toBe("firstmate");
        expect(
          world.tasks.graph
            .linksTo(row.id)
            .some((link) => link.type === "related" && link.fromId === TASK),
        ).toBe(true);
      }
    },
  );

  it("files nothing when the change is discarded", async () => {
    const world = merging();
    await world.settle.reportCardSettle(TASK, "discard");
    expect(stepTasksOf(world.tasks, TASK)).toEqual([]);
  });

  it("names each step's task by key in the settled wake", async () => {
    const world = merging();
    seedDelivery(world.tasks, TASK, { mergeAuthorization: standingApproval() });
    await world.settle.reportCardSettle(TASK, "merge-pr");
    const [rule, direction] = liveStepTasksOf(world.tasks, TASK);
    const settled = world.wakes.find(
      (facts): facts is { firstmateSteps: { key?: string; title: string }[] } =>
        typeof facts === "object" && facts !== null && "firstmateSteps" in facts,
    );
    expect(settled?.firstmateSteps.map((step) => [step.key, step.title])).toEqual([
      [rule?.key, RULE_STEP.title],
      [direction?.key, DIRECTION_STEP.title],
    ]);
  });

  // Review INF-8483 finding R3: the settled wake already names each step, so
  // a step with no wait is handed in the merge's own close, with no second
  // wake, and only a step whose wait clears later hears the ready wake.
  it("hands a step with no wait over in the merge's close with no wake, and keeps one that waits until its task closes", async () => {
    const crew = crewSetup(fakeCrewmate());
    const blocker = seedTask(crew.tasks, {
      id: "shipq",
      title: "Ship the repairing queue",
      status: "queued",
      startPolicy: "on-request",
    });
    seedTask(crew.tasks, { id: "origin", title: "Repair batches", status: "idle" });
    declareFirstmateSteps(crew.tasks, "origin", [
      RULE_STEP,
      { ...DIRECTION_STEP, blockedBy: [blocker.key] },
    ]);
    crew.tasks.close("origin", { status: "done", reason: "merged", actor: "host" });
    const [rule, direction] = liveStepTasksOf(crew.tasks, "origin");
    // Handed by the close itself, before any sweep runs.
    expect(crew.tasks.starts.handedToFirstmate(rule?.id ?? "")).toBe(true);
    await crew.supervisor.watch.sweepGates(Date.now());
    expect(crew.tasks.starts.handedToFirstmate(direction?.id ?? "")).toBe(false);
    expect(handedWakes(crew.ops)).toEqual([]);
    expect(crew.tasks.graph.blockers(direction?.id ?? "").map((task) => task.id)).toEqual([
      blocker.id,
    ]);

    crew.tasks.close(blocker.id, { status: "done", reason: "merged", actor: "host" });
    await crew.supervisor.watch.sweepGates(Date.now());
    expect(crew.tasks.starts.handedToFirstmate(direction?.id ?? "")).toBe(true);
    expect(handedWakes(crew.ops)).toEqual([
      expect.stringContaining(
        `task ${direction?.id} ${direction?.key} "${DIRECTION_STEP.title}", assigned to you, is ready`,
      ),
    ]);
    expect(crew.sessions.open).not.toHaveBeenCalled();
  });

  it("keeps the task through a restart, and a second activation files nothing again", () => {
    const db = freshDatabase();
    seedProject(db, { id: "meter", name: "Meter", path: "/not-mounted/meter", key: "MTR" });
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: "origin", title: "Repair batches", repoId: "meter", status: "idle" });
    declareFirstmateSteps(tasks, "origin", [RULE_STEP]);
    tasks.close("origin", { status: "done", reason: "merged", actor: "host" });
    const [filed] = liveStepTasksOf(tasks, "origin");

    const reopened = new Database(db.serialize());
    registerViewFunctions(reopened);
    const restarted = new TaskService({ db: reopened, strict: true });
    restarted.delivery.activateFirstmateSteps("origin");
    expect(liveStepTasksOf(restarted, "origin").map((row) => [row.id, row.key])).toEqual([
      [filed?.id, filed?.key],
    ]);
    expect(restarted.get(filed?.id ?? "")?.shape?.doer).toBe("firstmate");
  });
});

describe("the first mate's context", () => {
  it("lists each live task assigned to it until settle_task done closes it, and keeps them out of the backlog", async () => {
    const h = firstmateSetup({ silent: true });
    try {
      seedTask(h.tasks, { id: "origin", title: "Repair batches", status: "idle" });
      declareFirstmateSteps(h.tasks, "origin", [RULE_STEP]);
      h.tasks.close("origin", { status: "done", reason: "merged", actor: "host" });
      const [row] = liveStepTasksOf(h.tasks, "origin");
      const origin = h.tasks.get("origin") as TaskRecord;
      const first = h.agent.buildContextBlock();
      const listed = decodeContext(first).firstmate_tasks as Record<string, unknown>[];
      expect(listed).toEqual([
        expect.objectContaining({
          task: row?.key,
          title: expect.stringContaining(RULE_STEP.title),
          goal: RULE_STEP.goal,
          why: RULE_STEP.why,
          after_merge_of: origin.key,
          since: new Date(row?.createdAt ?? 0).toISOString(),
          // No wait, so the merge handed it over at once.
          state: "yours now: it was handed to you",
        }),
      ]);
      // It is the only open task, so a backlog that counted it would appear.
      expect(decodeContext(first).backlog).toBeUndefined();

      await h.agent.converse("Carry on.");
      const closed = await toolsOf(h.specs).get("settle_task")?.execute("close-step", {
        task_id: row?.key,
        mode: "done",
        why: "finished",
        evidence: "Deleted the rule Repair held batches from Automation.",
        closing_sentence: "The old batch repair rule is gone from Automation.",
      });
      expect(closed?.content[0]?.text).toContain("as finished");
      const held = heldContext([first, h.agent.buildContextBlock()]);
      expect((held.firstmate_tasks as unknown[] | undefined) ?? []).toEqual([]);
    } finally {
      h.agent.dispose();
      await h.supervisor.disposeAll();
      h.db.close();
    }
  });

  it("files a task assigned to it through create_task doer firstmate", async () => {
    const h = firstmateSetup({ silent: true });
    try {
      await h.agent.converse("Carry on.");
      const created = await toolsOf(h.specs).get("create_task")?.execute("assign", {
        title: "Turn off the nightly batch rule",
        goal: "Automation has no nightly rule that starts a batch repair.",
        doer: "firstmate",
      });
      expect(created?.content[0]?.text).toBeTruthy();
      const [row] = liveFirstmateTasks(h.tasks);
      expect(row).toMatchObject({ title: "Turn off the nightly batch rule", status: "open" });
      expect(row?.shape?.doer).toBe("firstmate");
      // Filed on request, it waits for a start like any task.
      expect(h.tasks.starts.handedToFirstmate(row?.id ?? "")).toBe(false);
      const listed = decodeContext(h.agent.buildContextBlock()).firstmate_tasks as Record<
        string,
        unknown
      >[];
      expect(listed.map((entry) => entry.task)).toEqual([row?.key]);
    } finally {
      h.agent.dispose();
      await h.supervisor.disposeAll();
      h.db.close();
    }
  });
});

describe("a task the first mate files to start at once", () => {
  // Review INF-8483 finding R3: the first mate filed it with nothing in its
  // way, so it is its own at once and the ready sweep sends no wake that
  // would repeat the filing's answer.
  it("is handed over by the filing itself, and the answer says so", async () => {
    const h = firstmateSetup({ silent: true });
    try {
      await h.agent.converse("Carry on.");
      const created = await toolsOf(h.specs).get("create_task")?.execute("assign-now", {
        title: "Turn off the nightly batch rule",
        goal: "Automation has no nightly rule that starts a batch repair.",
        doer: "firstmate",
        start_policy: "when-ready",
        blocked_by: [],
      });
      expect(created?.content[0]?.text).toContain(
        "is handed to the first mate, since nothing it waits for is open.",
      );
      const [row] = liveFirstmateTasks(h.tasks);
      const handed = h.tasks
        .timeline(row?.id ?? "")
        .filter((event) => event.data?.handedToFirstmate === true);
      // The filing's hand-off is the first mate's own; the sweep's would be the host's.
      expect(handed.map((event) => event.actor)).toEqual(["firstmate"]);
      await h.supervisor.watch.sweepGates(Date.now());
      expect(
        h.tasks.timeline(row?.id ?? "").filter((event) => event.data?.handedToFirstmate === true),
      ).toHaveLength(1);
    } finally {
      h.agent.dispose();
      await h.supervisor.disposeAll();
      h.db.close();
    }
  });
});

describe("the rule, across close paths, restarts and the first mate's closes", () => {
  // A seeded loop over the shapes the record takes: a few merged changes with
  // one or two first-mate steps each, closed by any merge path in any order,
  // with activations again, restarts and the first mate's closes and drops
  // between them. Seed fixed so a failure replays.
  const SEED = 8221;
  const RUNS = 200;
  const STEPS = [RULE_STEP, DIRECTION_STEP];

  it("keeps exactly one live task per first-mate step of a merged story until the first mate closes it", () => {
    const next = seededRandom(SEED);
    for (let run = 0; run < RUNS; run += 1) {
      let db = freshDatabase();
      seedProject(db, { id: "meter", name: "Meter", path: "/not-mounted/meter", key: "MTR" });
      let tasks = new TaskService({ db, strict: true });
      const origins = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, index) => {
        const id = `origin${index}`;
        seedTask(tasks, { id, title: `Change ${index}`, repoId: "meter", status: "idle" });
        const steps = STEPS.slice(0, 1 + Math.floor(next() * STEPS.length));
        declareFirstmateSteps(tasks, id, steps);
        return { id, steps: steps.length, merged: false };
      });
      /** Steps the first mate closed or dropped, by origin and place. */
      const closedByFirstmate = new Set<string>();
      const trace: string[] = [];
      for (let move = 0; move < 12; move += 1) {
        const origin = pickFrom(next, origins);
        const action = pickFrom(next, [
          "merge",
          "land",
          "continue",
          "activate",
          "restart",
          "hand",
          "finish",
          "drop",
        ] as const);
        trace.push(`${action}:${origin.id}`);
        const open = TaskService.isClosed(tasks.get(origin.id) as TaskRecord) === false;
        if (action === "merge" && open) {
          tasks.close(origin.id, { status: "done", reason: "merged", actor: "host" });
          origin.merged = true;
        } else if (action === "land" && open) {
          tasks.close(origin.id, { status: "done", reason: "landed", actor: "firstmate" });
          origin.merged = true;
        } else if (action === "continue" && open) {
          // What finishContinued writes for a merge that leaves its task open.
          tasks.delivery.recordChangeEvidence(origin.id, { landedMode: "pr" });
          tasks.delivery.activateFirstmateSteps(origin.id);
          origin.merged = true;
        } else if (action === "activate" && origin.merged) {
          tasks.delivery.activateFirstmateSteps(origin.id);
        } else if (action === "restart") {
          db = new Database(db.serialize());
          registerViewFunctions(db);
          tasks = new TaskService({ db, strict: true });
        } else if (action === "hand") {
          const row = pickFrom(next, liveStepTasksOf(tasks, origin.id));
          if (row) tasks.starts.handToFirstmate(row.id, "host");
        } else if (action === "finish" || action === "drop") {
          const row = pickFrom(next, liveStepTasksOf(tasks, origin.id));
          if (row?.delivery?.firstmateStep) {
            tasks.close(
              row.id,
              action === "finish"
                ? { status: "done", reason: "finished", actor: "firstmate" }
                : { status: "dropped", reason: "cancelled", actor: "firstmate" },
            );
            closedByFirstmate.add(`${origin.id}:${row.delivery.firstmateStep.index}`);
          }
        }
        for (const each of origins) {
          for (let index = 0; index < each.steps; index += 1) {
            const rows = stepTasksOf(tasks, each.id).filter(
              (row) => row.delivery?.firstmateStep?.index === index,
            );
            const live = rows.filter((row) => row.status === "open");
            const expected = each.merged && !closedByFirstmate.has(`${each.id}:${index}`) ? 1 : 0;
            const at = `seed ${SEED} run ${run} after ${trace.join(" ")}: ${each.id} step ${index}`;
            expect(live.length, at).toBe(expected);
            for (const row of live) expect(row.shape?.doer, at).toBe("firstmate");
            // Never filed twice, so a closed step is never filed again.
            expect(rows.length, at).toBe(each.merged ? 1 : 0);
          }
        }
      }
      db.close();
    }
  });
});
