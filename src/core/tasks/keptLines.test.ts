import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { retireClosedCopy } from "../computers/copyClose";
import { grownFromRecord } from "../orchestrator/reviewHistory";
import { stoppedCall } from "../policy/actionGateService";
import type { AppDatabase } from "../storage/db";
import { savedWorkPage } from "../storage/savedWork";
import { keptRefFor } from "../workspace/workspaceRefs";
import { seedTask } from "./seedTask";
import { startHoldsOf } from "./startWaits";
import { closeLineOf } from "./taskCloses";
import { TaskService } from "./taskService";
import { taskTimeRecords } from "./taskTimeRead";
import { TIMELINE_CAP } from "./timelineCompaction";

/**
 * The captain's ask of Dec 25, 2026, after a line the app writes once was
 * folded and read as never written (#1784): "check other hasNoteWith guards
 * for the same fault". These are the facts read back from a task's history
 * rather than looked for before a write. Each is written by its own owner on
 * a task whose reports alone hold its history past the cap, then followed by
 * more ordinary lines than the cap, and read as the app reads it.
 */

const TASK = "t-nightly";
const RETRY = "t-nightly-retry";
const PART = "t-nightly-part";
const SHA = "a".repeat(40);

const opened: AppDatabase[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

type Long = { db: AppDatabase; tasks: TaskService; now: () => number };

function longTask(status: "idle" | "queued" = "idle"): Long {
  const db = freshDatabase();
  opened.push(db);
  let clock = 1_798_000_000_000;
  const now = () => (clock += 1);
  const tasks = new TaskService({ db, strict: true, now });
  seedTask(tasks, { id: TASK, title: "Watch the nightly build", status });
  for (let pass = 1; pass <= TIMELINE_CAP + 1; pass += 1)
    tasks.turns.recordReport(TASK, { text: `Pass ${pass} of the nightly build is green.` });
  return { db, tasks, now };
}

const verdict = (key: string, run: boolean) =>
  ({
    tool: "Bash",
    key,
    run,
    step: run ? ("consent" as const) : ("ask" as const),
    mode: "ask" as const,
    ...(run ? {} : { input: "npm publish" }),
  }) as const;

type Fact = {
  name: string;
  status?: "queued";
  write: (long: Long) => unknown;
  read: (long: Long) => unknown;
  expected: unknown;
};

const FACTS: Fact[] = [
  {
    name: "where a closed task's unmerged work was saved",
    write: ({ tasks }) => {
      tasks.close(TASK, { status: "dropped", reason: "discarded", actor: "captain" });
      return retireClosedCopy(tasks, TASK, async () => ({
        outcome: "removed",
        kept: { ref: keptRefFor(TASK), sha: SHA, dirty: false, unlandedCommits: 2 },
      }));
    },
    read: ({ db }) => savedWorkPage(db, 0, 10).saves,
    expected: [{ repoId: null, ref: `refs/infinitary/kept/${TASK}`, sha: SHA }],
  },
  {
    name: "that it closed, and how",
    write: ({ tasks }) =>
      tasks.close(TASK, {
        status: "done",
        reason: "answered",
        actor: "captain",
        data: { closingSentence: "The nightly build is green again." },
      }),
    read: ({ tasks }) => {
      const record = tasks.get(TASK);
      const line = record && closeLineOf(tasks.timeline(TASK), record);
      return [tasks.closedSince(TASK, 1), line?.actor, line?.data?.closingSentence];
    },
    expected: [true, "captain", "The nightly build is green again."],
  },
  {
    name: "a stopped call",
    write: ({ tasks }) => tasks.noteActionVerdict(TASK, verdict("k-publish", false), "Stopped."),
    read: ({ tasks }) => stoppedCall(tasks.timeline(TASK), "k-publish"),
    expected: { ...verdict("k-publish", false) },
  },
  {
    name: "the go its first start rests on",
    status: "queued",
    write: ({ tasks }) => tasks.starts.recordGo(TASK, "captain", { text: "You started it." }, true),
    read: ({ tasks }) => tasks.starts.hadGo(TASK),
    expected: true,
  },
  {
    name: "the move to a stronger model, from both sides",
    write: ({ tasks }) => {
      seedTask(tasks, { id: RETRY, title: "Watch the nightly build again", status: "idle" });
      const [from, to] = [tasks.get(TASK), tasks.get(RETRY)];
      if (!from || !to) throw new Error("the two attempts were not seeded");
      tasks.turns.recordEscalation({ from, to, attempt: 2, tier: "high" });
    },
    read: ({ tasks }) => [
      tasks.graph.escalatedTo(TASK),
      tasks.graph.replacementOf(TASK) === tasks.get(RETRY)?.key,
    ],
    expected: [[RETRY], true],
  },
  {
    name: "a report a failed turn kept",
    write: ({ tasks }) => tasks.turns.holdReport(TASK, { text: "The flaky step is found." }),
    read: ({ tasks }) => tasks.turns.keptReport(TASK)?.text,
    expected: "The flaky step is found.",
  },
  {
    name: "a fold its crewmate was not told of",
    write: ({ tasks }) => tasks.turns.holdFold(TASK, "conversation-7"),
    read: ({ tasks }) => tasks.turns.untoldFold(TASK),
    expected: "conversation-7",
  },
  {
    name: "that its crewmate was told of the fold",
    write: ({ tasks }) => {
      tasks.turns.holdFold(TASK, "conversation-7");
      tasks.turns.foldTold(TASK, "conversation-7");
    },
    read: ({ tasks }) => tasks.turns.untoldFold(TASK),
    expected: undefined,
  },
  {
    name: "its newest failed turn",
    write: ({ tasks }) => {
      tasks.turns.recordTurnFailure(TASK, "The provider was busy.");
      tasks.turns.recordTurnFailure(TASK, "The allowance is spent.");
    },
    read: ({ tasks }) => [tasks.turns.lastFailure(TASK)?.error, typeof tasks.lastFailureAt(TASK)],
    expected: ["The allowance is spent.", "number"],
  },
  {
    name: "a policy edit its crewmate was not told of",
    write: ({ tasks }) => tasks.updateFields(TASK, { policies: { autonomy: true } }, "firstmate"),
    read: ({ tasks }) => tasks.latestWithObject(TASK, "note", "changes.policies")?.data?.changes,
    expected: { policies: { autonomy: true } },
  },
  {
    name: "how large the change was at its first reviewed round",
    write: ({ tasks }) =>
      tasks.delivery.recordChangeEvidence(
        TASK,
        { headSha: SHA, reviewVerdict: "findings", reviewSha: SHA },
        {
          kind: "review",
          text: "The first round has findings.",
          data: { reviewTaskId: PART, reviewLines: { added: 10, deleted: 2 } },
        },
      ),
    read: ({ tasks }) => grownFromRecord(tasks, TASK, { added: 40, deleted: 2 }),
    expected: { added: 10, deleted: 2 },
  },
  {
    name: "a container its parts closed, which a new part opens",
    write: ({ tasks }) =>
      tasks.close(TASK, {
        status: "done",
        reason: "finished",
        actor: "host",
        data: { container: true },
      }),
    read: ({ tasks }) => {
      tasks.create({
        id: PART,
        title: "Watch it on Windows",
        prompt: "p",
        repoId: null,
        parentId: TASK,
      });
      return tasks.get(TASK)?.status;
    },
    expected: "open",
  },
  {
    name: "that the first mate set the internal step mark after the host did",
    status: "queued",
    write: ({ tasks }) => {
      tasks.capture.saveOrigin(TASK, { kind: "automation", ruleId: "nightly-sweep" }, true);
      tasks.updateFields(TASK, { internalStep: true }, "firstmate");
    },
    read: ({ tasks }) => tasks.capture.hostMarked(TASK),
    expected: false,
  },
  {
    name: "when a merge approval began to wait",
    write: ({ tasks }) =>
      tasks.note(TASK, "Merge approved", {
        news: true,
        data: { mergeAuthorization: "approval-7", generation: 1 },
      }),
    read: ({ tasks, now }) => {
      const record = tasks.get(TASK);
      if (!record) return undefined;
      const events = tasks.timeline(TASK);
      const spans = taskTimeRecords({
        record,
        events,
        startHolds: startHoldsOf(tasks, record, events),
        children: [],
        observations: [],
        turns: [],
        runs: [],
        runningTurnFrom: null,
        now: now(),
      });
      return spans.filter((span) => span.record === "merge-approval").length;
    },
    expected: 1,
  },
  {
    name: "when the first mate set its hold",
    write: ({ tasks, now }) =>
      tasks.turns.hold(TASK, { until: now() + 86_400_000, reason: "an outside review" }),
    read: ({ tasks }) => {
      const record = tasks.get(TASK);
      return typeof (record && tasks.turns.holdSetAt(record));
    },
    expected: "number",
  },
];

describe("a fact read back from a history past the compaction cap", () => {
  it.each(FACTS)("still finds $name", async (fact) => {
    const long = longTask(fact.status);
    await fact.write(long);
    for (let line = 0; line <= TIMELINE_CAP; line += 1)
      long.tasks.noteProgress(TASK, `Read the build log again, part ${line}.`);
    expect(fact.read(long)).toEqual(fact.expected);
  });

  it("reads a call that ran since it was stopped as no longer stopped", () => {
    const { tasks } = longTask();
    tasks.noteActionVerdict(TASK, verdict("k-publish", false), "Stopped.");
    tasks.noteActionVerdict(TASK, verdict("k-publish", true), "Ran on a yes.");
    for (let line = 0; line <= TIMELINE_CAP; line += 1)
      tasks.noteProgress(TASK, `Read the build log again, part ${line}.`);
    expect(stoppedCall(tasks.timeline(TASK), "k-publish")).toBeUndefined();
  });

  // A record written before these lines were kept: its close folded, and only
  // the policy snapshot a close takes says that there was one.
  it("tells that a task closed though an earlier version folded the line, and only since then", () => {
    const { db, tasks, now } = longTask();
    const before = now();
    tasks.close(TASK, {
      status: "done",
      reason: "finished",
      actor: "host",
      data: { container: true },
    });
    tasks.create({
      id: PART,
      title: "Watch it on Windows",
      prompt: "p",
      repoId: null,
      parentId: TASK,
    });
    expect(tasks.get(TASK)?.status).toBe("open");
    for (let line = 0; line <= 1; line += 1)
      tasks.noteProgress(TASK, `Read the build log again, part ${line}.`);
    db.prepare("DELETE FROM task_events WHERE task_id = ? AND kind = 'status'").run(TASK);
    expect(tasks.closedSince(TASK, before)).toBe(true);
    expect(tasks.closedSince(TASK, now())).toBe(false);
  });
});
