import type { TaskTime, TaskTimeLane } from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import { CardService } from "../orchestrator/cardService";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { startHoldsOf } from "./startWaits";
import { TaskService } from "./taskService";
import { type TaskTimeSources, taskTimeFrom, unsplitTimeFrom } from "./taskTimeRead";

// The approved plan for outside request #1840, "Full split: every clock says
// why, with two more rows". Two rules, each checked over every order of steps
// below a bound, on tasks the app's own writers write, a step a minute:
//
// 1. Before its start, every moment of a task is in Waiting on other work
//    while other work holds it, in Waiting for Start while it is on request,
//    not asked for and without a part yet, and in Waiting in line only when neither is so. The
//    three together are exactly what the clock without the split calls
//    Waiting in line.
// 2. Every moment of a step only the person can do is in exactly one of
//    Waiting on other work and Waiting on you, never in the other two.
//
// The expected lanes are worked out from the steps alone, never from a record.

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function world() {
  const db = openInMemoryDatabase();
  let clock = 0;
  const now = () => clock;
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  return {
    tasks,
    cards,
    setClock: (at: number) => {
      clock = at;
    },
    sources(id: string): TaskTimeSources {
      const record = tasks.get(id);
      if (!record) throw new Error(`no task ${id}`);
      const events = tasks.timeline(id);
      return {
        record,
        events,
        children: tasks.graph.children(id),
        startHolds: startHoldsOf(tasks, record, events),
        observations: cardStore.observationsForTask(id),
        turns: [],
        runs: [],
        runningTurnFrom: null,
        now: clock,
      };
    },
  };
}

/** The lanes a minute of the clock is in, Nothing recorded included. */
const lanesAt = (time: Pick<TaskTime, "from"> & { lanes: TaskTime["lanes"] }, minute: number) =>
  time.lanes
    .filter((lane) =>
      lane.spans.some(
        (span) =>
          span.from <= time.from + minute * MIN && time.from + (minute + 1) * MIN <= span.to,
      ),
    )
    .map((lane) => lane.lane)
    .sort();

type Work = "unlinked" | "open" | "done" | "dropped";

