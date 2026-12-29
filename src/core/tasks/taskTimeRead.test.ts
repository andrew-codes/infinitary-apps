import type { Card } from "@shared/cards";
import type { CheckSnapshot } from "@shared/checkSnapshot";
import type { LoadRun } from "@shared/load";
import type { TaskTime, TaskTimeLane } from "@shared/taskTime";
import { taskTimeLaneSchema, UNSPLIT_TIME_LANES } from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CardService } from "../orchestrator/cardService";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import type { TaskEvent } from "../storage/taskEventStore";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecordTypes";
import { condenseActivity } from "./recordActivity";
import { seedTask } from "./seedTask";
import { startHoldsOf } from "./startWaits";
import { TaskService } from "./taskService";
import {
  type TaskTimeSources,
  TIME_EVENT_KINDS,
  taskTimeFrom,
  unsplitTimeFrom,
} from "./taskTimeRead";

// The plan for outside request #457, part time-on-record: where a task's
// time went, worked out at each read from the records the app keeps, each
// kind of record giving one lane by a fixed table, from created to closed or
// to now. Each task here is written through the app's own writers.

const T0 = Date.parse("2026-11-02T17:00:00.000Z");
const MIN = 60_000;
const at = (minutes: number) => T0 + minutes * MIN;

function world(options: Partial<ConstructorParameters<typeof TaskService>[0]> = {}) {
  const db = openInMemoryDatabase();
  let clock = T0;
  const now = () => clock;
  const tasks = new TaskService({ db, strict: true, now, ...options });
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
  const start = (id: string) =>
    tasks.starts.dispatch(id, {
      workspace: { repoDir: "", worktreeDir: "", branch: "" },
      accountId: null,
      assignee: "crewmate 7",
    });
  return {
    db,
    tasks,
    cardStore,
    cards,
    start,
    setClock: (minutes: number) => (clock = at(minutes)),
  };
}

const reading = (state: "pending" | "success"): CheckSnapshot => ({
  headSha: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
  prNumber: 412,
  items: [
    { name: "unit", state },
    { name: "lint", state: "success" },
  ],
  complete: true,
  absenceDeclared: false,
});

/** The read with what held the start, from the same task service, as the app takes it. */
const timeFrom = (
  tasks: TaskService,
  sources: Omit<TaskTimeSources, "record" | "events" | "startHolds"> & {
    record: TaskRecord;
    events: readonly TaskEvent[];
  },
) =>
  taskTimeFrom({
    ...sources,
    startHolds: startHoldsOf(tasks, sources.record, sources.events),
  });

const lane = (time: TaskTime, name: TaskTimeLane) => {
  const found = time.lanes.find((each) => each.lane === name);
  if (!found) throw new Error(`no ${name} lane`);
  return found;
};

const minutesOf = (time: TaskTime, name: TaskTimeLane) =>
  lane(time, name).spans.map((span) => [(span.from - T0) / MIN, (span.to - T0) / MIN]);

