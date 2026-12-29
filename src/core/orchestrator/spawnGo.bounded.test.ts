/**
 * The rule docs/task-graph.md ("A queued task's go") gives a spawn, as a
 * bounded check on a real CrewSupervisor through the crew harness:
 *
 *   A task the first mate spawns starts behind its answer on that spawn as
 *   its go - the first mate is never asked for the go again nor told the
 *   start went on without it, and no Activity note says its directions were
 *   skipped - and a stronger-model retry's crewmate opens only once the
 *   attempt it replaces is closed and its working copy retired. Until then
 *   a ready sweep passes over the retry: the sweep ends although that
 *   attempt has not stopped, and a ready task listed after the retry starts
 *   in it.
 *
 * Intent: two bug fixes. A stronger-model retry waited for a second go: the
 * ready sweep its rejected attempt's close runs reached the retry before its
 * own start and asked the first mate, and the retry stayed unstarted. And a
 * sweep that waited on the retry's claimed start held every ready task
 * listed after it for as long as the rejected attempt took to stop, without
 * limit when its stop never returned.
 *
 * Every case up to the bound: a plain spawn, a retry of an attempt that
 * finished its turn while its work is still being saved, and a retry of an
 * attempt still mid-turn while its crewmate's stop or the save of its work
 * has not returned; the ready sweeps the host runs alone, one more as the
 * spawn is called, or one more while the rejected attempt is still stopping
 * and another ready task is listed after the spawned one; and the first
 * mate able to answer or not. The stop or save returns only after that
 * sweep was judged, so for the sweep it never returns.
 *
 * A bounded check, not a spec check of event orders. Commission yields once
 * before it records anything, which is where the mid-spawn sweep runs and
 * finds no row; it then makes the retry's row and the claim on its start in
 * one synchronous stretch, so a sweep at any later point where commission or
 * the close yields meets the claimed state the while-stopping sweep runs
 * against.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

/** The spawn, and what of the attempt it rejects has not returned while the case's own sweep runs. */
const SPAWNS = [
  { spawn: "plain" },
  { spawn: "retry-of-idle", pending: "save" },
  { spawn: "retry-of-running", pending: "save" },
  { spawn: "retry-of-running", pending: "stop" },
] as const;
const SWEEPS = ["host-only", "mid-spawn", "while-stopping"] as const;
const SEATS = ["answers", "cannot"] as const;

type Case = (typeof SPAWNS)[number] & {
  sweep: (typeof SWEEPS)[number];
  seat: (typeof SEATS)[number];
};

const CASES: Case[] = SPAWNS.flatMap((spawn) =>
  SWEEPS.flatMap((sweep) => SEATS.map((seat) => ({ ...spawn, sweep, seat }))),
);

const AS_IS = "started without applying your standing directions";

