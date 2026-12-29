import type { BatchChange, BatchesView, BatchRecord } from "@shared/batches";
import { REPAIR_ASSESSMENT_SOURCE } from "@shared/checkRepair";
import type { FmEvent } from "@shared/events";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import { readCatalog } from "@shared/reads";
import type { RepoView } from "@shared/repos";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { type TaskProtocolFixture, taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import type { MergeAuthorization } from "../storage/taskRecords";
import { batchesView } from "./view";
import { batchTaskSources } from "./viewSources";

// Intent: INF-17245, the goal that a task change moving nothing the open Batches panel shows no
// longer has the home build its answer again. The rule: a task change that moves the answer always
// tells a held answer to ask again. Every place the record names a task is met with every kind of
// task change the answer could read, each made by the real task service, told by the real task
// protocol and shown by the real view.

const NOW = 50_000_000;
const sha = (digit: string) => digit.repeat(40);
const change = (taskId: string, digit: string, more: Partial<BatchChange> = {}): BatchChange => ({
  taskId,
  branch: `inf/${taskId}`,
  head: sha(digit),
  title: `fix(chart): the change of ${taskId}`,
  body: "",
  at: NOW - 120_000,
  ...more,
});
const member = change("in-batch", "1");
const fix = change("fix", "2");

/** One task in every place the record can name one, by where it stands. */
const RECORD: BatchRecord = {
  line: [change("in-line", "3"), change("behind", "4", { after: "ahead" }), change("rebuild", "5")],
  open: {
    branch: "infinitary-batch/7c41",
    base: sha("0"),
    head: sha("a"),
    since: NOW - 3_000_000,
    number: 31,
    members: [{ ...member, commit: sha("b") }],
    waits: [{ taskId: member.taskId, since: NOW - 60_000 }],
    hold: { reason: "checks", head: sha("a"), checks: ["lint"], at: NOW - 240_000 },
    holds: 1,
    repair: "repair",
  } as BatchRecord["open"],
  receipts: [],
  leftOut: [{ taskId: "left-out", head: sha("6"), reason: "it no longer combines", at: NOW }],
  repairSet: {
    held: [sha("a")],
    members: [{ taskId: member.taskId, head: member.head }],
    sentBack: [],
    fixes: [
      { taskId: "repair" },
      {
        taskId: fix.taskId,
        trial: {
          task: fix.taskId,
          version: fix.head,
          head: sha("c"),
          base: sha("0"),
          members: [
            { ...member, commit: sha("b") },
            { ...fix, commit: sha("c") },
          ],
          at: NOW - 60_000,
        },
      },
    ],
  },
  rebuilds: [
    {
      taskId: "rebuild",
      head: sha("5"),
      on: sha("d"),
      branch: "infinitary-batch/6b30",
      members: [{ taskId: "merged", head: sha("7") }],
      at: NOW - 60_000,
      merged: true,
    },
  ],
  finished: [
    {
      number: 30,
      formed: NOW - 9_000_000,
      ended: NOW - 6_000_000,
      outcome: "merged",
      members: [{ taskId: "merged", title: "fix(chart): a merged change" }],
      holds: 0,
    },
  ],
};
const REPO: RepoView = {
  id: "r1",
  name: "meter",
  path: "/projects/meter",
  setupKind: "clone",
  kind: "project",
  origin: "https://github.com/acme/meter.git",
  host: { kind: "github", name: "github.com" },
  delivery: "queue-pr",
  autonomy: false,
  rigor: "standard",
  runsOn: AUTOMATIC_COMPUTER,
  batch: RECORD,
};
const PLACES = [
  "in-line",
  "behind",
  "ahead",
  "practiced-ahead",
  "rebuild",
  "in-batch",
  "left-out",
  "repair",
  "fix",
  "merged",
  "named-nowhere",
] as const;

function world() {
  const f = taskProtocolFixture();
  for (const id of PLACES)
    f.tasks.create({ id, title: `The work of ${id}`, prompt: "Draw the chart", repoId: "r1" });
  const view = (): BatchesView =>
    batchesView({
      repos: [REPO],
      projectOf: () => "project-acme",
      place: () => "GitHub",
      reading: () => undefined,
      practice: () => ({
        onto: sha("a"),
        held: true,
        entries: [
          { taskId: "in-line", head: sha("3"), state: "waiting-repair", ahead: "practiced-ahead" },
        ],
      }),
      ...batchTaskSources(f.tasks),
      now: NOW,
    });
  return { f, view };
}

const approval = (head: string, more: Partial<MergeAuthorization> = {}): MergeAuthorization =>
  ({
    version: 1,
    id: "approval",
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: "merge-card", offerId: "offer", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "acme",
      name: "meter",
      branch: "inf/chart",
      delivery: "queue-pr",
      method: "squash",
    },
    approvedHead: head,
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
    ...more,
  }) as MergeAuthorization;