describe("a task's wait before its start", () => {
  const STEPS = [
    "link",
    "unlink",
    "finish",
    "drop",
    "link-other",
    "finish-other",
    "add-part",
    "close-part",
    "on-request",
    "when-ready",
    "go",
    "start",
  ] as const;
  type Step = (typeof STEPS)[number];
  type State = {
    work: Work;
    linked: boolean;
    other: Work;
    part: "none" | "open" | "closed";
    policy: "on-request" | "when-ready";
    /** On request, and nobody has asked for its start since. */
    asking: boolean;
    gone: boolean;
    started: boolean;
  };

  /** The state after a step, or null for one the app would refuse or that changes nothing. */
  function after(state: State, step: Step): State | null {
    if (state.started) return null;
    const { work, linked, other, part, policy } = state;
    switch (step) {
      case "link":
        return linked || work === "dropped" ? null : { ...state, linked: true };
      case "unlink":
        return linked ? { ...state, linked: false } : null;
      case "finish":
        return work === "open" ? { ...state, work: "done" } : null;
      case "drop":
        return work === "open" ? { ...state, work: "dropped" } : null;
      case "link-other":
        return other === "unlinked" ? { ...state, other: "open" } : null;
      case "finish-other":
        return other === "open" ? { ...state, other: "done" } : null;
      case "add-part":
        return part === "none" ? { ...state, part: "open" } : null;
      case "close-part":
        return part === "open" ? { ...state, part: "closed" } : null;
      case "on-request":
        return policy === "when-ready" ? { ...state, policy: step, asking: true } : null;
      case "when-ready":
        return policy === "on-request" ? { ...state, policy: step, asking: false } : null;
      case "go":
        return state.gone ? null : { ...state, gone: true, asking: false };
      case "start":
        return { ...state, started: true };
    }
  }

  it("is told apart by why for every order of up to four steps, from either start policy", () => {
    const h = world();
    let cases = 0;
    const run = (policy: State["policy"], steps: readonly Step[], states: readonly State[]) => {
      const id = `t${cases}`;
      const born = cases * DAY;
      cases += 1;
      h.setClock(born);
      for (const name of ["work", "other"])
        seedTask(h.tasks, { id: `${id}-${name}`, title: name, status: "queued" });
      seedTask(h.tasks, { id, title: "Chart the harbour", status: "queued", startPolicy: policy });
      const close = (name: string, status: "done" | "dropped") =>
        h.tasks.close(`${id}-${name}`, {
          status,
          reason: status === "done" ? "finished" : "cancelled",
          actor: "host",
        });
      steps.forEach((step, index) => {
        h.setClock(born + (index + 1) * MIN);
        if (step === "link" || step === "link-other")
          h.tasks.graph.link(`${id}-${step === "link" ? "work" : "other"}`, id, "blocks", "host");
        else if (step === "unlink") h.tasks.graph.unlink(`${id}-work`, id, "blocks", "host");
        else if (step === "finish") close("work", "done");
        else if (step === "drop") close("work", "dropped");
        else if (step === "finish-other") close("other", "done");
        else if (step === "add-part")
          seedTask(h.tasks, { id: `${id}-part`, title: "Part", parentId: id, status: "queued" });
        else if (step === "close-part") close("part", "dropped");
        else if (step === "go") h.tasks.starts.recordGo(id, "captain", { text: "Start" }, false);
        else if (step === "start")
          h.tasks.starts.dispatch(id, {
            workspace: { repoDir: "", worktreeDir: "", branch: "" },
            accountId: null,
            assignee: "crewmate",
          });
        else h.tasks.updateFields(id, { startPolicy: step }, "captain");
      });
      h.setClock(born + (steps.length + 1) * MIN);
      const sources = h.sources(id);
      const split = taskTimeFrom(sources);
      const unsplit = unsplitTimeFrom(sources);
      states.forEach((state, minute) => {
        const why = `${policy}, ${steps.join(", ")}: minute ${minute}`;
        if (state.started) {
          expect(lanesAt(split, minute), why).toEqual(["nothing-recorded"]);
          return;
        }
        const held =
          (state.linked && state.work !== "done") ||
          state.other === "open" ||
          state.part === "open";
        // Its parts do its work from the first on, so it has no Start to wait for.
        const asked = state.asking && state.part === "none";
        const expected: TaskTimeLane[] = [
          ...(asked ? ["waiting-for-start" as const] : []),
          ...(held ? ["waiting-on-work" as const] : []),
        ];
        expect(lanesAt(split, minute), why).toEqual(
          expected.length > 0 ? expected : ["waiting-in-line"],
        );
        expect(lanesAt(unsplit, minute), why).toEqual(["waiting-in-line"]);
      });
    };
    const walk = (policy: State["policy"], steps: readonly Step[], states: readonly State[]) => {
      run(policy, steps, states);
      if (steps.length === 4) return;
      for (const step of STEPS) {
        const last = states.at(-1);
        const next = last && after(last, step);
        if (next) walk(policy, [...steps, step], [...states, next]);
      }
    };
    for (const policy of ["on-request", "when-ready"] as const)
      walk(
        policy,
        [],
        [
          {
            work: "open",
            linked: false,
            other: "unlinked",
            part: "none",
            policy,
            asking: policy === "on-request",
            gone: false,
            started: false,
          },
        ],
      );
    expect(cases).toBeGreaterThan(3_000);
  });
});