async function run(c: Case): Promise<string[]> {
  const crewmate = fakeCrewmate();
  const ctx = setup(crewmate, {
    routedModel: { provider: "openai-codex", id: "gpt-6-astra" },
  });
  const { supervisor, tasks, inbox, sessions, workspace } = ctx;
  supervisor.setFirstmateHooks({
    notifyOp: (wake, origin, ref) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref),
    firstmateCannotAnswer: () => (c.seat === "cannot" ? "your first mate is paused" : undefined),
    retryConverse: vi.fn(),
  });
  const opensOf = (owner: string) =>
    vi
      .mocked(sessions.open)
      .mock.calls.filter(([spec]) => (spec as { owner?: string }).owner === owner).length;
  const broken: string[] = [];
  let previousId: string | undefined;
  if (c.spawn === "retry-of-idle") {
    previousId = seedTask(tasks, {
      id: "attempt1",
      title: "Fix the flaky meter test",
      status: "completed",
      difficulty: "medium",
      worktreeDir: "/w/attempt1",
      branch: "fm/task-attempt1",
      shape: { kind: "fix" },
      outcome: "I disabled the assertion; the test passes now.",
    }).id;
  } else if (c.spawn === "retry-of-running") {
    const first = await supervisor.intake.commission({
      title: "Fix the flaky meter test",
      intent: intentOf("fix the flaky meter test"),
    });
    await first.started;
    await tick();
    previousId = first.taskId;
    if (tasks.get(previousId)?.status !== "active") broken.push("the first attempt never started");
  }

  // Stopping the rejected attempt's crewmate and saving its work on its kept
  // ref each take a while, as a session on a computer out of reach and git do.
  let returned: () => void = () => {};
  if (c.spawn !== "plain" && c.pending === "save")
    vi.mocked(workspace.retireTaskWorktree).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          returned = () => resolve({ outcome: "removed", kept: null });
        }),
    );
  if (c.spawn !== "plain" && c.pending === "stop") {
    const { abort } = crewmate;
    crewmate.abort = (failure) => {
      crewmate.abort = abort;
      return new Promise((resolve) => {
        returned = () => resolve(abort(failure));
      });
    };
  }
  const opensBefore = vi.mocked(sessions.open).mock.calls.length;
  const spawned = supervisor.intake.commission({
    title: "Fix the flaky meter test",
    intent: intentOf("that is not a fix, try again with something smarter"),
    ...(previousId ? { shape: { escalate_from: tasks.get(previousId)?.key || previousId } } : {}),
  });
  const sweeping = c.sweep === "mid-spawn" ? supervisor.watch.sweepGates(Date.now()) : undefined;
  await tick();
  let other: string | undefined;
  let swept = false;
  if (c.sweep === "while-stopping") {
    // The ready query lists it after the spawned task: the same priority, filed later.
    vi.setSystemTime(Date.now() + 1_000);
    other = seedTask(tasks, {
      id: "other",
      title: "Ship the gauge",
      status: "queued",
      startPolicy: "when-ready",
    }).id;
    tasks.starts.recordGo(other, "captain", { text: "start it once it is ready" }, false);
    void supervisor.watch.sweepGates(Date.now()).then(() => {
      swept = true;
    });
    for (let turn = 0; turn < 20; turn++) await tick();
  }
  const otherOpens = other ? opensOf(other) : 0;
  if (previousId && vi.mocked(sessions.open).mock.calls.length - otherOpens > opensBefore)
    broken.push(
      "its crewmate opened before the rejected attempt had stopped and its work was saved",
    );
  if (other) {
    if (!swept) broken.push("the ready sweep waited for the rejected attempt to stop");
    if (tasks.get(other)?.status !== "active" || otherOpens !== 1)
      broken.push(
        `another ready task is ${tasks.get(other)?.status} with ${otherOpens} crewmates while the rejected attempt stops`,
      );
  }
  returned();
  const { taskId, started } = await spawned;
  await started;
  await sweeping;
  await tick();
  vi.setSystemTime(Date.now() + 60_000);
  await supervisor.watch.sweepGates(Date.now());
  await tick();

  const status = tasks.get(taskId)?.status;
  if (status !== "active") broken.push(`it never started (${status})`);
  if (opensOf(taskId) !== 1) broken.push(`its crewmate opened ${opensOf(taskId)} times`);
  const told = inbox
    .allFor(FIRSTMATE_RECIPIENT)
    .filter((row) => row.ref === taskId)
    .map((row) => (row.facts as { kind?: string }).kind);
  if (told.length) broken.push(`the first mate heard ${told.join(", ")}`);
  if (tasks.timeline(taskId).some((event) => event.text?.startsWith(AS_IS)))
    broken.push("Activity says its directions were skipped");
  if (previousId) {
    const previous = tasks.get(previousId);
    if (previous?.status !== "dropped" || previous.closedReason !== "superseded")
      broken.push(`the rejected attempt is ${previous?.status}/${previous?.closedReason}`);
  }
  await supervisor.disposeAll();
  return broken;
}

describe("a spawn is its own go, a stronger-model retry's included", () => {
  it(`holds in every one of the ${CASES.length} cases`, async () => {
    const failures: string[] = [];
    for (const c of CASES) {
      const broken = await run(c);
      if (broken.length)
        failures.push(
          `${c.spawn}${c.spawn === "plain" ? "" : ` (${c.pending} pending)`} / sweep ${c.sweep} / ${c.seat}: ${broken.join("; ")}`,
        );
    }
    expect(failures).toEqual([]);
  }, 120_000);
});