type Step = (f: TaskProtocolFixture, id: string) => void;
const approve =
  (more: Partial<MergeAuthorization>, head = sha("e")): Step =>
  (f, id) => {
    seedDelivery(f.tasks, id, { mergeAuthorization: approval(head, more) });
    f.tasks.note(id, "The merge approval changed.", { news: false });
  };
const child =
  (name: string, kind_source: string): Step =>
  (f, id) => {
    f.tasks.create({
      id: `${name}-of-${id}`,
      title: `The ${name} of ${id}`,
      prompt: "Read the change",
      repoId: "r1",
      parentId: id,
      status: "active",
      shape: { kind: "review", kind_source },
      actor: "host",
    });
    // Its builder is told of an assessment as it starts (src/core/orchestrator/reviews.ts).
    if (kind_source === REPAIR_ASSESSMENT_SOURCE)
      f.tasks.note(id, "An independent assessment of the repair started.", { news: true });
  };
const review = child("review", "host:review");
const assessment = child("assessment", REPAIR_ASSESSMENT_SOURCE);
const ofChild =
  (name: string, step: Step): Step =>
  (f, id) =>
    step(f, `${name}-of-${id}`);
const retitle: Step = (f, id) => {
  f.tasks.updateFields(id, { title: `Another title for ${id}` }, "firstmate");
};
const close: Step = (f, id) =>
  f.tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" });
const note: Step = (f, id) => f.tasks.noteProgress(id, "Read the chart's legend.");

const STANDS: Record<string, Step[]> = {
  "with nothing more": [],
  "with a review open": [review],
  "with an assessment open": [assessment],
  "with its approval kept": [approve({})],
};
const CHANGES: Record<string, Step> = {
  "a line on its timeline": note,
  "a new title": retitle,
  "another project": (f, id) =>
    void f.tasks.moveToProject(id, f.tasks.projects.scratch().id, "firstmate"),
  "an approval": approve({}, sha("f")),
  "an approval waiting on checks": approve({
    waiting: { on: "checks", head: sha("e"), at: 1 } as unknown as MergeAuthorization["waiting"],
  }),
  "an approval waiting in line": approve({
    waiting: { on: "queue", head: sha("e"), at: 1 } as unknown as MergeAuthorization["waiting"],
  }),
  "an approval ended": approve({ status: "revoked" }),
  "a review opening": review,
  "an assessment opening": assessment,
  "its review closing": ofChild("review", close),
  "its review's new title": ofChild("review", retitle),
  "its assessment closing": ofChild("assessment", close),
  "its close": close,
};

const asksAgain = (event: FmEvent, held: BatchesView) =>
  readCatalog["batches.list"].invalidate.events?.(event, {}, held) === true;

describe("a task change and the Batches panel's answer", () => {
  it("asks for the answer again whenever the change moved it, wherever the record names the task", () => {
    const missed: string[] = [];
    let moved = 0;
    for (const place of PLACES)
      for (const [stand, before] of Object.entries(STANDS))
        for (const [name, step] of Object.entries(CHANGES)) {
          const { f, view } = world();
          for (const earlier of before) earlier(f, place);
          const held = view();
          f.events.length = 0;
          try {
            step(f, place);
          } catch {
            // The task service refuses this change from this state, such as a review closing that never opened.
            continue;
          } finally {
            f.protocol.dispose();
          }
          if (JSON.stringify(view()) === JSON.stringify(held)) continue;
          moved += 1;
          if (!f.events.some((event) => asksAgain(event, held)))
            missed.push(`${place}, ${stand}: ${name}`);
        }
    expect(missed).toEqual([]);
    // The panel names a left-out change and a repair by their tasks, so their titles at least moved it.
    expect(moved).toBeGreaterThanOrEqual(2 * Object.keys(STANDS).length);
  });

  it("asks for nothing at a line on the timeline of a change in line, in the open batch or merged", () => {
    const { f, view } = world();
    const held = view();
    f.events.length = 0;
    for (const place of ["in-line", "in-batch", "merged", "named-nowhere"]) note(f, place);
    expect(f.events.filter((event) => event.type === "task_changed")).toHaveLength(4);
    expect(f.events.filter((event) => asksAgain(event, held))).toEqual([]);
    f.protocol.dispose();
  });
});