describe("a step only the person can do", () => {
  const STEPS = ["link", "unlink", "finish", "link-other", "finish-other", "not-now"] as const;
  type Step = (typeof STEPS)[number];
  type State = {
    linked: boolean;
    done: boolean;
    other: "unlinked" | "open" | "done";
    /** Its card is up. */
    up: boolean;
  };
  const held = (state: State) => (state.linked && !state.done) || state.other === "open";

  function after(state: State, step: Step): State | null {
    const moved = ((): State | null => {
      switch (step) {
        case "link":
          return state.linked ? null : { ...state, linked: true };
        case "unlink":
          return state.linked ? { ...state, linked: false } : null;
        case "finish":
          return state.done ? null : { ...state, done: true };
        case "link-other":
          return state.other === "unlinked" ? { ...state, other: "open" } : null;
        case "finish-other":
          return state.other === "open" ? { ...state, other: "done" } : null;
        case "not-now":
          return state.up ? { ...state, up: false } : null;
      }
    })();
    if (!moved) return null;
    // The sweep: work that holds it takes the card down, and the end of that wait shows it.
    if (held(moved)) return { ...moved, up: false };
    return held(state) ? { ...moved, up: true } : moved;
  }

  it("waits on work or on the person, never both or neither, for every order of up to five steps", () => {
    const h = world();
    let cases = 0;
    const run = (steps: readonly Step[], states: readonly State[]) => {
      const id = `s${cases}`;
      const born = cases * DAY;
      cases += 1;
      h.setClock(born);
      for (const name of ["source", "work", "other"])
        seedTask(h.tasks, { id: `${id}-${name}`, title: `${name} ${id}`, status: "queued" });
      h.tasks.delivery.declareRequiredActions(
        `${id}-source`,
        {
          cardId: `card-${id}`,
          offerId: `offer-${id}`,
          actions: [
            {
              id: `sign-${id}`,
              target: `the harbour office ${id}`,
              title: `Sign the chart ${id}`,
              consequence: "Until then the chart stays unpublished.",
              instructions: ["Sign it at the harbour office."],
              criterion: "The office has the signed chart.",
              prerequisites: [],
              completion: { kind: "manual", label: "I signed it" },
            },
          ],
        },
        true,
      );
      const step = h.tasks
        .listOpen()
        .find((each) => each.delivery?.captainAction?.requirements[0]?.source === `${id}-source`);
      if (!step) throw new Error("the step was not filed");
      const cardId = step.delivery?.captainAction?.cardId ?? "";
      const link = (name: string) => h.tasks.graph.link(`${id}-${name}`, step.id, "blocks", "host");
      const finish = (name: string) =>
        h.tasks.close(`${id}-${name}`, { status: "done", reason: "finished", actor: "host" });
      // What the crew's sweep does with a step (`CrewWatch.sweepOpenAndGates`).
      const sweep = () => {
        const action = h.tasks.get(step.id)?.delivery?.captainAction;
        if (!action) throw new Error("the step lost its action");
        if (
          h.tasks.delivery.captainActionReady(step.id) &&
          (action.presentedGeneration < action.generation || action.state === "blocked")
        )
          h.cards.presentRequiredAction(step.id);
        else h.cards.holdRequiredAction(step.id);
      };
      link("work");
      sweep();
      steps.forEach((each, index) => {
        h.setClock(born + (index + 1) * MIN);
        if (each === "link" || each === "link-other") link(each === "link" ? "work" : "other");
        else if (each === "unlink") h.tasks.graph.unlink(`${id}-work`, step.id, "blocks", "host");
        else if (each === "finish" || each === "finish-other")
          finish(each === "finish" ? "work" : "other");
        else {
          const card = h.cards.get(cardId);
          if (!card) throw new Error("no card to put off");
          h.cards.resolve(card, "defer", "defer");
          h.tasks.delivery.deferCaptainAction(step.id);
        }
        sweep();
      });
      const end = born + (steps.length + 1) * MIN;
      h.setClock(end);
      const open = taskTimeFrom(h.sources(step.id));
      h.tasks.close(step.id, { status: "dropped", reason: "cancelled", actor: "captain" });
      const closed = taskTimeFrom(h.sources(step.id));
      // Later cases list open tasks; these are over.
      for (const name of ["source", "work", "other"])
        if (h.tasks.get(`${id}-${name}`)?.status === "open")
          h.tasks.close(`${id}-${name}`, { status: "dropped", reason: "cancelled", actor: "host" });
      states.forEach((state, minute) => {
        const why = `${steps.join(", ")}: minute ${minute}`;
        const lane = held(state) ? "waiting-on-work" : "waiting-on-you";
        expect(lanesAt(open, minute), `${why}, open`).toEqual([lane]);
        expect(lanesAt(closed, minute), `${why}, closed`).toEqual([lane]);
      });
    };
    const walk = (steps: readonly Step[], states: readonly State[]) => {
      run(steps, states);
      if (steps.length === 5) return;
      for (const step of STEPS) {
        const last = states.at(-1);
        const next = last && after(last, step);
        if (next) walk([...steps, step], [...states, next]);
      }
    };
    walk([], [{ linked: true, done: false, other: "unlinked", up: false }]);
    expect(cases).toBeGreaterThan(100);
  });
});