describe("a task's time, read from its records", () => {
  it("puts each kept record in its lane, from created to closed, and the rest in Nothing recorded", () => {
    const { tasks, cardStore, cards, start, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "harbour",
      title: "Chart the harbour",
      intent: { goal: "Chart the harbour's soundings.", userWords: "Chart the harbour for me." },
      status: "queued",
    });
    setClock(5);
    start("harbour");
    // A plan's limit stopped a turn at 20 minutes and gave its reset at 30.
    setClock(20);
    tasks.turns.recordTurnFailure("harbour", "You've hit your limit", {
      cutOff: { class: "no_headroom", resetsAt: at(30) },
    });
    // The checks were pending from 40 minutes and passed at 50, written as
    // the checks reader writes them (`changeChecks`).
    setClock(40);
    tasks.delivery.recordChangeEvidence(
      "harbour",
      { ci: "pending", ciAt: at(40), checks: reading("pending") },
      { kind: "ci", text: "CI pending", data: { checks: reading("pending") }, feed: false },
    );
    setClock(50);
    tasks.delivery.recordChangeEvidence(
      "harbour",
      { ci: "green", ciAt: at(50), checks: reading("success") },
      { kind: "ci", text: "CI green", data: { checks: reading("success") }, feed: false },
    );
    // The review ran from 50 to 65 minutes.
    setClock(50);
    seedTask(tasks, {
      id: "harbour-review",
      title: "Review: Chart the harbour",
      intent: { goal: "Review the harbour chart.", userWords: "Chart the harbour for me." },
      parentId: "harbour",
      shape: { kind: "review" },
      status: "idle",
    });
    setClock(65);
    tasks.close("harbour-review", {
      status: "done",
      reason: "answered",
      actor: "crewmate",
      text: "passed",
    });
    // A card with two choices was up from 65 to 80 minutes.
    const cardId = cards.emitCrewmateCard(
      "harbour",
      {
        id: "which-datum",
        title: "Which datum should the chart use?",
        body: "<p>Two datums fit the soundings.</p>",
        actions: [
          { id: "lowest", label: "Lowest astronomical tide", default: true },
          { id: "mean", label: "Mean lower low water" },
        ],
      },
      "Chart",
    );
    setClock(80);
    cards.resolve(cards.get(cardId) as Card, "lowest", "lowest");
    // The merge approval at 80 minutes, as the kept approval's note writes it.
    tasks.note("harbour", "Merge approved", {
      news: true,
      data: { mergeAuthorization: "auth-1", generation: 1 },
    });
    setClock(90);
    tasks.close("harbour", { status: "done", reason: "merged", actor: "host" });

    const record = tasks.get("harbour");
    if (!record) throw new Error("no record");
    const timeWith = (events: readonly TaskEvent[]) =>
      timeFrom(tasks, {
        record,
        events,
        children: tasks.graph.children("harbour"),
        observations: cardStore.observationsForTask("harbour"),
        turns: [{ from: at(5), to: at(35) }],
        runs: [],
        runningTurnFrom: null,
        now: at(500),
      });
    const timeline = tasks.timeline("harbour");
    const time = timeWith(timeline);

    // A close reads only the kinds its time comes from, and keeps the same time.
    const read = tasks.eventsOfKinds("harbour", TIME_EVENT_KINDS);
    const kinds: readonly string[] = TIME_EVENT_KINDS;
    expect(read).toEqual(timeline.filter((event) => kinds.includes(event.kind)));
    expect(read.length).toBeLessThan(timeline.length);
    expect(timeWith(read)).toEqual(time);

    expect(time).toMatchObject({ from: at(0), to: at(90), open: false });
    expect(minutesOf(time, "working")).toEqual([[5, 35]]);
    expect(minutesOf(time, "checks")).toEqual([[40, 50]]);
    expect(minutesOf(time, "review")).toEqual([[50, 65]]);
    expect(minutesOf(time, "waiting-on-you")).toEqual([[65, 80]]);
    // Waiting to start, then the plan's limit while the turn was cut off.
    expect(minutesOf(time, "waiting-in-line")).toEqual([
      [0, 5],
      [20, 30],
    ]);
    expect(minutesOf(time, "merging")).toEqual([[80, 90]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[35, 40]]);
    expect(time.lanes.map((each) => [each.lane, each.totalMs / MIN])).toEqual([
      ["working", 30],
      ["checks", 10],
      ["review", 15],
      ["waiting-on-you", 15],
      ["waiting-on-work", 0],
      ["waiting-for-start", 0],
      ["waiting-in-line", 15],
      ["merging", 10],
      ["nothing-recorded", 5],
    ]);
  });

  it("runs an open task to now, with the runs its computer's line holds and a card still up", () => {
    const { tasks, cardStore, cards, start, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "soundings",
      title: "Take the soundings",
      intent: { goal: "Take the soundings.", userWords: "Take the soundings." },
      status: "queued",
    });
    setClock(2);
    start("soundings");
    setClock(30);
    cards.emitCrewmateCard(
      "soundings",
      {
        id: "boat",
        title: "Which boat should take the soundings?",
        body: "<p>Two boats are free.</p>",
        actions: [
          { id: "skiff", label: "The skiff", default: true },
          { id: "launch", label: "The launch" },
        ],
      },
      "Soundings",
    );
    const record = tasks.get("soundings");
    if (!record) throw new Error("no record");
    // At 60 minutes one run has waited 10 minutes; another joined 25 minutes
    // ago, at 35, and has run for the last 15, since 45.
    const runs: LoadRun[] = [
      {
        id: "0b7e7f2c-3c4a-4d8e-9a51-6f0e1c2d3b4a",
        taskId: "soundings",
        demand: { cpu: 4, memoryBytes: 4 * 1024 ** 3 },
        state: "waiting",
        ahead: 1,
        reason: "capacity",
        ageMs: 10 * MIN,
      },
      {
        id: "5d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
        taskId: "soundings",
        demand: { cpu: 2, memoryBytes: 2 * 1024 ** 3 },
        state: "running",
        ahead: 0,
        ageMs: 25 * MIN,
        runningMs: 15 * MIN,
      },
    ];
    const time = timeFrom(tasks, {
      record,
      events: tasks.timeline("soundings"),
      children: [],
      observations: cardStore.observationsForTask("soundings"),
      turns: [{ from: at(2), to: at(30) }],
      runs,
      runningTurnFrom: null,
      now: at(60),
    });

    expect(time).toMatchObject({ from: at(0), to: at(60), open: true });
    expect(minutesOf(time, "waiting-on-you")).toEqual([[30, 60]]);
    expect(minutesOf(time, "checks")).toEqual([[45, 60]]);
    expect(minutesOf(time, "waiting-in-line")).toEqual([
      [0, 2],
      [35, 45],
      [50, 60],
    ]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([]);
  });

  // The captain's answer on this change's review: "Working runs to now while
  // the record says the turn runs".
  it("runs the turn the record says runs from its own start to now, leaving earlier turns as recorded", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "tidegauge",
      title: "Calibrate the tide gauge",
      intent: { goal: "Calibrate the tide gauge.", userWords: "Calibrate the tide gauge." },
      status: "idle",
    });
    // Two turns are in its session; a third began at 45 minutes, by the
    // supervisor's turn clock, and has written no session line yet.
    tasks.turns.setActivity("tidegauge", "running");
    const read = (runningTurnFrom: number | null) => {
      const record = tasks.get("tidegauge");
      if (!record) throw new Error("no record");
      return timeFrom(tasks, {
        record,
        events: tasks.timeline("tidegauge"),
        children: [],
        observations: [],
        turns: [
          { from: at(0), to: at(10) },
          { from: at(20), to: at(30) },
        ],
        runs: [],
        runningTurnFrom,
        now: at(60),
      });
    };
    expect(minutesOf(read(at(45)), "working")).toEqual([
      [0, 10],
      [20, 30],
      [45, 60],
    ]);
    expect(minutesOf(read(at(45)), "nothing-recorded")).toEqual([
      [10, 20],
      [30, 45],
    ]);
    // With no turn clock held here, nothing is added.
    expect(minutesOf(read(null), "nothing-recorded")).toEqual([
      [10, 20],
      [30, 60],
    ]);
    // Once the record says the turn ended, its session lines alone count.
    tasks.turns.setActivity("tidegauge", "idle");
    expect(minutesOf(read(at(45)), "working")).toEqual([
      [0, 10],
      [20, 30],
    ]);
  });

  it("ends a plan's limit at the crewmate's next turn when it starts before the reset", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "ebb",
      title: "Time the ebb",
      intent: { goal: "Time the ebb.", userWords: "Time the ebb." },
      status: "idle",
    });
    // A weekly limit stopped the turn at 10 minutes, giving its reset days on;
    // the next turn started at 25, as on another account.
    setClock(10);
    tasks.turns.recordTurnFailure("ebb", "You've hit your limit", {
      cutOff: { class: "no_headroom", resetsAt: at(3 * 24 * 60) },
    });
    const record = tasks.get("ebb");
    if (!record) throw new Error("no record");
    const time = timeFrom(tasks, {
      record,
      events: tasks.timeline("ebb"),
      children: [],
      observations: [],
      turns: [
        { from: at(0), to: at(10) },
        { from: at(25), to: at(40) },
      ],
      runs: [],
      runningTurnFrom: null,
      now: at(60),
    });
    expect(minutesOf(time, "waiting-in-line")).toEqual([[10, 25]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[40, 60]]);
  });

  it("ends Merging where the kept approval ended, and starts none for a queued approval", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "quay",
      title: "Mend the quay",
      intent: { goal: "Mend the quay.", userWords: "Mend the quay." },
      status: "idle",
    });
    setClock(10);
    const approval: MergeAuthorization = {
      version: 1,
      id: "approval-quay",
      generation: 1,
      issuer: "captain",
      at: at(10),
      card: { id: "merge-quay", offerId: "offer-1", actionId: "merge" },
      target: {
        repoId: "harbour-works",
        host: "github.com",
        owner: "example",
        name: "harbour-works",
        prNumber: 41,
        branch: "mend-quay",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
      proceedWithOpen: false,
      status: "standing",
      lineage: [],
    };
    tasks.delivery.recordPermissionRecords("quay", { mergeAuthorization: approval });
    tasks.note("quay", "Merge approved", {
      news: true,
      data: { mergeAuthorization: approval.id, generation: 1 },
    });
    // The approval was superseded at 20 minutes; nothing merged.
    setClock(20);
    tasks.delivery.recordPermissionRecords("quay", {
      mergeAuthorization: { ...approval, status: "superseded", endedAt: at(20) },
    });
    // An approval of another pull request that waits its turn starts no Merging.
    setClock(25);
    tasks.note("quay", "Merge approved; it goes ahead after the one before it", {
      news: true,
      data: { mergeAuthorization: "approval-quay-2", queued: true },
    });
    const record = tasks.get("quay");
    if (!record) throw new Error("no record");
    const time = timeFrom(tasks, {
      record,
      events: tasks.timeline("quay"),
      children: [],
      observations: [],
      turns: [],
      runs: [],
      runningTurnFrom: null,
      now: at(40),
    });
    expect(minutesOf(time, "merging")).toEqual([[10, 20]]);
  });

  it("records nothing for a plan's limit that gave no reset, and reads a closed task's runs as gone", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "tide",
      title: "Read the tide table",
      intent: { goal: "Read the tide table.", userWords: "Read the tide table." },
      status: "idle",
    });
    setClock(10);
    tasks.turns.recordTurnFailure("tide", "You've hit your limit", {
      cutOff: { class: "no_headroom" },
    });
    setClock(20);
    tasks.close("tide", { status: "done", reason: "answered", actor: "captain", text: "answered" });
    const record = tasks.get("tide");
    if (!record) throw new Error("no record");
    const time = timeFrom(tasks, {
      record,
      events: tasks.timeline("tide"),
      children: [],
      observations: [],
      turns: [],
      runs: [
        {
          id: "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
          taskId: "tide",
          demand: { cpu: 1, memoryBytes: 1024 ** 3 },
          state: "waiting",
          ahead: 0,
          ageMs: 5 * MIN,
        },
      ],
      runningTurnFrom: null,
      now: at(30),
    });
    expect(minutesOf(time, "waiting-in-line")).toEqual([]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[0, 20]]);
  });

  // The plan for outside request #457, part heavy-runs-kept: a run that ended
  // is kept on its task as timeline evidence, never an Activity row, and the
  // read takes it into Checks while it ran and Waiting in line while it waited.
  it("reads a heavy run kept after it ended, once, though its line answered it twice, and never as Activity", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "soundings",
      title: "Take the soundings",
      intent: { goal: "Take the soundings.", userWords: "Take the soundings for me." },
      status: "idle",
    });
    const run = {
      id: "5d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
      computer: "mac-mini",
      how: "released" as const,
      demand: { cpu: 2, memoryBytes: 2 * 1024 ** 3 },
      peakBytes: 900 * 1024 ** 2,
      readings: 450,
      joined: at(10),
      admitted: at(25),
      ended: at(40),
    };
    setClock(41);
    expect(tasks.keepLoadRuns([{ taskId: "soundings", run }])).toEqual([run.id]);
    // The same run answered again, as after a restart before its line heard it was kept.
    setClock(43);
    expect(tasks.keepLoadRuns([{ taskId: "soundings", run }])).toEqual([run.id]);
    // A run for a task this record does not have is answered too, so its line stops sending it.
    expect(
      tasks.keepLoadRuns([
        { taskId: "elsewhere", run: { ...run, id: "6e3d2c1b-0a9f-4b8c-9d7e-6f5a4b3c2d1e" } },
      ]),
    ).toEqual(["6e3d2c1b-0a9f-4b8c-9d7e-6f5a4b3c2d1e"]);
    setClock(60);
    tasks.close("soundings", { status: "done", reason: "answered", actor: "crewmate" });
    const record = tasks.get("soundings");
    if (!record) throw new Error("no record");
    const events = tasks.timeline("soundings");
    expect(events.filter((event) => event.data?.heavyRun)).toHaveLength(1);
    const time = timeFrom(tasks, {
      record,
      events,
      children: [],
      observations: [],
      turns: [],
      runs: [],
      runningTurnFrom: null,
      now: at(90),
    });
    expect(minutesOf(time, "checks")).toEqual([[25, 40]]);
    expect(minutesOf(time, "waiting-in-line")).toEqual([[10, 25]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([
      [0, 10],
      [40, 60],
    ]);
    const activity = condenseActivity(events, (model) => model);
    // Neither a row nor a line folded under one.
    const kept = events.find((event) => event.data?.heavyRun);
    expect(JSON.stringify(activity)).not.toContain(kept?.text);
  });
});

