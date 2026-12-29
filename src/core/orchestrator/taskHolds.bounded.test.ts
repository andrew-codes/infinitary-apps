import { HOLDS } from "@shared/holds";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { taskHolds } from "../tasks/taskHolds";
import { queryTasks } from "../tasks/taskQuery";
import { graphFor, viewOf } from "../tasks/taskView";
import { seedProject } from "../workspace/seedProject";
import { gateOwnerWords } from "./gateOwner";
import { gateHoldWords } from "./settleService";
import { fixture } from "./standingWork.fixture";
import { FIRST_LOOK_MS } from "./standstill";

/**
 * The rule (INF-15889's plan, part refusal-ways, and INF-16161): for every
 * live task and every gate it can carry, the owner a close refusal names is
 * the one that really ends the wait - the captain for a parked decision or
 * a crewmate's wait on them, the app for a time, an outside event its rule
 * watches, an app update, a running job's check-back or an allowance reset
 * on open work, and no one for an allowance reset on started work, since
 * only open work's start sweep ends one (docs/task-graph.md, "Gates on
 * active rows").
 * The approved hold-owner plan extends this to readiness, explicit Start,
 * crew status, next move and merge. A matching check-back holds close but
 * never merge; a card waiting for that merge never holds it either.
 * Bound: two live statuses, thirteen gate shapes and both captain-wait states.
 */

const UNTIL = Date.UTC(2026, 11, 20, 23, 0);

type Shape = {
  name: string;
  gate: TaskGate | null;
  checkBack?: true;
  ends: "captain" | "app" | "allowance" | "none";
};

/** Each gate as the writer named beside it sets it. */
const SHAPES: Shape[] = [
  { name: "no gate", gate: null, ends: "none" },
  // `IdleLadder.syncCaptainGate` and a parked decision.
  { name: "a parked decision", gate: { kind: "captain", ref: "card-meter-park" }, ends: "captain" },
  { name: "an unnamed captain gate", gate: { kind: "captain" }, ends: "captain" },
  { name: "the merge story", gate: { kind: "captain", ref: "card-meter-story" }, ends: "captain" },
  {
    name: "a later continuation",
    gate: { kind: "at-time", until: UNTIL + 3600000 },
    checkBack: true,
    ends: "app",
  },
  {
    name: "a picture-capable model",
    gate: { kind: "quota-reset", ref: "bucket:high", cause: "pictures" },
    ends: "allowance",
  },
  // `TaskService.turns.hold` on started work, `start_after` at_time on open work.
  {
    name: "a timed hold",
    gate: { kind: "at-time", until: UNTIL, reason: "the nightly run" },
    ends: "app",
  },
  // `HoldRules.watchStart`, a wait with no time that its rule's event ends.
  {
    name: "an outside event",
    gate: { kind: "at-time", reason: "the deploy run", ref: "rule-deploy-run" },
    ends: "app",
  },
  // `HoldRules` through `TaskService.turns.hold`, a hold an app update ends sooner.
  {
    name: "an app update",
    gate: { kind: "at-time", until: UNTIL, update: { device: "mac-studio", version: "0.8.21" } },
    ends: "app",
  },
  // A report's check-back on a running job.
  { name: "a check-back", gate: { kind: "at-time", until: UNTIL }, checkBack: true, ends: "app" },
  // `reasoningWaitGate`, a level's allowance.
  {
    name: "a level's allowance",
    gate: { kind: "quota-reset", ref: "bucket:high" },
    ends: "allowance",
  },
  // A level with no model placed (`ReasoningHolds.holdForReasoning`).
  {
    name: "an empty level",
    gate: { kind: "quota-reset", ref: "bucket:premium", cause: "empty" },
    ends: "allowance",
  },
  // `start_after` when_quota_resets naming a provider.
  {
    name: "a provider's allowance",
    gate: { kind: "quota-reset", ref: "openai-codex" },
    ends: "allowance",
  },
];

const STATUSES = ["open", "active"] as const;

type Case = { status: (typeof STATUSES)[number]; shape: Shape; captainWait: boolean };

function everyCase(): Case[] {
  return STATUSES.flatMap((status) =>
    SHAPES.flatMap((shape) => [false, true].map((captainWait) => ({ status, shape, captainWait }))),
  );
}

/** The owner the rule names, worked out from the case. */
function expectedOwner({ status, shape, captainWait }: Case): "captain" | "other" | undefined {
  if (captainWait || shape.ends === "captain") return "captain";
  if (shape.ends === "app") return "other";
  if (shape.ends === "allowance") return status === "open" ? "other" : undefined;
  return undefined;
}

