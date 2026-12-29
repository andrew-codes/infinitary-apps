/**
 * Every outside action that waits on work says when it can happen (INF-14081's approved plan,
 * part step-moment; the captain: "why is this special? every step has a way to say when it should
 * start, right?" and "we can't hard code anything here"; docs/task-graph.md, "A side-effect task",
 * and docs/required-actions.md, "A step's moment"). A reply on an outside item, a side-effect
 * task, and a step for the captain take the same three answers: the merge, a tag holding the
 * merged work, or an outside event such as a deploy run. Leaving all three out no longer files it
 * at the merge.
 */

import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it, vi } from "vitest";
import {
  completionBody,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  METER_RISK,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { git, shop } from "../../../tests/helpers/tagShop";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { createTaskTools } from "../pi/taskTools";
import { piToolsOf } from "../pi/toolSpec";
import type { CrewMachines } from "../placed/crewMachines";
import { bindTool } from "../session/tools";
import { InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { seedTask } from "../tasks/seedTask";
import type { CrewmateSpec } from "./crewSession";
import { type FirstmateTaskToolsHost, firstmateTaskTools } from "./firstmateTaskTools";
import { momentsUnsaid } from "./momentsUnsaid";
import { checkPlanDeclaration } from "./planStarts";
import { Scheduler } from "./scheduler";
import { lookOnClose, TASK_CLOSED_EVENT, TASK_EVENTS_ID, withTaskEvents } from "./taskEvents";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** The words every refusal of a missing moment carries, at every door. */
const UNSAID = "leaving it out no longer means the merge";

/** A step for the captain as a crewmate declares one: telling the reporter a fix shipped. */
const TELL: RequiredAction = {
  id: "tell-reporter",
  target: "the community chat",
  title: "Tell the reporter the fix shipped",
  consequence: "Until then the reporter does not know the fix shipped.",
  instructions: ["Reply in the reporter's thread with the release's name."],
  criterion: "The reporter has the release's name.",
  prerequisites: [],
  completion: { kind: "manual", label: "I told them" },
};

/** The project shop with Automation bound as at home, so an outside event can be watched. */
function harness() {
  const h = shop();
  const scheduler = new Scheduler({
    store: new ScheduleStore(freshDatabase()),
    notify: vi.fn(),
    broadcastEvent: () => {},
    now: () => Date.now(),
    events: withTaskEvents(h.tasks, undefined, h.supervisor.inPlaceWork.tagWaits),
    endHold: (taskId, ruleId, events) => h.supervisor.holdRules.ran(taskId, ruleId, events),
    removed: (rule) => h.supervisor.holdRules.ruleGone(rule),
  });
  h.supervisor.holdRules.bindRules(scheduler);
  lookOnClose(h.tasks, scheduler);
  const delegate = firstmateTaskTools({
    options: { supervisor: h.supervisor, tasks: h.tasks },
    turn: { replyFacts: {}, origin: "captain-turn" },
    asks: { attach: () => {}, startOrigin: () => undefined },
    noteDelivery: () => {},
  } as unknown as FirstmateTaskToolsHost);
  const tools = piToolsOf(createTaskTools(delegate)) as unknown as {
    name: string;
    execute(id: string, params: unknown): Promise<{ content: { text: string }[] }>;
  }[];
  const tool = async (name: string, params: Record<string, unknown>) =>
    (await tools.find((entry) => entry.name === name)?.execute("c", params))?.content[0]?.text ??
    "";
  // The deploy run an outside event names: another task whose close Automation reads.
  const deploy = seedTask(h.tasks, { id: "deploy", title: "Deploy the fix", status: "running" });
  const event = {
    integration: TASK_EVENTS_ID,
    event: TASK_CLOSED_EVENT,
    filter: { task: deploy.key || deploy.id },
    why: "the deploy run",
  };
  return { ...h, scheduler, tool, deploy, event };
}

type Harness = ReturnType<typeof harness>;

const DOORS = [
  "create_task",
  "update_task",
  "plan card",
  "merge card",
  "step filed now",
  "first mate card",
] as const;
const WAITS = ["nothing", "an answer", "a step", "work"] as const;
const ANSWERS = ["none", "merge", "tag", "event"] as const;
type Door = (typeof DOORS)[number];
type Wait = (typeof WAITS)[number];
type Answer = (typeof ANSWERS)[number];

/** What one case waits on, filed fresh: its key, or none. */
function waitOf(h: Harness, wait: Wait, n: number): string | undefined {
  if (wait === "nothing") return undefined;
  if (wait === "an answer")
    return seedTask(h.tasks, {
      id: `answer-${n}`,
      title: `Find out where the reading goes negative ${n}`,
      status: "running",
      shape: { kind: "research", deliverable: "answer" },
    }).id;
  if (wait === "work")
    return seedTask(h.tasks, {
      id: `work-${n}`,
      title: `Fix the negative reading ${n}`,
      status: "running",
      repoId: "shop",
    }).id;
  // A step already filed: its own operation task, waiting on the captain.
  seedTask(h.tasks, {
    id: `asked-${n}`,
    title: `Ask the vendor for the meter's spec ${n}`,
    status: "completed",
    shape: { kind: "research", deliverable: "answer" },
  });
  h.tasks.delivery.declareRequiredActions(
    `asked-${n}`,
    {
      cardId: `card-asked-${n}`,
      offerId: `offer-asked-${n}`,
      actions: [{ ...TELL, id: `vendor-${n}`, title: `Ask the vendor ${n}` }],
    },
    true,
  );
  const step = h.tasks
    .listOpen()
    .find((row) =>
      row.delivery?.captainAction?.requirements.some((entry) => entry.action.id === `vendor-${n}`),
    );
  if (!step) throw new Error("the step was not filed");
  return step.id;
}

/** A step's answer fields. */
const stepAnswer = (h: Harness, answer: Answer): Partial<RequiredAction> =>
  answer === "merge"
    ? { at_merge: true }
    : answer === "tag"
      ? { moment: "tag" }
      : answer === "event"
        ? { waits_for: h.event }
        : {};

/** A task's answer fields on create_task. */
const taskAnswer = (h: Harness, answer: Answer): Record<string, unknown> =>
  answer === "merge"
    ? { moment: "merge" }
    : answer === "tag"
      ? { moment: "tag" }
      : answer === "event"
        ? { waits_for: h.event }
        : {};

/** Declares one outside action at a door; the refusal's words, or "" when it was taken. */
async function declare(h: Harness, door: Door, wait: Wait, answer: Answer, n: number) {
  const on = waitOf(h, wait, n);
  const key = on ? h.tasks.get(on)?.key || on : undefined;
  const reply = {
    title: `Reply on the issue ${n}`,
    goal: "Reply on https://github.com/example/meter/issues/7 once the fix ships",
    user_words: "tell the issue once the fix ships",
    ...(key ? { blocked_by: [key] } : {}),
  };
  if (door === "create_task")
    return h.tool("create_task", { ...reply, side_effect: true, ...taskAnswer(h, answer) });
  if (door === "update_task") {
    await h.tool("create_task", reply);
    const filed = h.tasks.list().find((row) => row.title === reply.title);
    if (!filed) throw new Error("the reply was not filed");
    if (answer === "event")
      await h.tool("update_task", {
        task: filed.key,
        hold: {
          reason: h.event.why,
          on_event: {
            integration: h.event.integration,
            event: h.event.event,
            filter: h.event.filter,
          },
        },
      });
    return h.tool("update_task", {
      task: filed.key,
      side_effect: true,
      ...(answer === "merge" || answer === "tag" ? { moment: answer } : {}),
    });
  }
  const step = {
    ...TELL,
    id: `tell-${n}`,
    prerequisites: key ? [key] : [],
    ...stepAnswer(h, answer),
  };
  try {
    if (door === "first mate card") {
      seedTask(h.tasks, { id: `source-${n}`, title: `Fix the meter ${n}`, status: "completed" });
      h.supervisor.addFirstmateCard({
        title: "Tell the reporter",
        body: "<p>The fix is in. One step is yours.</p>",
        actions: [{ id: "done", label: "Done", default: true }],
        requiredActions: [step],
        taskId: `source-${n}`,
      });
      return "";
    }
    const plan = door === "plan card";
    const source = seedTask(h.tasks, {
      id: `source-${n}`,
      title: plan ? `Plan the reply ${n}` : `Fix the meter ${n}`,
      status: plan ? "completed" : "running",
      ...(plan ? { shape: { kind: "research", deliverable: "answer" } } : {}),
    });
    checkPlanDeclaration(
      { tasks: h.tasks, repos: h.repos },
      source.id,
      plan,
      {
        body: "<p>The fix is in. One step is yours.</p>",
        requiredActions: [step],
        ...(door === "step filed now" ? { stepsNow: [step.id] } : {}),
      },
      h.supervisor.holdRules,
      door === "merge card",
    );
    return "";
  } catch (caught) {
    return caught instanceof Error ? caught.message : String(caught);
  }
}

describe("an outside action's moment (INF-14081's plan, part step-moment)", () => {
  // Formal verification, a bounded check: every door, every kind of wait and every answer.
  it("is refused at every door only when it waits on work, or a task on an answer, and names no moment", async () => {
    const h = harness();
    const seen: string[] = [];
    const expected: string[] = [];
    let n = 0;
    for (const door of DOORS)
      for (const wait of WAITS)
        for (const answer of ANSWERS) {
          n += 1;
          const text = await declare(h, door, wait, answer, n);
          const row = `${door} / ${wait} / ${answer}`;
          seen.push(`${row}: ${text.includes(UNSAID) ? "refused" : "taken"}`);
          // A merge card's steps wait on its own merge, whatever else they name. A side-effect
          // task is asked on an answer too: the captain's pick on INF-14355's review, since
          // the host carries an answer's wait onto the work built on it.
          const task = door === "create_task" || door === "update_task";
          const waitsOnWork =
            wait === "work" || door === "merge card" || (task && wait === "an answer");
          expected.push(`${row}: ${waitsOnWork && answer === "none" ? "refused" : "taken"}`);
        }
    expect(seen).toEqual(expected);
  });

  it("names every answer in each door's own fields, and files nothing", async () => {
    const h = harness();
    const task = await declare(h, "create_task", "work", "none", 1);
    expect(task).toContain("Nothing was filed.");
    for (const said of ["moment merge", "moment tag", "waits_for naming an outside event"])
      expect(task).toContain(said);
    expect(h.tasks.list().some((row) => row.title === "Reply on the issue 1")).toBe(false);
    const update = await declare(h, "update_task", "work", "none", 2);
    for (const said of [
      "moment merge",
      "moment tag",
      "infinitary-task-axi update hold with on_event",
    ])
      expect(update).toContain(said);
    const step = await declare(h, "merge card", "nothing", "none", 3);
    for (const said of ["at_merge true", "moment tag", "waits_for naming an outside event"])
      expect(step).toContain(said);
    expect(step).toContain("Follow the person's standing direction where one says which");
  });

  // Formal verification, a bounded check: every door that adds a wait, every kind of wait and
  // every answer; the captain's pick on INF-14355's review.
  it("refuses a wait added to a side-effect task with no moment, unless the wait is a step", async () => {
    const h = harness();
    const seen: string[] = [];
    const expected: string[] = [];
    let n = 0;
    // The same-call doors give the moment, or the side_effect mark, in the call that adds the
    // wait (INF-14401's re-review). An event never rides that call: update_task takes a hold
    // alone, so the event answer is given in an earlier call at every door.
    const doors = [
      "update_task blocked_by",
      "link_tasks",
      "update_task blocked_by with its moment",
      "update_task blocked_by marking side_effect",
    ] as const;
    for (const door of doors)
      for (const wait of WAITS.filter((one) => one !== "nothing"))
        for (const answer of ANSWERS) {
          const sameCall = door.endsWith("with its moment") || door.endsWith("side_effect");
          if (sameCall && answer === "event") continue;
          n += 1;
          const title = `Reply on the issue ${n}`;
          const marking = door.endsWith("side_effect");
          await h.tool("create_task", {
            title,
            goal: "Reply on https://github.com/example/meter/issues/7 once the fix ships",
            user_words: "tell the issue once the fix ships",
            ...(marking ? {} : { side_effect: true }),
            ...(sameCall ? {} : taskAnswer(h, answer)),
          });
          const reply = h.tasks.list().find((row) => row.title === title);
          if (!reply) throw new Error("the reply was not filed");
          const on = waitOf(h, wait, n) ?? "";
          const key = h.tasks.get(on)?.key || on;
          const text =
            door === "link_tasks"
              ? await h.tool("link_tasks", { from: key, to: reply.key, type: "blocks" })
              : await h.tool("update_task", {
                  task: reply.key,
                  blocked_by: [key],
                  ...(marking ? { side_effect: true } : {}),
                  ...(sameCall && answer !== "none" ? { moment: answer } : {}),
                });
          const linked = h.tasks.graph.waitingOn(reply.id).some((row) => row.id === on);
          const row = `${door} / ${wait} / ${answer}`;
          seen.push(`${row}: ${text.includes(UNSAID) ? "refused" : "taken"}, linked ${linked}`);
          const refused = wait !== "a step" && answer === "none";
          expected.push(`${row}: ${refused ? "refused" : "taken"}, linked ${!refused}`);
        }
    expect(seen).toEqual(expected);
  });

  it("keeps an explicit merge that update_task sets", async () => {
    const h = harness();
    await declare(h, "update_task", "work", "merge", 1);
    const reply = h.tasks.list().find((row) => row.title === "Reply on the issue 1");
    expect(reply?.shape).toMatchObject({ side_effect: true, side_effect_moment: "merge" });
  });
});

describe("a reply's and a step's moment, held and then cleared", () => {
  /** The fix: queued in shop, its merge commit on origin's main once it closes merged. */
  function fix(h: Harness, steps?: RequiredAction[]) {
    seedTask(h.tasks, {
      id: "fix",
      title: "Fix the negative reading",
      status: "queued",
      startPolicy: "on-request",
      repoId: "shop",
    });
    if (steps)
      h.tasks.delivery.declareRequiredActions("fix", {
        cardId: "card-fix-1",
        offerId: "offer-fix-1",
        actions: steps,
      });
    return () => {
      git(h.upstream, "commit", "--allow-empty", "-m", "Fix the negative reading");
      git(h.upstream, "push", "--quiet", "origin", "HEAD:main");
      seedDelivery(h.tasks, "fix", { mergedSha: git(h.upstream, "rev-parse", "HEAD") });
      h.tasks.close("fix", { status: "done", reason: "merged", actor: "host" });
    };
  }
  const look = async (h: Harness) => {
    await h.supervisor.inPlaceWork.tagWaits.look();
    await h.scheduler.settled();
    await h.supervisor.watch.sweepGates(Date.now());
  };
  /** The one row each case reads: a reply's whether it may start, a step's whether its card is up. */
  async function file(h: Harness, who: "reply" | "step", answer: "tag" | "event" | "none") {
    if (who === "reply") {
      const merge = fix(h);
      await h.tool("create_task", {
        title: "Reply on the issue",
        goal: "Reply on https://github.com/example/meter/issues/7 once the fix ships",
        user_words: "tell the issue once the fix ships",
        blocked_by: ["fix"],
        side_effect: true,
        ...(answer === "none" ? {} : taskAnswer(h, answer)),
      });
      merge();
      const id = h.tasks.list().find((row) => row.title === "Reply on the issue")?.id ?? "";
      return () => {
        const reply = h.tasks.get(id);
        return reply !== undefined && h.tasks.graph.waitsClear(reply);
      };
    }
    // A saved offer, as one kept before the update: no door read it.
    const merge = fix(h, [{ ...TELL, ...(answer === "none" ? {} : stepAnswer(h, answer)) }]);
    merge();
    const step = () =>
      h.tasks.list().find((row) => row.delivery?.captainAction?.requirements.length);
    return () => h.cardStore.listOpen().some((card) => card.taskId === step()?.id);
  }

  for (const who of ["reply", "step"] as const) {
    it(`a ${who} waiting for a tag holds after the merge until a tag holds the fix`, async () => {
      const h = harness();
      const ready = await file(h, who, "tag");
      await look(h);
      expect(ready()).toBe(false);
      h.tag("v0.8.17");
      await look(h);
      expect(ready()).toBe(true);
    });

    it(`a ${who} waiting for an outside event holds after the merge until the event comes`, async () => {
      const h = harness();
      const ready = await file(h, who, "event");
      await look(h);
      expect(ready()).toBe(false);
      h.tasks.close(h.deploy.id, { status: "done", reason: "finished", actor: "host" });
      await look(h);
      expect(ready()).toBe(true);
    });
  }

  // INF-14355's review, finding step-event-dropped-without-work: a step filed now that waits on
  // no work still holds its card on the event it names, as docs/required-actions.md says.
  it("a step filed now on the first mate's card, waiting on no work, holds its card until its event", async () => {
    const h = harness();
    seedTask(h.tasks, { id: "source", title: "Fix the meter", status: "completed" });
    h.supervisor.addFirstmateCard({
      title: "Tell the reporter",
      body: "<p>The fix is in. One step is yours.</p>",
      actions: [{ id: "done", label: "Done", default: true }],
      requiredActions: [{ ...TELL, waits_for: h.event }],
      taskId: "source",
    });
    const step = () =>
      h.tasks.list().find((row) => row.delivery?.captainAction?.requirements.length);
    const shown = () => h.cardStore.listOpen().some((card) => card.taskId === step()?.id);
    await look(h);
    expect(step()?.shape?.side_effect).toBeUndefined();
    expect(shown()).toBe(false);
    h.tasks.close(h.deploy.id, { status: "done", reason: "finished", actor: "host" });
    await look(h);
    expect(shown()).toBe(true);
  });

  // The same review: a tag can hold only work, so a step whose one prerequisite is an answer
  // task is refused its tag, as filing would have dropped it.
  it("refuses a tag on a step that lists only an answer task", async () => {
    const h = harness();
    const answer = waitOf(h, "an answer", 1) ?? "";
    seedTask(h.tasks, { id: "source", title: "Fix the meter", status: "running" });
    expect(() =>
      checkPlanDeclaration(
        { tasks: h.tasks, repos: h.repos },
        "source",
        false,
        { requiredActions: [{ ...TELL, prerequisites: [answer], moment: "tag" }] },
        h.supervisor.holdRules,
      ),
    ).toThrow("no tag could ever hold its work");
  });

  it("files a step a saved offer kept with no moment at the merge, as before", async () => {
    const h = harness();
    const shown = await file(h, "step", "none");
    await look(h);
    expect(shown()).toBe(true);
  });
});

describe("work filed before the moment was asked for", () => {
  // An older computer cannot send a moment: its merge card is taken and its ids answered.
  it("takes an older computer's merge card steps with no moment, naming each for the first mate", () => {
    const h = harness();
    seedTask(h.tasks, { id: "fix", title: "Fix the negative reading", status: "running" });
    const unsaid = checkPlanDeclaration(
      { tasks: h.tasks, repos: h.repos },
      "fix",
      false,
      { requiredActions: [TELL, { ...TELL, id: "post-forum", at_merge: true }] },
      h.supervisor.holdRules,
      true,
      true,
    );
    expect(unsaid).toEqual([TELL.id]);
  });

  it("names, once, each open step, reply and kept step still waiting on a merge with no moment", () => {
    const h = harness();
    const work = seedTask(h.tasks, {
      id: "fix",
      title: "Fix the negative reading",
      status: "running",
    });
    // A reply an earlier build filed: a side-effect task with no moment, blocked by the fix.
    const reply = seedTask(h.tasks, {
      id: "reply",
      title: "Reply on the issue",
      status: "queued",
      startPolicy: "on-request",
      shape: { kind: "chore", side_effect: true },
    });
    h.tasks.graph.link(work.id, reply.id, "blocks", "host");
    // A step filed with no moment, waiting on the fix, from a plan approved before the update.
    seedTask(h.tasks, {
      id: "plan",
      title: "Plan the reply",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    h.tasks.delivery.declareRequiredActions(
      "plan",
      {
        cardId: "card-plan",
        offerId: "offer-plan",
        actions: [{ ...TELL, prerequisites: ["fix"] }],
      },
      true,
    );
    // A merge card's offer the fix keeps, which its merge files.
    h.tasks.delivery.declareRequiredActions("fix", {
      cardId: "card-fix",
      offerId: "offer-fix",
      actions: [{ ...TELL, id: "post-forum" }],
    });
    // A plan still waiting for approval keeps two steps: one behind the fix, which its approval
    // files behind that work, and one on nothing, which it files at once.
    const kept = seedTask(h.tasks, {
      id: "kept-plan",
      title: "Plan the announcement",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    h.tasks.delivery.declareRequiredActions("kept-plan", {
      cardId: "card-kept-plan",
      offerId: "offer-kept-plan",
      actions: [
        { ...TELL, id: "announce", prerequisites: [work.key] },
        { ...TELL, id: "ask-vendor", prerequisites: [] },
      ],
    });
    const step = h.tasks.list().find((row) => row.delivery?.captainAction);
    const wake = momentsUnsaid(h.tasks);
    expect(wake).toEqual({
      facts: {
        kind: "moments-unsaid",
        steps: [{ id: step?.id, key: step?.key, title: TELL.title }],
        tasks: [{ id: "reply", key: reply.key, title: "Reply on the issue" }],
        kept: [`${work.key} post-forum`, `${kept.key} announce`],
      },
      once: "moments-unsaid",
    });
  });

  // INF-14355's review, finding door-wiring-untested: the start hook sends the notice, and the
  // first mate's inbox keeps it to one telling.
  it("tells the first mate once, at the supervisor's start, through its inbox", async () => {
    const h = setup(fakeCrewmate());
    // Seeded before the start hook's microtask runs, as a record the app opens with.
    const work = seedTask(h.tasks, {
      id: "fix",
      title: "Fix the negative reading",
      status: "running",
    });
    const reply = seedTask(h.tasks, {
      id: "reply",
      title: "Reply on the issue",
      status: "queued",
      startPolicy: "on-request",
      shape: { kind: "chore", side_effect: true },
    });
    h.tasks.graph.link(work.id, reply.id, "blocks", "host");
    await tick();
    const sent = h.opWakes.filter((one) => one.wake.facts.kind === "moments-unsaid");
    expect(sent.map((one) => one.wake.once)).toEqual(["moments-unsaid"]);
    const inbox = new InboxStore(freshDatabase());
    const wake = sent[0]?.wake as Parameters<InboxStore["enqueueWake"]>[1];
    expect(inbox.enqueueWake("firstmate", wake, "agent")).not.toBeNull();
    expect(inbox.enqueueWake("firstmate", wake, "agent")).toBeNull();
  });
});

describe("a merge card's steps from a computer running an older build", () => {
  /** A crewmate whose task runs on another computer that does or does not list step-moment. */
  async function crewmateOnMini(listsStepMoment: boolean) {
    const machines = {
      computers: () => ["mini"],
      ready: () => true,
      nameOf: () => "Mac mini",
      placeOf: () => ({ label: "Mac mini", where: "on Mac mini", who: "Mac mini" }),
      takesSharedCards: () => true,
      listsChange: (_machine: string, change: string) =>
        change === "step-moment" ? listsStepMoment : true,
      signInWait: () => undefined,
      signInsOf: async () => undefined,
      takesRepoless: () => true,
      served: async () => undefined,
      accountOf: () => undefined,
      cutOffOf: () => undefined,
    } as unknown as CrewMachines;
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, { machines, checkCi: async () => "green" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the negative reading",
      intent: intentOf("fix the negative reading"),
      shape: { rigor_ask: "quick" },
    });
    await tick();
    h.tasks.placement.setDevice(taskId, "mini");
    vi.spyOn(h.supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
    const emit = () =>
      emitCard.run({
        required_actions: [{ ...TELL, whyOnlyYou: "The chat is the captain's own account." }],
        title: "Ready to merge",
        body: completionBody("<p>The reading no longer goes negative.</p>"),
        actions: [{ id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE }],
        risk: METER_RISK,
      });
    return { ...h, taskId, emit };
  }

  it("takes them with no moment when that computer has not heard of it, and tells the first mate", async () => {
    const h = await crewmateOnMini(false);
    const shown = await h.emit();
    expect(shown.text).toMatch(/^Card shown: Ready to merge/);
    const told = h.opWakes.filter((one) => one.wake.facts.kind === "steps-moment-unsaid");
    expect(told).toHaveLength(1);
    expect(told[0]?.line).toContain(TELL.id);
  });

  it("refuses them when that computer lists the change", async () => {
    const h = await crewmateOnMini(true);
    await expect(h.emit()).rejects.toThrow(UNSAID);
    expect(h.opWakes.some((one) => one.wake.facts.kind === "steps-moment-unsaid")).toBe(false);
  });
});
