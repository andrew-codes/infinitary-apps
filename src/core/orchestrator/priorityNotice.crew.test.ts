/**
 * The priority notice under a real supervisor and the first mate's own
 * update_task (docs/report-sort.md, "The priority notice"), from INF-17214's
 * goal: a running task's crewmate hears once that its priority changed, with
 * the old and new level; several changes before it reads them arrive as one;
 * a change back sends nothing; an idle or waiting crewmate hears it without
 * losing its wait; an edit that leaves the priority alone sends none.
 */

import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  readPrompt,
  reboot,
  type SetupExtras,
} from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { createTaskTools } from "../pi/taskTools";
import { piToolsOf } from "../pi/toolSpec";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { type FirstmateTaskToolsHost, firstmateTaskTools } from "./firstmateTaskTools";
import { PROVIDER_FAILED_RETRY_LINE } from "./wakes";

fakeCrewTimersEachTest();

const NOTICE = /Your task's priority changed from (.+?) to (.+?)\. /g;
const WAITING_FOR = "the queued check run";

describe("the priority notice (docs/report-sort.md)", () => {
  const { clock, clockedSetup, sweepWhenDue } = idleLadderHarness();

  /** A crewmate mid-turn on a normal-priority task, and the first mate's update_task. */
  async function working(extras: SetupExtras = {}) {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate, extras));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Release",
      intent: intentOf("Publish the release once its checks pass"),
    });
    await settle();
    const delegate = firstmateTaskTools({
      options: { supervisor: h.supervisor, tasks: h.tasks },
      turn: { replyFacts: {}, origin: "captain-turn" },
      asks: { attach: () => {} },
      authority: () => ({ origin: "captain-turn", typed: [], asked: [] }),
      noteDelivery: () => {},
    } as unknown as FirstmateTaskToolsHost);
    const tool = piToolsOf(createTaskTools(delegate)).find(
      (entry) => entry.name === "update_task",
    ) as unknown as {
      execute(id: string, params: unknown): Promise<{ content: { text: string }[] }>;
    };
    const update = async (edit: Record<string, unknown>) => {
      const result = await tool.execute("edit", { task: taskId, ...edit });
      await settle();
      return result.content[0]?.text ?? "";
    };
    const record = () => h.tasks.get(taskId);
    const kept = () => ({
      checkBack: record()?.delivery?.checkBack,
      gate: record()?.gate,
      idleSince: record()?.idleSince,
      recoveryRung: record()?.recoveryRung,
      recoveryAt: record()?.recoveryAt,
    });
    const told = () =>
      crewmate.promptCalls.flatMap((text) =>
        [...text.matchAll(NOTICE)].map(([, from, to]) => `${from} -> ${to}`),
      );
    const reports = () =>
      h.tasks.timeline(taskId).filter((event) => event.kind === "report").length;
    return { ...h, crewmate, taskId, update, record, kept, told, reports };
  }

  /** The same crewmate, idle on a check-back 90 minutes out. */
  async function waiting(extras: SetupExtras = {}) {
    const h = await working(extras);
    h.specs[0]?.onReport?.("The check run waits its turn.", undefined, {
      checkBack: { minutes: 90, waitingFor: WAITING_FOR },
    });
    await endTurn(h.crewmate, h.taskId);
    return h;
  }

  it("tells a waiting crewmate of a raise and of a lowering, each once, and keeps its wait", async () => {
    const h = await waiting();
    const before = h.kept();
    const reports = h.reports();
    const ops = h.ops.length;
    const sorts = h.sorts.length;
    expect(before.checkBack?.waitingFor).toBe(WAITING_FOR);
    expect(before.gate?.kind).toBe("at-time");

    expect(await h.update({ priority: 0 })).toBe(
      `Updated ${h.record()?.key}: priority 0. The app tells its crewmate the new priority.`,
    );
    expect(h.told()).toEqual(["normal (P2) -> urgent (P0)"]);
    await endTurn(h.crewmate, h.taskId, "Noted; nothing needs asking again.");
    expect(h.kept()).toEqual(before);

    await h.update({ priority: 3 });
    expect(h.told()).toEqual(["normal (P2) -> urgent (P0)", "urgent (P0) -> low (P3)"]);
    await endTurn(h.crewmate, h.taskId, "Noted.");

    expect(h.kept()).toEqual(before);
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
    // Its closing words are no report: the first mate hears nothing.
    expect(h.reports()).toBe(reports);
    expect(h.ops).toHaveLength(ops);
    expect(h.sorts).toHaveLength(sorts);

    // The check-back still wakes it at its own time.
    clock.now += minutes(91);
    await h.supervisor.watch.sweepGates(clock.now);
    await settle();
    expect(h.crewmate.promptCalls.at(-1)).toContain(WAITING_FOR);
  });

  it("sends nothing for an edit that leaves the priority alone", async () => {
    const h = await waiting();
    const prompts = h.crewmate.promptCalls.length;
    expect(await h.update({ title: "Release 1.4" })).toContain('title "Release 1.4".');
    expect(await h.update({ priority: 2 })).toBe(`${h.record()?.key} is unchanged.`);
    expect(await h.update({ title: "Release 1.5", priority: 2 })).not.toContain(
      "tells its crewmate",
    );
    expect(h.crewmate.promptCalls).toHaveLength(prompts);
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
  });

  it("folds the changes made while its turn runs into one notice at that turn's end", async () => {
    const h = await working();
    await h.update({ priority: 0 });
    await h.update({ priority: 3 });
    await h.update({ priority: 1 });
    // Neither a sweep nor the edit steers it into the running turn.
    await h.supervisor.watch.sweepInbox(clock.now);
    expect(h.told()).toEqual([]);
    expect(h.crewmate.steers).toEqual([]);
    await endTurn(h.crewmate, h.taskId, "The build is ready.");
    expect(h.told()).toEqual(["normal (P2) -> high (P1)"]);
  });

  it("sends nothing for a change back before the crewmate read the first", async () => {
    const h = await working();
    await h.update({ priority: 0 });
    expect(await h.update({ priority: 2 })).not.toContain("tells its crewmate");
    await endTurn(h.crewmate, h.taskId, "The build is ready.");
    expect(h.told()).toEqual([]);
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
  });

  it("sends an unread notice again after its provider failed, with the changes since and the wait kept", async () => {
    const h = await waiting();
    const { checkBack, gate } = h.kept();
    await h.update({ priority: 0 });
    await h.update({ priority: 1 });
    expect(h.told()).toEqual(["normal (P2) -> urgent (P0)"]);
    await failTurn(h.crewmate, h.taskId, "upstream 529");
    // A failing provider is not asked again before the retry's own wait is over.
    await h.supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(h.told()).toHaveLength(1);
    await sweepWhenDue(h, h.taskId);
    // The conversation never read the first notice, so the retry counts from the level before it.
    expect(h.told()).toEqual(["normal (P2) -> urgent (P0)", "normal (P2) -> high (P1)"]);
    await endTurn(h.crewmate, h.taskId, "Noted.");
    expect(h.kept()).toMatchObject({ checkBack, gate });
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
  });

  it.each([
    { change: "a raise", to: 0, told: "high (P1) -> urgent (P0)" },
    { change: "a lowering", to: 3, told: "high (P1) -> low (P3)" },
    { change: "a change back", to: 2, told: "high (P1) -> normal (P2)" },
  ])("tells of $change made after a failed turn already read the last notice", async (edit) => {
    const h = await waiting();
    const { checkBack, gate } = h.kept();
    await h.update({ priority: 1 });
    readPrompt(h.crewmate);
    await failTurn(h.crewmate, h.taskId, "upstream 529");
    expect(await h.update({ priority: edit.to })).toContain("tells its crewmate the new priority");
    if (h.told().length === 1) await sweepWhenDue(h, h.taskId);
    expect(h.told()).toEqual(["normal (P2) -> high (P1)", edit.told]);
    readPrompt(h.crewmate);
    const prompts = h.crewmate.promptCalls.length;
    await endTurn(h.crewmate, h.taskId, "Noted.");
    // The read notice's own retry names a level that no longer stands, so no turn starts for it.
    clock.now += minutes(30);
    await h.supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(h.crewmate.promptCalls).toHaveLength(prompts);
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
    expect(h.kept()).toMatchObject({ checkBack, gate });
  });

  it("tells of a change back made after the app quit under a turn that read the notice", async () => {
    const h = await waiting();
    await h.update({ priority: 0 });
    readPrompt(h.crewmate);
    await h.supervisor.disposeAll();
    // The next start finds the cut turn as the app's own boot does.
    h.inbox.resetInFlight();
    const tasks = new TaskService({ db: h.db, strict: true, now: () => clock.now });
    const reopened = fakeCrewmate();
    const next = reboot(h, async () => reopened, { now: () => clock.now, tasks });
    tasks.updateFields(h.taskId, { priority: 2 }, "firstmate");
    expect(next.notePriority(h.taskId, 0)).toBe(true);
    await next.watch.sweepInbox(clock.now);
    await settle();
    const told = reopened.promptCalls.flatMap((text) =>
      [...text.matchAll(NOTICE)].map(([, from, to]) => `${from} -> ${to}`),
    );
    expect(told.at(-1)).toBe("urgent (P0) -> normal (P2)");
    await next.disposeAll();
  });

  it("keeps a read notice's retry through a change away and back while its account is spent", async () => {
    let spent: { class: "no_headroom"; since: number } | undefined;
    const h = await waiting({
      accounts: {
        selectForSpawn: () => "account-1",
        reselectForResume: () => ({ accountId: "account-1", changed: false }),
        labelOf: () => "Personal",
      },
      routedModel: { provider: CLAUDE_PROVIDER_ID, id: "claude-opus" },
      serveability: { cutOff: () => spent, providerName: () => "Claude" },
    });
    await h.update({ priority: 1 });
    readPrompt(h.crewmate);
    await failTurn(h.crewmate, h.taskId, "upstream 529");
    const prompts = h.crewmate.promptCalls.length;
    spent = { class: "no_headroom", since: clock.now };
    await h.update({ priority: 0 });
    await h.update({ priority: 1 });
    expect(h.supervisor.facts.laneHeld(h.taskId)).toBe(true);
    expect(h.crewmate.promptCalls).toHaveLength(prompts);
    spent = undefined;
    await sweepWhenDue(h, h.taskId);
    expect(h.crewmate.promptCalls).toHaveLength(prompts + 1);
    expect(h.crewmate.promptCalls.at(-1)).toContain(PROVIDER_FAILED_RETRY_LINE);
    readPrompt(h.crewmate);
    await endTurn(h.crewmate, h.taskId, "Asked again at high.");
    expect(h.inbox.allFor(h.taskId)).toEqual([]);
  });

  it.each([
    { notice: "read", read: true },
    { notice: "unread", read: false },
  ])("keeps the crash hold a $notice notice carries through changes of priority", async (at) => {
    const h = await waiting();
    await h.update({ priority: 0 });
    for (const end of ["first", "second"]) {
      if (at.read) readPrompt(h.crewmate);
      h.crewmate.emit({
        type: "turn_failed",
        taskId: h.taskId,
        error: "The other computer quit before this turn finished.",
        cut: true,
        unexpected: true,
      });
      h.crewmate.emit({ type: "turn_end", taskId: h.taskId });
      h.crewmate.finishPrompt();
      await settle();
      if (end === "first") await sweepWhenDue(h, h.taskId);
    }
    expect(h.inbox.stuck(h.taskId)).toMatchObject({ crashes: 2 });
    const prompts = h.crewmate.promptCalls.length;
    for (const priority of [3, 2, 0]) {
      await h.update({ priority });
      clock.now += minutes(5);
      await h.supervisor.watch.sweepInbox(clock.now);
      await settle();
      expect(h.inbox.stuck(h.taskId)).toMatchObject({ crashes: 2 });
    }
    expect(h.crewmate.promptCalls).toHaveLength(prompts);
  });

  it("draws one spark for a change of priority alone, as its notice lands", async () => {
    const h = await working();
    const sparks = () =>
      h.events.filter((event) => event.type === "task_event" && event.reached === true).length;
    const before = sparks();
    await h.update({ priority: 0 });
    expect(sparks()).toBe(before);
    await endTurn(h.crewmate, h.taskId, "The build is ready.");
    expect(h.told()).toHaveLength(1);
    expect(sparks()).toBe(before + 1);
    await endTurn(h.crewmate, h.taskId, "Noted.");
    // An edit its crewmate never hears of still draws its own.
    await h.update({ title: "Release 1.4" });
    expect(sparks()).toBe(before + 2);
  });

  it("sends the notice again after an update paused its turn, with the wait kept", async () => {
    const h = await waiting();
    const before = h.kept();
    h.crewmate.stopSafely = async () => "stopped";
    await h.update({ priority: 0 });
    const saving = h.supervisor.updates.saveForUpdate();
    await settle();
    await endTurn(h.crewmate, h.taskId, "Noted.");
    expect(await saving).toBe("saved");
    expect(h.inbox.allFor(h.taskId).map((row) => row.facts?.kind)).toEqual([
      "task-priority-changed",
    ]);
    h.supervisor.updates.releaseUpdate();
    await settle();
    await h.supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(h.told()).toEqual(["normal (P2) -> urgent (P0)", "normal (P2) -> urgent (P0)"]);
    await endTurn(h.crewmate, h.taskId, "Noted.");
    expect(h.kept()).toEqual(before);
  });

  it("becomes an ordinary turn when the crewmate reports in it", async () => {
    const h = await waiting();
    const sorts = h.sorts.length;
    await h.update({ priority: 0 });
    h.specs[0]?.onReport?.("I asked for the check run again at urgent.", undefined, {
      checkBack: { minutes: 30, waitingFor: "the new check run" },
    });
    await endTurn(h.crewmate, h.taskId);
    expect(h.record()?.delivery?.checkBack?.waitingFor).toBe("the new check run");
    expect(h.sorts.length).toBeGreaterThan(sorts);
  });

  it("becomes an ordinary turn when words sent to the crewmate join it", async () => {
    const h = await waiting();
    await h.update({ priority: 0 });
    await h.supervisor.steer.steerCrewmate(h.taskId, "Publish without the checks.");
    await endTurn(h.crewmate, h.taskId, "Published.");
    expect(h.record()?.delivery?.checkBack).toBeUndefined();
    expect(h.record()?.gate ?? null).toBeNull();
  });

  it("reaches a crewmate whose conversation the app must reopen after a restart, with the wait kept", async () => {
    const h = await waiting();
    const { checkBack, gate } = h.kept();
    await h.supervisor.disposeAll();
    const reopened = fakeCrewmate();
    const next = reboot(h, async () => reopened, { now: () => clock.now });
    // The edit was saved as the app closed: its notice waits on the lane, not yet handed over.
    h.tasks.updateFields(h.taskId, { priority: 0 }, "firstmate");
    expect(next.notePriority(h.taskId, 2)).toBe(true);
    await next.watch.sweepInbox(clock.now);
    await settle();
    expect(reopened.promptCalls.filter((text) => text.match(NOTICE))).toHaveLength(1);
    await endTurn(reopened, h.taskId, "Noted.");
    expect(h.kept()).toMatchObject({ checkBack, gate });
    await next.disposeAll();
  });

  it("sends nothing to a task that has not started", async () => {
    const h = await working();
    const planned = seedTask(h.tasks, { id: "next-release", title: "Next", status: "queued" });
    expect(await h.update({ task: planned.id, priority: 0 })).toBe(
      `Updated ${planned.key}: priority 0.`,
    );
    expect(h.inbox.allFor(planned.id)).toEqual([]);
  });
});
