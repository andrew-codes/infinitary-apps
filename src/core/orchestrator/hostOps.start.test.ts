/**
 * The host's Start and task board buttons as `HostOps` runs them
 * (docs/task-board.md): a Start that goes through the first mate first, the
 * task board's queue, the record's Drop task and Continue run, and every
 * task card click written to the history as the captain's.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers, the cards and the record.
 */

import type { Card } from "@shared/cards";
import { queueStartedBacklogRefusal } from "@shared/taskQueue";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { firstmateCard } from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { TaskGate } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { CLOSE_AS_DONE_PRESS } from "./doneClose";
import { IDLE_NUDGE_TEXT } from "./idleWakes";

fakeCrewTimersEachTest();

describe("the task graph (R1)", () => {
  describe("a Start goes through the Firstmate first", () => {
    const hooked = (cannot?: string | (() => string | undefined)) => {
      const ctx = setup(fakeCrewmate());
      ctx.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          ctx.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => (typeof cannot === "function" ? cannot() : cannot),
        retryConverse: vi.fn(),
      });
      const task = ctx.supervisor.intake.plan({
        title: "Fix the test",
        intent: intentOf("fix it"),
      });
      const notes = () => ctx.tasks.timeline(task.id).map((event) => event.text);
      return { ...ctx, task, notes };
    };

    it("holds Starting and sends one wake, then lets the Firstmate's start_now finish it", async () => {
      const { supervisor, tasks, inbox, task } = hooked();
      expect(supervisor.hostOps.runTaskOp(task.id, "start-task")).toBeUndefined();
      await tick();
      expect(tasks.starts.startAttemptOf(task.id)?.phase).toBe("preparing");
      expect(tasks.get(task.id)?.status).toBe("open");
      const rows = inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.facts).toMatchObject({ kind: "captain-start", move: "start" });
      await supervisor.watch.sweepGates(Date.now());
      expect(tasks.get(task.id)?.status).toBe("open");
      expect(supervisor.hostOps.runTaskOp(task.id, "start-task")).toContain("already starting");
      expect(await supervisor.starts.startQueuedNow(task.id)).toContain("is starting.");
      await tick();
      // Started, it stays on request as a started backlog task always did,
      // though its start queued it while it ran (INF-3060).
      expect(tasks.get(task.id)).toMatchObject({ status: "active", startPolicy: "on-request" });
      expect(tasks.starts.startAttemptOf(task.id)).toBeUndefined();
      expect(tasks.taskCardClicksSince(0).map(({ op }) => op)).toEqual(["start-task"]);
    });

    it("ends the Start's attempt when the task is dropped before the Firstmate reads it", async () => {
      const { supervisor, tasks, inbox, task } = hooked();
      supervisor.hostOps.runTaskOp(task.id, "start-task");
      await tick();
      expect(tasks.starts.startAttemptOf(task.id)?.phase).toBe("preparing");
      expect(supervisor.hostOps.runTaskOp(task.id, "stop-task")).toBeUndefined();
      await tick();
      expect(tasks.get(task.id)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
      expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
      expect(tasks.starts.startAttemptOf(task.id)).toBeUndefined();
      expect(supervisor.hostOps.captainStartPending(task.id)).toBe(false);
      // The drop purged the Start's wake, so a later resume finds it gone:
      // it must not start the dropped task as it is or note that it did.
      const timeline = tasks.timeline(task.id).length;
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("dropped");
      expect(tasks.starts.startAttemptOf(task.id)).toBeUndefined();
      expect(tasks.timeline(task.id)).toHaveLength(timeline);
    });

    it("starts at once, and says why, when the Firstmate's seat cannot answer", async () => {
      const { supervisor, tasks, task, notes, inbox } = hooked("your first mate is paused");
      expect(supervisor.hostOps.runTaskOp(task.id, "start-task")).toBeUndefined();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(notes()).toContain(
        "started without applying your standing directions: your first mate is paused",
      );
      expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toHaveLength(0);
    });

    it("starts as it is when the turn that read the Start failed, and when its wake is gone", async () => {
      const { supervisor, tasks, inbox, task, notes } = hooked();
      supervisor.hostOps.runTaskOp(task.id, "start-task");
      const [row] = inbox.allFor(FIRSTMATE_RECIPIENT);
      expect(supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "failed")).toEqual([row?.id]);
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(notes()).toContain(
        "started without applying your standing directions: your first mate's turn failed",
      );

      const lost = supervisor.intake.plan({
        title: "Fix another test",
        intent: intentOf("fix it"),
      });
      supervisor.hostOps.runTaskOp(lost.id, "start-task");
      const pending = inbox.allFor(FIRSTMATE_RECIPIENT).find((entry) => entry.ref === lost.id);
      inbox.ack([pending?.id ?? 0]);
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(lost.id)?.status).toBe("active");
    });

    // Intent: INF-19806's approved plan, piece 1: "A task the first mate was
    // asked about just before a pause no longer waits for the pause to end.
    // The person's own Start press gains the same end as ready work."
    it("starts as it is at the next tick when the first mate pauses before reading it", async () => {
      let cannot: string | undefined;
      const { supervisor, tasks, inbox, task, notes } = hooked(() => cannot);
      supervisor.hostOps.runTaskOp(task.id, "start-task");
      const [row] = inbox.allFor(FIRSTMATE_RECIPIENT);
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("open");

      // A turn already reading it still decides, whatever pauses meanwhile.
      cannot = "your first mate is paused";
      inbox.markDelivered([row?.id ?? 0]);
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("open");

      inbox.release([row?.id ?? 0]);
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
      expect(notes()).toContain(
        "started without applying your standing directions: your first mate is paused",
      );
    });

    // Intent: INF-3060's review (a quit is not a failed start). The first
    // mate's start_now on a backlog task, and the captain's Start it
    // finishes, return before the start; a quit during that start leaves the
    // task for the next launch, which starts it, and tells nobody it failed.
    // The quit stops the start either where it next reads, or by failing
    // what it waited on, as a computer that is stopping does.
    it.each([
      ["the first mate's start_now", "where it next reads", false, false],
      ["the first mate's start_now", "by failing its wait", false, true],
      ["the captain's Start the first mate finishes", "where it next reads", true, false],
      ["the captain's Start the first mate finishes", "by failing its wait", true, true],
    ])(
      "leaves %s on a backlog task that a quit stopped %s for the next launch",
      async (_name, _how, captain, fails) => {
        let reached!: () => void;
        const classifying = new Promise<void>((resolve) => {
          reached = resolve;
        });
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        const ctx = setup(fakeCrewmate(), {
          classifier: {
            classify: async () => {
              reached();
              await held;
              if (fails) throw new Error("This computer is stopping.");
              return { kind: "fix", source: "classifier:test", version: "kc1" };
            },
          },
        });
        const wakes = () =>
          ctx.inbox
            .allFor(FIRSTMATE_RECIPIENT)
            .map((row) => (row.facts as { kind?: string })?.kind);
        ctx.supervisor.setFirstmateHooks({
          notifyOp: (wake, origin, ref) =>
            ctx.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
          firstmateCannotAnswer: () => undefined,
          retryConverse: vi.fn(),
        });
        const task = ctx.supervisor.intake.plan({
          title: "Fix the test",
          intent: intentOf("fix it"),
        });
        expect(task.startPolicy).toBe("on-request");
        if (captain) {
          expect(ctx.supervisor.hostOps.runTaskOp(task.id, "start-task")).toBeUndefined();
          expect(wakes()).toEqual(["captain-start"]);
        }
        expect(await ctx.supervisor.starts.startQueuedNow(task.id)).toContain("is starting.");
        // The first mate's turn that read the Start ended: its wake is spent.
        ctx.inbox.ack(ctx.inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
        await classifying;
        const stopping = ctx.supervisor.disposeAll();
        release();
        await stopping;
        expect(ctx.tasks.get(task.id)).toMatchObject({ status: "open", startNotice: null });
        expect(wakes()).toEqual([]);

        const tasks = new TaskService({ db: ctx.db, strict: true });
        const restarted = reboot(ctx, async () => fakeCrewmate(), { tasks });
        try {
          await restarted.watch.sweepGates(Date.now());
          await tick();
          expect(tasks.get(task.id)?.status).toBe("active");
        } finally {
          await restarted.disposeAll();
        }
      },
    );

    // Intent: docs/task-board.md, "A confirmed failure returns it to Backlog
    // with Could not start" - also for the captain's Start on a backlog task,
    // which its start queues while it runs (INF-3060's review).
    it("returns the captain's Start on a backlog task that failed once its crewmate was set up to Backlog with Could not start", async () => {
      const { supervisor, tasks, task, sessions, workspace } = hooked();
      vi.mocked(sessions.open).mockRejectedValueOnce(new Error("Claude is not signed in here."));
      expect(task.startPolicy).toBe("on-request");
      expect(supervisor.hostOps.runTaskOp(task.id, "start-task")).toBeUndefined();
      expect(await supervisor.starts.startQueuedNow(task.id)).toContain("is starting.");
      await vi.waitFor(() => expect(sessions.open).toHaveBeenCalledTimes(1));
      await tick();
      expect(tasks.get(task.id)).toMatchObject({
        status: "open",
        gate: null,
        startPolicy: "on-request",
      });
      // A failed start's notice keeps its reason and when it failed, and names no room for an untyped reason.
      expect(JSON.parse(tasks.get(task.id)?.startNotice ?? "null")).toEqual({
        reason: "Claude is not signed in here.",
        at: expect.any(Number),
      });
      expect(workspace.removeTaskWorktree).not.toHaveBeenCalled();
      expect(tasks.graph.listReady().map((ready) => ready.id)).not.toContain(task.id);
    });

    // INF-16076: crew status read "queued, Waiting for INF-15804" for two parts whose start
    // had failed, so the first mate expected them to start at the merge and set no check-back.
    it("reads a failed start as could not start in crew status, ahead of the wait it still has", async () => {
      const { supervisor, tasks, task, sessions } = hooked();
      vi.mocked(sessions.open).mockRejectedValueOnce(new Error("Claude is not signed in here."));
      expect(await supervisor.starts.startQueuedNow(task.id)).toContain("is starting.");
      await vi.waitFor(() => expect(sessions.open).toHaveBeenCalledTimes(1));
      await tick();
      const base = seedTask(tasks, { id: "base", title: "Approve the base", status: "running" });
      tasks.graph.link(base.id, task.id, "blocks", "firstmate");
      const row = supervisor.facts.crewStatus(task.id)[0];
      expect(row?.status).toBe("could not start");
      expect(row?.gate?.split(" · ")[0]).toBe(
        `Could not start. Claude is not signed in here. Also: Waiting for ${base.key}`,
      );
      expect(await supervisor.moves.requestMove(task.id, { by: "firstmate" })).toEqual({
        ok: false,
        text: `${task.key} "${task.title}" is could not start; only started work moves.`,
      });
    });

    it("shows a Start saved in the inbox as Starting again after a quit", async () => {
      const { supervisor, tasks, inbox, task } = hooked();
      const id = inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: {
            kind: "captain-start",
            task: { id: task.id, key: task.key, title: task.title },
            move: "start",
            at: 1,
            from: "task-card",
          },
        },
        "agent",
        task.id,
      );
      supervisor.reconcileCutOffs();
      expect(tasks.starts.startAttemptOf(task.id)?.phase).toBe("preparing");
      expect(tasks.get(task.id)?.status).toBe("open");
      supervisor.hostOps.firstmateTurnEnded([id ?? 0], "clean");
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(tasks.taskCardClicksSince(0).map(({ op }) => op)).toEqual(["start-task"]);
    });
  });

  // Intent: the captain's "shouldn't queued starts still go through first mate?" and their
  // answer "Start as is, with Activity saying no directions were applied" (INF-9500's plan,
  // part queued-start-go): the ready sweep's first start of a queued task waits for the first
  // mate's go, which may hold it; anything that leaves it unanswered starts it as it is.
  describe("the ready sweep's first start waits for the first mate's go", () => {
    const AS_IS = "started without applying your standing directions: ";
    const ready = (cannot?: string, cards: Card[] = []) => {
      const ctx = setup(fakeCrewmate());
      ctx.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          ctx.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => cannot,
        retryConverse: vi.fn(),
      });
      // The filing itself sweeps, so the open stack is set before it.
      const shown = vi
        .spyOn(ctx.supervisor.cards, "values")
        .mockImplementation(() => cards.values());
      const task = ctx.supervisor.intake.plan({
        title: "Ship the gauge",
        intent: intentOf("ship it"),
        startPolicy: "when-ready",
      });
      const rows = () => ctx.inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.ref === task.id);
      const notes = () => ctx.tasks.timeline(task.id).map((event) => event.text);
      const sweep = () => ctx.supervisor.watch.sweepGates(Date.now());
      return { ...ctx, task, rows, notes, sweep, shown };
    };

    it("holds Starting with one saved wake across sweeps, and starts on the first mate's start_now as the crew's", async () => {
      const { supervisor, tasks, task, rows, notes, sweep, sessions } = ready();
      await sweep();
      await sweep();
      expect(rows().map((row) => row.facts)).toEqual([
        expect.objectContaining({
          kind: "ready-start",
          task: expect.objectContaining({ id: task.id }),
        }),
      ]);
      expect(tasks.starts.startAttemptOf(task.id)?.phase).toBe("preparing");
      expect(tasks.get(task.id)?.status).toBe("open");
      expect(sessions.open).not.toHaveBeenCalled();
      expect(await supervisor.starts.startQueuedNow(task.id)).toContain("is starting.");
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(tasks.starts.hadGo(task.id)).toBe(true);
      expect(notes().some((text) => text.startsWith(AS_IS))).toBe(false);
      // The first mate's go is no press of the captain's.
      expect(tasks.taskCardClicksSince(0)).toEqual([]);
      expect(supervisor.hostOps.firstmateTurnEnded([rows()[0]?.id ?? 0], "clean")).toEqual([]);
    });

    it("leaves a task the first mate held unstarted when its turn ends", async () => {
      const { supervisor, tasks, task, rows, notes, sweep } = ready();
      await sweep();
      const [row] = rows();
      tasks.updateFields(task.id, { startPolicy: "on-request" }, "firstmate");
      expect(supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean")).toEqual([row?.id]);
      await tick();
      expect(tasks.get(task.id)).toMatchObject({ status: "open", startedAt: null });
      expect(tasks.starts.startAttemptOf(task.id)).toBeUndefined();
      expect(notes().some((text) => text.startsWith(AS_IS))).toBe(false);
    });

    it.each([
      ["clean", "your first mate finished its turn without starting it"],
      ["failed", "your first mate's turn failed"],
      ["broke", "your first mate's turn broke"],
    ] as const)(
      "starts as it is, said on Activity, when a %s turn neither started nor held it",
      async (outcome, why) => {
        const { supervisor, tasks, task, rows, notes, sweep } = ready();
        await sweep();
        const [row] = rows();
        expect(supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], outcome)).toEqual([row?.id]);
        await tick();
        expect(tasks.get(task.id)?.status).toBe("active");
        expect(notes()).toContain(`${AS_IS}${why}`);
      },
    );

    it("starts at once as it is, said on Activity, when the first mate cannot answer", async () => {
      const { tasks, task, rows, notes, sweep } = ready("your first mate is paused");
      await sweep();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(notes()).toContain(`${AS_IS}your first mate is paused`);
      expect(rows()).toEqual([]);
    });

    it("keeps a wake saved before a quit as its one ask, and starts as it is once the wake is gone", async () => {
      const { supervisor, tasks, inbox } = setup(fakeCrewmate());
      supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      // This launch has asked about nothing yet: the wake is the one an earlier launch saved.
      const blocker = supervisor.intake.plan({ title: "Fix the fixture", intent: intentOf("fix") });
      const task = supervisor.intake.plan({
        title: "Ship the meter",
        intent: intentOf("ship it"),
        startPolicy: "when-ready",
        blockedBy: [blocker.id],
      });
      const rows = () => inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.ref === task.id);
      const id = inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: {
            kind: "ready-start",
            task: { id: task.id, key: task.key, title: task.title },
            at: 1,
          },
        },
        "agent",
        task.id,
      );
      tasks.close(blocker.id, { status: "done", reason: "finished", actor: "host", text: "done" });
      await supervisor.watch.sweepGates(Date.now());
      expect(rows().map((row) => row.id)).toEqual([id]);
      expect(tasks.starts.startAttemptOf(task.id)?.phase).toBe("preparing");
      inbox.ack([id ?? 0]);
      supervisor.reconcileCutOffs();
      await tick();
      expect(tasks.get(task.id)?.status).toBe("active");
      expect(tasks.timeline(task.id).map((event) => event.text)).toContain(
        `${AS_IS}your first mate's request for it was lost`,
      );
    });

    // INF-9572's review, f6: a go asked for keeps when its start waits short of its claim.
    it("asks the first mate once when its start_now waits for an update before the claim", async () => {
      const { supervisor, tasks, task, rows, sweep } = ready();
      await sweep();
      const [row] = rows();
      const updating = vi.spyOn(supervisor.updates, "updatingHere").mockReturnValue(true);
      await supervisor.starts.startQueuedNow(task.id);
      await tick();
      expect(updating).toHaveBeenCalled();
      expect(tasks.get(task.id)).toMatchObject({ status: "open", startedAt: null });
      supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean");
      updating.mockReturnValue(false);
      vi.setSystemTime(Date.now() + 60_000);
      await sweep();
      await tick();
      const asks = rows().filter(
        (entry) => (entry.facts as { kind?: string }).kind === "ready-start",
      );
      expect(asks.map((entry) => entry.id)).toEqual([row?.id]);
      expect(tasks.get(task.id)?.status).toBe("active");
    });

    // INF-9572's review, f7: the first mate's link before a quit is still its hold after.
    it("keeps a link the first mate added before a quit as its hold, read from the saved wake", async () => {
      const { supervisor, tasks, inbox } = setup(fakeCrewmate());
      supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      seedTask(tasks, {
        id: "key",
        title: "Publish the key",
        status: "queued",
        startPolicy: "on-request",
      });
      seedTask(tasks, {
        id: "meter",
        title: "Ship the meter",
        status: "queued",
        startPolicy: "when-ready",
      });
      // The ask an earlier launch saved, when nothing held the task; its turn linked it, then the app quit.
      const id = inbox.enqueueWake(
        FIRSTMATE_RECIPIENT,
        {
          facts: {
            kind: "ready-start",
            task: { id: "meter", key: "meter", title: "Ship the meter" },
            at: 1,
            waits: [],
          },
        },
        "agent",
        "meter",
      );
      tasks.graph.link("key", "meter", "blocks", "firstmate");
      supervisor.hostOps.resumePendingStarts();
      expect(supervisor.hostOps.firstmateTurnEnded([id ?? 0], "clean")).toEqual([id]);
      await tick();
      expect(tasks.get("meter")).toMatchObject({ status: "open", startedAt: null });
    });

    it("asks nothing for work the captain queued, whose queue was its go", async () => {
      const { supervisor, tasks, inbox } = ready();
      const blocker = supervisor.intake.plan({ title: "Fix the fixture", intent: intentOf("fix") });
      const queued = supervisor.intake.plan({
        title: "Ship the meter",
        intent: intentOf("ship it"),
        blockedBy: [blocker.id],
      });
      expect(supervisor.hostOps.runTaskOp(queued.id, "queue-task")).toBeUndefined();
      tasks.close(blocker.id, { status: "done", reason: "finished", actor: "host", text: "done" });
      await supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(tasks.get(queued.id)?.status).toBe("active");
      expect(
        inbox
          .allFor(FIRSTMATE_RECIPIENT)
          .filter((row) => row.ref === queued.id)
          .map((row) => (row.facts as { kind?: string }).kind),
      ).toEqual(["captain-start"]);
    });

    // INF-9572's review, finding 1: a first start the sweep reaches through an
    // opened gate - a set start time or a quota reset - is asked about once,
    // a hold holds, and a turn that neither started nor held it starts it as it is.
    const gated = (gate: TaskGate, cleared = false) => {
      const ctx = setup(fakeCrewmate(), { quotaGateCleared: () => cleared });
      ctx.supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) =>
          ctx.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      // start_after's filing: on-request, held by its gate until it opens.
      const task = ctx.supervisor.intake.plan({
        title: "Rotate the signing key",
        intent: intentOf("rotate it at nine"),
      });
      ctx.tasks.placement.setGate(task.id, gate);
      const asks = () =>
        ctx.inbox
          .allFor(FIRSTMATE_RECIPIENT)
          .filter((row) => row.ref === task.id && row.facts?.kind === "ready-start");
      const sweep = async () => {
        await ctx.supervisor.watch.sweepGates(Date.now());
        await tick();
      };
      return { ...ctx, task, asks, sweep };
    };
    const opened: TaskGate = { kind: "at-time", until: Date.now() - 1 };
    const quota: TaskGate = { kind: "quota-reset", ref: "bucket:premium" };

    it.each([
      ["start policy", "on-request"],
      ["link", "link"],
    ] as const)(
      "keeps a set start time's first start held by the first mate's %s, asked about once",
      async (_hold, how) => {
        const { supervisor, tasks, task, asks, sweep } = gated(opened);
        await sweep();
        const [row] = asks();
        expect(row).toBeDefined();
        if (how === "link") {
          const fixture = supervisor.intake.plan({
            title: "Publish the new key",
            intent: intentOf("publish it"),
          });
          tasks.graph.link(fixture.id, task.id, "blocks", "firstmate");
        } else tasks.updateFields(task.id, { startPolicy: "on-request" }, "firstmate");
        supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean");
        await sweep();
        await sweep();
        expect(tasks.get(task.id)).toMatchObject({ status: "open", startedAt: null });
        expect(asks()).toHaveLength(1);
      },
    );

    it.each([
      ["a set start time", opened],
      ["a quota reset", quota],
    ] as const)(
      "starts %s's first start as it is when the first mate's turn neither started nor held it",
      async (_gate, gate) => {
        const { supervisor, tasks, task, asks, sweep } = gated(gate, true);
        await sweep();
        await sweep();
        const [row] = asks();
        expect(asks()).toHaveLength(1);
        supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean");
        await tick();
        expect(tasks.get(task.id)?.status).toBe("active");
      },
    );

    // INF-9572's review, finding 3, the captain's pick "Keep it queued until your
    // answer is read or the card withdrawn": the first mate's own open card asking
    // about the task holds its ready start, asking nothing, until it is withdrawn.
    it("keeps a first start queued while the first mate's own card asks about it", async () => {
      const ctx = setup(fakeCrewmate());
      const { supervisor, tasks, inbox } = ctx;
      supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      const cards = [
        firstmateCard("card-fm-9-ask", "gauge", "Start the gauge now?", [
          { id: "start", label: "Start it", default: true },
        ]),
      ];
      vi.spyOn(supervisor.cards, "values").mockImplementation(() => cards.values());
      seedTask(tasks, {
        id: "gauge",
        title: "Ship the gauge",
        status: "queued",
        startPolicy: "when-ready",
      });
      const asks = () => inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.ref === "gauge");
      const sweep = async () => {
        await supervisor.watch.sweepGates(Date.now());
        await tick();
      };
      await sweep();
      await sweep();
      expect(asks()).toEqual([]);
      expect(tasks.get("gauge")).toMatchObject({ status: "open", startedAt: null });
      expect(tasks.starts.startAttemptOf("gauge")).toBeUndefined();
      // Withdrawn, the card no longer holds it.
      cards.length = 0;
      await sweep();
      expect(asks().map((row) => row.facts?.kind)).toEqual(["ready-start"]);
    });

    // Intent: INF-16076's finding, fix 2: the ready query starts a part on batched pull
    // requests at its prerequisite's approval (docs/task-graph.md, "A part that starts at
    // approval"), so the ready-start wake's start_now starts it too, rather than refusing it
    // and leaving the turn's end to start it without the captain's standing directions.
    it("starts a part waiting only on its prerequisite's approval on the ready-start wake's start_now", async () => {
      const { supervisor, tasks, inbox, workspace, db } = setup(fakeCrewmate());
      supervisor.setFirstmateHooks({
        notifyOp: (wake, origin, ref) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
        firstmateCannotAnswer: () => undefined,
        retryConverse: vi.fn(),
      });
      seedProject(db, {
        id: "meter",
        name: "Meter",
        path: scratchDir("inf-approval-start-"),
        origin: "https://github.com/o/meter.git",
        delivery: "queue-pr",
      });
      // The earlier part finished on its pushed branch; the captain approved its merge, which
      // waits in the batch line.
      const branch = "inf/fix-reading-a1b2";
      const head = "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a";
      seedTask(tasks, {
        id: "reading",
        title: "Fix the negative reading",
        status: "completed",
        repoId: "meter",
        worktreeDir: "/work/reading",
        branch,
      });
      const { prNumber: _none, ...target } = standingApproval().target;
      seedDelivery(tasks, "reading", {
        mode: "queue-pr",
        headSha: head,
        mergeAuthorization: standingApproval({
          target: { ...target, repoId: "meter", branch },
          approvedHead: head,
          waiting: { on: "queue", head, at: 1 },
        }),
      });
      seedTask(tasks, {
        id: "export",
        title: "Export the readings",
        status: "queued",
        startPolicy: "when-ready",
        repoId: "meter",
        blockedBy: ["reading"],
      });
      // The stand-in workspace holds the approved version, as a project that fetched it does.
      const approvedBaseAt = vi.fn(async (_repo: string, sha: string, ref: string) => ({
        sha,
        ref,
        fetch: "none" as const,
      }));
      Object.assign(workspace, { approvedBaseAt });
      await supervisor.watch.sweepGates(Date.now());
      await tick();
      const asks = inbox.allFor(FIRSTMATE_RECIPIENT).filter((row) => row.ref === "export");
      expect(asks.map((row) => row.facts)).toEqual([
        expect.objectContaining({ kind: "ready-start", waits: ["reading"] }),
      ]);
      expect(await supervisor.starts.startQueuedNow("export")).toContain("is starting.");
      await tick();
      expect(tasks.get("export")?.status).toBe("active");
      expect(approvedBaseAt).toHaveBeenCalledWith(expect.any(String), head, branch);
      expect(tasks.get("export")?.shape?.built_on).toEqual({
        task: tasks.get("reading")?.key,
        branch,
        head,
      });
      expect(tasks.starts.hadGo("export")).toBe(true);
      const notes = tasks.timeline("export").map((event) => event.text);
      expect(notes.some((text) => text.startsWith(AS_IS))).toBe(false);
      expect(tasks.get("reading")?.delivery?.mergeAuthorization?.status).toBe("standing");
    });

    it("leaves a ready start queued when the first mate's turn ends with its card asking", async () => {
      const cards: Card[] = [];
      const { supervisor, tasks, task, rows, notes, sweep } = ready(undefined, cards);
      await sweep();
      const [row] = rows();
      cards.push(
        firstmateCard("card-fm-9-ask", task.id, "Start the gauge now?", [
          { id: "start", label: "Start it", default: true },
        ]),
      );
      supervisor.hostOps.firstmateTurnEnded([row?.id ?? 0], "clean");
      await sweep();
      await sweep();
      expect(tasks.get(task.id)).toMatchObject({ status: "open", startedAt: null });
      expect(tasks.starts.startAttemptOf(task.id)).toBeUndefined();
      expect(notes().some((text) => text.startsWith(AS_IS))).toBe(false);
      // Withdrawn, the card no longer holds it: a later sweep asks the first mate again.
      cards.length = 0;
      vi.setSystemTime(Date.now() + 60_000);
      await sweep();
      expect(supervisor.hostOps.pendingStarts.get(task.id)?.ready).toBeDefined();
    });
  });

  it("a Start the host refuses at once comes back as text as well as the feed line", () => {
    const { supervisor, tasks, events } = setup(fakeCrewmate());
    const a = supervisor.intake.plan({ title: "A", intent: intentOf("a") });
    const b = supervisor.intake.plan({ title: "B", intent: intentOf("b"), blockedBy: [a.id] });
    const refusal = `Cannot start ${b.key} "B" now: it waits on ${a.key} "A".`;
    expect(supervisor.hostOps.runTaskOp(b.id, "start-task")).toBe(refusal);
    expect(events.findLast((event) => event.type === "firstmate_note")).toMatchObject({
      text: refusal,
    });
    expect(tasks.get(b.id)?.status).toBe("open");
  });

  it("the task board's queue starts never-started work that nothing holds, and unqueue puts it back", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, sessions, ops } = setup(crewmate);
    const later = supervisor.intake.plan({ title: "Write the ADR", intent: intentOf("write it") });
    expect(later).toMatchObject({ status: "open", startPolicy: "on-request" });
    const blocker = supervisor.intake.plan({ title: "A", intent: intentOf("a") });
    const waits = supervisor.intake.plan({
      title: "B",
      intent: intentOf("b"),
      blockedBy: [blocker.id],
    });

    expect(supervisor.hostOps.runTaskOp(waits.id, "queue-task")).toBeUndefined();
    await tick();
    expect(tasks.get(waits.id)).toMatchObject({ status: "open", startPolicy: "when-ready" });
    expect(tasks.graph.blockers(waits.id).map((row) => row.id)).toEqual([blocker.id]);
    // Back to the backlog at once. Only the queue told the Firstmate, so his
    // standing directions apply to it before its wait ends.
    expect(supervisor.hostOps.runTaskOp(waits.id, "unqueue-task")).toBeUndefined();
    expect(tasks.get(waits.id)?.startPolicy).toBe("on-request");
    expect(ops).toHaveLength(1);
    expect(ops[0]).toContain(`the captain queued task ${waits.id}`);

    expect(supervisor.hostOps.runTaskOp(later.id, "queue-task")).toBeUndefined();
    await tick();
    expect(tasks.get(later.id)?.status).toBe("active");
    expect(sessions.open).toHaveBeenCalledTimes(1);
    // Once started, Queue it is refused and writes nothing; Back to backlog
    // keeps it started with its work and parks it (INF-2062).
    expect(supervisor.hostOps.runTaskOp(later.id, "queue-task")).toBe(
      queueStartedBacklogRefusal(later.key),
    );
    expect(tasks.get(later.id)?.startPolicy).toBe("when-ready");
    expect(supervisor.hostOps.runTaskOp(later.id, "unqueue-task")).toBeUndefined();
    expect(tasks.get(later.id)).toMatchObject({
      status: "active",
      backlogSince: expect.any(Number),
    });
    // The clicks are the captain's on the history. Queueing work nothing
    // holds is a Start, so it records one and needs no ready-sweep note.
    expect(tasks.taskCardClicksSince(0).map(({ taskId, op }) => ({ taskId, op }))).toEqual([
      { taskId: later.id, op: "unqueue-task" },
      { taskId: later.id, op: "start-task" },
      { taskId: later.id, op: "queue-task" },
      { taskId: waits.id, op: "unqueue-task" },
      { taskId: waits.id, op: "queue-task" },
    ]);
    expect(ops).toHaveLength(1);
  });

  it("the record's started-work Drop task and Continue run the stall card's host ops on the task", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate);
    const planned = supervisor.intake.plan({
      title: "Write the ADR",
      intent: intentOf("write it"),
    });
    supervisor.hostOps.runTaskOp(planned.id, "start-task");
    await tick();
    crewmate.emit({ type: "turn_end", taskId: planned.id });
    crewmate.finishPrompt();
    await tick();
    expect(tasks.get(planned.id)).toMatchObject({ status: "active", activity: "idle" });
    supervisor.hostOps.runTaskOp(planned.id, "continue-task");
    await tick();
    expect(crewmate.promptCalls.at(-1)).toBe(IDLE_NUDGE_TEXT);
    expect(
      tasks
        .timeline(planned.id)
        .filter((event) => event.kind === "steered")
        .at(-1),
    ).toMatchObject({ actor: "captain" });

    // Drop task on started work, mid-turn: the turn is aborted and the task ends, cancelled.
    supervisor.hostOps.runTaskOp(planned.id, "stop-task");
    crewmate.failPrompt("aborted");
    await tick();
    expect(tasks.get(planned.id)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
  });

  // INF-3169's plan, piece 3: "a Close as done button on a started task's
  // record with one confirm" - the captain's own word that the work is done,
  // which meets only the real limits.
  it("closes started work as done on the captain's press from its record, and refuses work that has not started", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, ops } = setup(crewmate);
    const unstarted = supervisor.intake.plan({ title: "Never mind", intent: intentOf("nope") });
    const key = tasks.get(unstarted.id)?.key || unstarted.id;
    await expect(supervisor.hostOps.closeDoneFromRecord(unstarted.id)).resolves.toEqual({
      ok: false,
      text: `Cannot close ${key} as done: it has not started. Drop task drops it.`,
      said: { m: "recordCloseDoneNotStarted", a: { key } },
    });
    expect(tasks.get(unstarted.id)?.status).toBe("open");

    const planned = supervisor.intake.plan({
      title: "Write the ADR",
      intent: intentOf("write it"),
    });
    supervisor.hostOps.runTaskOp(planned.id, "start-task");
    await tick();
    expect(tasks.get(planned.id)?.status).toBe("active");
    const key2 = tasks.get(planned.id)?.key || planned.id;
    // Pressed mid-turn, before its crewmate reported: the captain's word passes that hold.
    const closed = await supervisor.hostOps.closeDoneFromRecord(planned.id);
    expect(closed).toMatchObject({ ok: true });
    expect(tasks.get(planned.id)).toMatchObject({ status: "done", closedReason: "finished" });
    const close = tasks
      .timeline(planned.id)
      .find((event) => event.data?.status === "done" && event.data?.reason === "finished");
    expect(close).toMatchObject({
      actor: "captain",
      data: { via: "task-card", onWord: true, captainWords: CLOSE_AS_DONE_PRESS, why: "word" },
    });
    const again = await supervisor.hostOps.closeDoneFromRecord(planned.id);
    expect(again).toEqual({
      ok: false,
      text: `Cannot close ${key2} as done: it is already closed.`,
      said: { m: "recordCloseDoneClosed", a: { key: key2 } },
    });
    // The press reads as itself, never as one of the record's other buttons, and woke nobody.
    expect(tasks.taskCardClicksSince(0).map(({ op }) => op)).toEqual(["close-done", "start-task"]);
    expect(ops).toEqual([]);
  });

  it("writes every task card click on the history as the captain's, once each, and wakes nobody (FI3-695)", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, ops } = setup(crewmate);
    const planned = supervisor.intake.plan({
      title: "Write the ADR",
      intent: intentOf("write it"),
    });
    supervisor.hostOps.runTaskOp(planned.id, "start-task");
    await tick();
    expect(tasks.timeline(planned.id).find((event) => event.text === "starting")).toMatchObject({
      actor: "captain",
      data: { via: "task-card" },
    });
    crewmate.emit({ type: "turn_end", taskId: planned.id });
    crewmate.finishPrompt();
    await tick();
    // Continue names the task card, not the stall card it shares a nudge with.
    supervisor.hostOps.runTaskOp(planned.id, "continue-task");
    await tick();
    expect(
      tasks
        .timeline(planned.id)
        .filter((event) => event.kind === "steered")
        .at(-1),
    ).toMatchObject({ actor: "captain", data: { via: "task-card", cardId: null } });
    // Drop task mid-turn is the one drop (INF-3169's piece 4): it stops the
    // turn and closes the record as the captain's, from the task card.
    supervisor.hostOps.runTaskOp(planned.id, "stop-task");
    crewmate.failPrompt("aborted");
    await tick();
    expect(tasks.get(planned.id)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
    expect(
      tasks
        .timeline(planned.id)
        .filter((event) => event.kind === "status" && event.data?.status === "dropped"),
    ).toMatchObject([{ actor: "captain", data: { via: "task-card" } }]);
    const unstarted = supervisor.intake.plan({ title: "Never mind", intent: intentOf("nope") });
    expect(
      supervisor.hostOps.runTaskOp(unstarted.id, "drop-task", {
        parts: [],
        waiting: [],
        underway: [],
      }),
    ).toBeUndefined();
    expect(tasks.get(unstarted.id)?.status).toBe("dropped");

    expect(tasks.taskCardClicksSince(0).map(({ taskId, op }) => ({ taskId, op }))).toEqual([
      { taskId: unstarted.id, op: "drop-task" },
      { taskId: planned.id, op: "stop-task" },
      { taskId: planned.id, op: "continue-task" },
      { taskId: planned.id, op: "start-task" },
    ]);
    expect(ops).toEqual([]);
  });
});