// The approved plan for outside request #1840, "Full split: every clock says
// why, with two more rows": the waits before a start that
// startWaits.bounded.test.ts's steps do not write.
describe("a wait before a start, told apart by why", () => {
  const goal = (words: string) => ({ intent: { goal: words, userWords: words } });
  const readOf = (h: ReturnType<typeof world>, id: string, nowAt: number) => {
    const record = h.tasks.get(id);
    if (!record) throw new Error(`no task ${id}`);
    const events = h.tasks.timeline(id);
    const sources: TaskTimeSources = {
      record,
      events,
      children: h.tasks.graph.children(id),
      startHolds: startHoldsOf(h.tasks, record, events),
      observations: h.cardStore.observationsForTask(id),
      turns: [],
      runs: [],
      runningTurnFrom: null,
      now: at(nowAt),
    };
    return { split: taskTimeFrom(sources), unsplit: unsplitTimeFrom(sources) };
  };
  const waits = (time: TaskTime) => ({
    work: minutesOf(time, "waiting-on-work"),
    start: minutesOf(time, "waiting-for-start"),
    line: minutesOf(time, "waiting-in-line"),
  });

  it("ends a wait at the merge approval that let the start go ahead", () => {
    const h = world({
      repos: { get: () => ({ delivery: "queue-pr" as const }) },
    });
    h.db
      .prepare("INSERT INTO repos (id, name, path, delivery, added_at) VALUES (?, ?, ?, ?, ?)")
      .run("project", "meter", "/work/meter", "queue-pr", 1);
    h.setClock(0);
    seedTask(h.tasks, {
      id: "parser",
      title: "Parse dates",
      repoId: "project",
      ...goal("Parse dates."),
      status: "idle",
    });
    seedTask(h.tasks, {
      id: "export",
      title: "Export dates",
      repoId: "project",
      ...goal("Export dates."),
      status: "queued",
      blockedBy: ["parser"],
    });
    expect(waits(readOf(h, "export", 10).split)).toEqual({ work: [[0, 10]], start: [], line: [] });
    const approval = standingApproval({ at: at(20) });
    seedDelivery(h.tasks, "parser", {
      headSha: approval.approvedHead,
      mergeAuthorization: approval,
    });
    expect(waits(readOf(h, "export", 30).split)).toEqual({
      work: [[0, 20]],
      start: [],
      line: [[20, 30]],
    });
  });

  it("holds a task whose moment is a tag from its work's merge to the go that followed it", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "fix",
      title: "Fix the gauge",
      ...goal("Fix the gauge."),
      status: "idle",
    });
    seedTask(h.tasks, {
      id: "reply",
      title: "Tell the reporter",
      ...goal("Tell the reporter."),
      status: "queued",
      blockedBy: ["fix"],
      shape: { kind: "implement", side_effect: true, side_effect_moment: "tag" },
    });
    h.setClock(10);
    h.tasks.close("fix", { status: "done", reason: "merged", actor: "host" });
    // Merged, and no tag holds it yet: still waiting on that work.
    expect(waits(readOf(h, "reply", 30).split)).toEqual({ work: [[0, 30]], start: [], line: [] });
    h.setClock(40);
    h.tasks.starts.recordGo("reply", "firstmate", { text: "Start" }, false);
    h.setClock(45);
    h.start("reply");
    expect(waits(readOf(h, "reply", 60).split)).toEqual({
      work: [[0, 40]],
      start: [],
      line: [[40, 45]],
    });
  });

  it("waits on a part from when it came under the task, and on a review of it never", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "stream",
      title: "Chart the coast",
      ...goal("Chart the coast."),
      status: "queued",
      startPolicy: "on-request",
    });
    seedTask(h.tasks, {
      id: "bay",
      title: "Chart the bay",
      ...goal("Chart the bay."),
      status: "queued",
    });
    h.setClock(5);
    seedTask(h.tasks, {
      id: "look",
      title: "Review: Chart the coast",
      ...goal("Review the coast."),
      parentId: "stream",
      shape: { kind: "review" },
      status: "queued",
    });
    // A review does none of its work, so it still waits for Start.
    expect(waits(readOf(h, "stream", 10).split)).toEqual({ work: [], start: [[0, 10]], line: [] });
    h.setClock(20);
    h.tasks.setParent("bay", "stream", "firstmate");
    // From then its part does the work, and the wait already told stays told.
    expect(waits(readOf(h, "stream", 30).split)).toEqual({
      work: [[20, 30]],
      start: [[0, 20]],
      line: [],
    });
  });

  // A finished stretch keeps its reason: what a clock said before a start or
  // a drop, it says after.
  it("ends a wait for Start when a write with no line queued the task, before and after its start or drop", () => {
    const h = world();
    for (const id of ["started", "dropped", "again"]) {
      h.setClock(0);
      seedTask(h.tasks, {
        id,
        title: `Sound the ${id} channel`,
        ...goal("Sound the channel."),
        status: "queued",
        startPolicy: "on-request",
      });
    }
    h.setClock(10);
    for (const id of ["started", "dropped"]) h.tasks.starts.queueForStart(id);
    // As the app queued a start before it kept a line of it.
    h.db.prepare("DELETE FROM task_events WHERE json_extract(data_json, '$.startAsked') = 1").run();
    const queued = { work: [], start: [[0, 10]], line: [[10, 30]] };
    expect(waits(readOf(h, "started", 30).split)).toEqual(queued);
    expect(waits(readOf(h, "dropped", 30).split)).toEqual(queued);
    h.setClock(30);
    h.start("started");
    h.tasks.starts.keepOnRequest("started");
    h.tasks.close("dropped", { status: "dropped", reason: "cancelled", actor: "captain" });
    expect(waits(readOf(h, "started", 50).split)).toEqual(queued);
    expect(waits(readOf(h, "dropped", 50).split)).toEqual(queued);
    // A start that failed dates the row too, and the wait goes on to the claim.
    h.setClock(40);
    h.tasks.starts.returnStart("again", { kind: "failed", reason: "no account served it" });
    h.setClock(50);
    h.start("again");
    expect(waits(readOf(h, "again", 60).split)).toEqual({ work: [], start: [[0, 50]], line: [] });
  });

  // A claim writes a starting line of its own, which ends a wait the start's
  // asking had already ended (`claimForDispatch`).
  it("ends a wait for Start when a start after a failed one was asked for, not at its claim", () => {
    const h = world();
    const ids = ["behind", "placed", "older"];
    for (const id of ids) {
      h.setClock(0);
      seedTask(h.tasks, {
        id,
        title: `Survey the ${id} reef`,
        ...goal("Survey the reef."),
        status: "queued",
        startPolicy: "on-request",
      });
      h.setClock(5);
      h.tasks.starts.claimForDispatch(id);
      h.setClock(8);
      h.tasks.starts.returnStart(id, { kind: "failed", reason: "no account served it" });
      h.setClock(20);
      if (id === "placed") h.tasks.placement.waitForPlacement(id, false);
      else h.tasks.starts.queueForStart(id);
    }
    // As the app queued a start before it kept a line of it.
    h.db
      .prepare(
        "DELETE FROM task_events WHERE task_id = 'older' AND json_extract(data_json, '$.startAsked') = 1",
      )
      .run();
    const asked = [
      [0, 5],
      [8, 20],
    ];
    for (const id of ids) expect(waits(readOf(h, id, 30).split).start, id).toEqual(asked);
    h.setClock(40);
    for (const id of ids) h.tasks.starts.claimForDispatch(id);
    for (const id of ids)
      expect(waits(readOf(h, id, 50).split), id).toEqual({
        work: [],
        start: asked,
        line: [
          [5, 8],
          [20, 40],
        ],
      });
    // Failing again dates the row anew, and what the clock said stays.
    h.setClock(45);
    for (const id of ["behind", "placed"]) {
      h.tasks.starts.returnStart(id, { kind: "failed", reason: "no account served it" });
      expect(waits(readOf(h, id, 60).split).start, id).toEqual([...asked, [45, 60]]);
    }
    const shown = condenseActivity(h.tasks.timeline("behind"), (model) => model);
    const kept = h.tasks.timeline("behind").find((event) => event.data?.startAsked);
    expect(kept).toBeDefined();
    expect(JSON.stringify(shown)).not.toContain(`"id":${JSON.stringify(kept?.id)}`);
  });

  it("claims no wait for Start that a line shows had ended at a time nobody kept", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "buoy",
      title: "Moor the buoy",
      ...goal("Moor the buoy."),
      status: "queued",
      startPolicy: "on-request",
    });
    h.setClock(10);
    h.tasks.starts.queueForStart("buoy");
    // As the app queued a start before it kept a line of it.
    h.db.prepare("DELETE FROM task_events WHERE json_extract(data_json, '$.startAsked') = 1").run();
    h.setClock(20);
    h.tasks.updateFields("buoy", { startPolicy: "on-request" }, "captain");
    expect(waits(readOf(h, "buoy", 30).split)).toEqual({
      work: [],
      start: [[20, 30]],
      line: [[0, 20]],
    });
  });

  it("claims no wait for Start where a task filed before kept no policy and none of its lines tells", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "old",
      title: "Mend the buoy",
      ...goal("Mend the buoy."),
      status: "queued",
    });
    seedTask(h.tasks, {
      id: "asked",
      title: "Paint the buoy",
      ...goal("Paint the buoy."),
      status: "queued",
      startPolicy: "on-request",
    });
    // As the app wrote a created line before it kept the policy.
    h.db
      .prepare(
        "UPDATE task_events SET data_json = json_remove(data_json, '$.startPolicy') WHERE kind = 'created'",
      )
      .run();
    expect(waits(readOf(h, "old", 10).split)).toEqual({ work: [], start: [], line: [[0, 10]] });
    // One still on request, or whose first later line moved it off, was filed so.
    expect(waits(readOf(h, "asked", 10).split)).toEqual({ work: [], start: [[0, 10]], line: [] });
    h.setClock(15);
    h.tasks.updateFields("asked", { startPolicy: "when-ready" }, "captain");
    expect(waits(readOf(h, "asked", 20).split)).toEqual({
      work: [],
      start: [[0, 15]],
      line: [[15, 20]],
    });
  });

  it("claims no wait for Start before a hand-off, or an edit that only repeats the policy, that kept none", () => {
    const h = world();
    h.setClock(0);
    for (const id of ["handed", "edited"])
      seedTask(h.tasks, {
        id,
        title: `Log the ${id} tide`,
        ...goal("Log the tide."),
        status: "queued",
        shape: { kind: "unclear", ...(id === "handed" ? { doer: "firstmate" as const } : {}) },
      });
    h.setClock(10);
    expect(h.tasks.starts.handToFirstmate("handed", "captain")).toBe(true);
    h.tasks.updateFields("edited", { startPolicy: "on-request" }, "captain");
    // As the app wrote these lines before it kept the policy and its move.
    h.db
      .prepare(
        "UPDATE task_events SET data_json = json_remove(data_json, '$.startPolicy', '$.startPolicyChanged') WHERE kind = 'created' OR json_type(data_json, '$.startPolicyChanged') IS NOT NULL",
      )
      .run();
    expect(waits(readOf(h, "handed", 20).split)).toEqual({ work: [], start: [], line: [[0, 20]] });
    expect(waits(readOf(h, "edited", 20).split)).toEqual({
      work: [],
      start: [[10, 20]],
      line: [[0, 10]],
    });
  });

  it("puts a step in no lane of its wait when its card's showing was not kept", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "office",
      title: "Plan the chart",
      ...goal("Plan the chart."),
      status: "completed",
    });
    h.tasks.delivery.declareRequiredActions(
      "office",
      {
        cardId: "card-sign",
        offerId: "offer-sign",
        actions: [
          {
            id: "sign",
            target: "the harbour office",
            title: "Sign the chart",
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
    const step = h.tasks.listOpen().find((task) => task.delivery?.captainAction);
    if (!step) throw new Error("the step was not filed");
    h.setClock(5);
    h.cards.presentRequiredAction(step.id);
    const shown = readOf(h, step.id, 20).split;
    expect(minutesOf(shown, "waiting-on-you")).toEqual([[5, 20]]);
    h.db.prepare("DELETE FROM card_observations WHERE task_id = ?").run(step.id);
    const lost = readOf(h, step.id, 20).split;
    expect(minutesOf(lost, "waiting-on-you")).toEqual([]);
    expect(minutesOf(lost, "nothing-recorded")).toEqual([[0, 20]]);
  });

  // "Send the split as a new optional field beside today's lanes": a window or
  // phone from before the split refuses a clock with a lane it does not know.
  it("still sends an older view the clock it draws, with the whole wait in line", () => {
    const h = world();
    h.setClock(0);
    seedTask(h.tasks, {
      id: "pier",
      title: "Survey the pier",
      ...goal("Survey the pier."),
      status: "queued",
    });
    seedTask(h.tasks, {
      id: "chart",
      title: "Chart the pier",
      ...goal("Chart the pier."),
      status: "queued",
      startPolicy: "on-request",
      blockedBy: ["pier"],
    });
    const { split, unsplit } = readOf(h, "chart", 25);
    // The lanes as the app published them before the split, typed from its last contract.
    const older = z.strictObject({
      from: z.number(),
      to: z.number(),
      open: z.boolean(),
      lanes: z.array(
        taskTimeLaneSchema.extend({
          lane: z.enum([
            "working",
            "checks",
            "review",
            "waiting-on-you",
            "waiting-in-line",
            "merging",
            "nothing-recorded",
          ]),
        }),
      ),
    });
    expect(older.safeParse(split).success).toBe(false);
    const read = older.parse(unsplit);
    expect(read.lanes.map((each) => each.lane)).toEqual([...UNSPLIT_TIME_LANES]);
    expect(read.lanes.find((each) => each.lane === "waiting-in-line")?.totalMs).toBe(25 * MIN);
    expect(waits(split)).toEqual({ work: [[0, 25]], start: [[0, 25]], line: [] });
  });
});