function recordOf({
  status,
  shape,
  captainWait,
}: Case): Pick<TaskRecord, "gate" | "status" | "delivery"> {
  return {
    status,
    gate: shape.gate,
    delivery: {
      mode: "direct-pr",
      ...(shape.checkBack
        ? { checkBack: { at: UNTIL - 3_600_000, until: UNTIL, waitingFor: "the nightly build" } }
        : {}),
      ...(captainWait
        ? { captainWait: { at: UNTIL - 7_200_000, reason: "which meter vendor to keep" } }
        : {}),
    },
  };
}

function registered(action: Parameters<typeof taskHolds>[1], result: ReturnType<typeof taskHolds>) {
  for (const hold of result.holds) {
    expect(HOLDS[hold.kind].appliesWhen, hold.reason).toContain(action);
    expect(HOLDS[hold.kind].endedBy, hold.reason).toContain(hold.endedBy);
  }
  return result;
}

fakeCrewTimersEachTest();

describe("the task hold owner across readers", () => {
  it("names each live gate, leaves started work free of allowance gates and passes the calls it offers", () => {
    const { tasks, supervisor } = setup(fakeCrewmate());
    const cases = everyCase();
    expect(cases).toHaveLength(52);
    const passed = new Set(["card-meter-story"]);
    for (const [index, c] of cases.entries()) {
      const { status, shape, captainWait } = c;
      const id = `meter-${index}`;
      const label = `${status}, ${shape.name}, captain wait ${captainWait}`;
      const open = status === "open";
      seedTask(tasks, { id, title: "Check the meter reading", status: open ? "queued" : "idle" });
      tasks.placement.setGate(id, shape.gate);
      seedDelivery(tasks, id, recordOf(c).delivery ?? {});
      const record = tasks.get(id);
      if (!record) throw new Error(label);
      const held =
        shape.ends === "app" || shape.ends === "captain" || (shape.ends === "allowance" && open);
      const merge = held && shape.name !== "a check-back" && shape.name !== "the merge story";
      expect(gateOwnerWords(record, () => true)?.owner, label).toBe(expectedOwner(c));
      expect(Boolean(gateHoldWords(record, passed)), label).toBe(merge);
      expect(tasks.graph.flagsOf(record).held, label).toBe(held);
      expect(
        tasks.graph.listReady().some((row) => row.id === id),
        label,
      ).toBe(open && !held);
      expect(
        Boolean(registered("move", taskHolds(record, "move", { onStack: () => true })).gate),
        label,
      ).toBe(held);
      const line = supervisor.facts.crewStatus(id)[0]?.gate;
      if (!open) expect(line, label).toBeUndefined();
      else if (!held) expect(line, label).toContain("Waiting for a computer to start it");
      else {
        expect(line, label).toBeDefined();
        expect(line, label).not.toContain("Waiting for a computer to start it");
      }
      const start = registered("start", taskHolds(record, "start"));
      expect(Boolean(start.gate), label).toBe(held);
      if (open) {
        expect(
          start.holds.flatMap((h) => h.calls),
          label,
        ).toEqual(held ? ["start_now"] : []);
        expect(supervisor.hostOps.startRefusal(record, "tool"), label).toBeUndefined();
      }
      for (const action of ["close", "merge"] as const) {
        const result = registered(action, taskHolds(record, action, { passed }));
        expect(result.holds.length, label).toBe(
          Number(captainWait) + Number(action === "merge" ? merge : held),
        );
        for (const hold of result.holds) {
          const decision = hold.reason === "captain-wait" || shape.ends === "captain";
          expect(hold.endedBy, label).toBe(decision ? "captain" : "outside");
          for (const call of hold.calls) {
            if (call === "steer_crewmate") {
              expect(tasks.turns.clearDeclaration(id), label).toBe(true);
            } else if (call === "override.waits" || call === "override.decisions") {
              tasks.delivery.recordPermissionRecords(id, {
                override: {
                  holds: [call === "override.waits" ? "waits" : "decisions"],
                  words: "Go ahead",
                  until: "task",
                  at: UNTIL,
                },
              });
            } else throw new Error(`Unexpected ${call} for ${action}`);
            const changed = tasks.get(id);
            if (!changed) throw new Error(label);
            tasks.placement.setGate(id, shape.gate);
            seedDelivery(tasks, id, { ...record.delivery, override: undefined });
            expect(
              taskHolds(changed, action, { passed }).holds.some(
                (next) => next.reason === hold.reason,
              ),
              `${label}, ${call}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  // Heartbeat's clock reads no hold: neither an old allowance gate nor a live timer keeps idle work off.
  it("lists idle work behind an old allowance gate and a live timer alike", () => {
    const f = fixture();
    for (const kind of ["quota-reset", "at-time"] as const) {
      seedTask(f.tasks, { id: kind, title: "Review the meter readings", status: "idle" });
      f.tasks.placement.setGate(
        kind,
        kind === "quota-reset"
          ? { kind, ref: "bucket:premium" }
          : { kind, until: f.now() + 2 * FIRST_LOOK_MS },
      );
    }
    f.at(FIRST_LOOK_MS);
    expect(f.read().rows.map((row) => row.id)).toEqual(["quota-reset", "at-time"]);
  });

  // A start waits for unfinished and dropped work except for an approved base on open
  // work or the captain's backlog Start. Only live work holds close and merge.
  it("agrees on the same dependency in the queue, backlog, next move and settlement", () => {
    const { tasks, supervisor, db } = setup(fakeCrewmate());
    seedProject(db, {
      id: "meter",
      name: "Meter",
      path: scratchDir("inf-hold-base-"),
      origin: "https://github.com/o/meter.git",
      delivery: "queue-pr",
    });
    for (const open of [true, false])
      for (const state of ["live", "approved", "done", "dropped"] as const) {
        const id = `export-${state}-${open}`;
        const base = `reading-${state}-${open}`;
        const branch = `inf/${base}`;
        seedTask(tasks, {
          id: base,
          title: "Fix the negative reading",
          status: "completed",
          repoId: "meter",
          worktreeDir: `/work/${base}`,
          branch,
        });
        seedTask(tasks, {
          id,
          title: "Export the readings",
          status: open ? "queued" : "idle",
          repoId: "meter",
          startPolicy: "when-ready",
        });
        tasks.graph.link(base, id, "blocks", "firstmate");
        // The host move also starts every ready row from earlier cases in the background.
        if (!open)
          expect(tasks.starts.setQueued(id, "unqueue-task", { actor: "firstmate" }), id).toEqual({
            ok: true,
            changed: true,
          });
        if (state === "done")
          tasks.close(base, { status: "done", reason: "finished", actor: "host" });
        if (state === "dropped")
          tasks.close(base, { status: "dropped", reason: "cancelled", actor: "host" });
        if (state === "approved") {
          const { prNumber: _none, ...target } = standingApproval().target;
          const head = "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a";
          seedDelivery(tasks, base, {
            mode: "queue-pr",
            headSha: head,
            mergeAuthorization: standingApproval({
              target: { ...target, repoId: "meter", branch },
              approvedHead: head,
              waiting: { on: "queue", head, at: 1 },
            }),
          });
        }
        const record = tasks.get(id);
        if (!record) throw new Error(id);
        const blocked = state !== "done" && !(open && state === "approved");
        const live = state === "live" || state === "approved";
        const start = registered("start", tasks.graph.requestedStartHolds(record, "tool"));
        expect(
          start.blockers.map((t) => t.id),
          id,
        ).toEqual(blocked ? [base] : []);
        expect(Boolean(supervisor.hostOps.startRefusal(record, "tool")), id).toBe(blocked);
        expect(Boolean(supervisor.hostOps.startRefusal(record, "captain")), id).toBe(
          open && blocked,
        );
        if (open) {
          const options = { tasks, cards: { listOpen: () => [], snapshot: () => [] } };
          const view = viewOf(options, record, graphFor(options, [record]), new Map(), {
            waits: undefined,
            repo: undefined,
            posture: undefined,
            place: undefined,
            computerMove: undefined,
            startAttempt: undefined,
          });
          const line = queryTasks(tasks, { key: id }).rows[0]?.waiting;
          expect(view.queueWait?.line, id).toBe(line);
          expect(supervisor.facts.crewStatus(id)[0]?.gate, id).toBe(line);
          expect(view.flags.blocked, id).toBe(blocked);
          expect(
            tasks.graph.listReady().some((row) => row.id === id),
            id,
          ).toBe(!blocked);
        }
        const move = registered(
          "move",
          taskHolds(record, "move", { waitingOn: () => tasks.graph.waitingOn(id) }),
        );
        expect(move.blockers.length, id).toBe(Number(open ? blocked : live));
        for (const action of ["close", "merge"] as const) {
          const reading = () =>
            registered(
              action,
              taskHolds(tasks.get(id) ?? record, action, {
                waitingOn: () => tasks.graph.blockers(id),
              }),
            );
          expect(reading().blockers.length, id).toBe(Number(live));
          if (live) {
            tasks.delivery.recordPermissionRecords(id, {
              override: {
                holds: ["waits"],
                words: "Continue without the reading fix",
                until: "task",
                at: UNTIL,
              },
            });
            expect(reading().blockers, id).toEqual([]);
            tasks.delivery.recordPermissionRecords(id, { override: undefined });
          }
        }
        if (blocked) {
          expect(
            start.holds.flatMap((h) => h.calls),
            id,
          ).toEqual(["link_tasks.remove"]);
          tasks.graph.unlink(base, id, "blocks", "firstmate");
          expect(supervisor.hostOps.startRefusal(record, "tool"), id).toBeUndefined();
        }
      }
  });
});
