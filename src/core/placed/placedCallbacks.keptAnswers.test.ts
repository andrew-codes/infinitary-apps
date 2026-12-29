import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  api,
  gate,
  holdingPlaces,
  model,
  placeAtHome,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { crewmatePlacedDir } from "../paths";
import { AppendLog } from "../storage/appendLog";
import { seedTask } from "../tasks/seedTask";
import { PlacedSession } from "./placedSession";

/**
 * A task that runs on a computer that runs work (`tests/helpers/placedWorld.ts`):
 * the answers, begun marks and places this Mac keeps for what its computer asks,
 * through a restart, a cut line, an unreadable file and a slow disk
 * (docs/helper/kept-answers-off-the-main-thread.md).
 * The callbacks themselves are in `placedCallbacks.test.ts`.
 */

// Integration budget as placedCallbacks.test.ts: real git on both sides.
vi.setConfig({ testTimeout: 10_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

describe("a task that runs on a computer that runs work", () => {
  // Intent: the captain's accepted INF-311 plan, window 1: the effect survives but its answer does not.
  it("does not repeat a begun change after a home restart without its answer (INF-312)", async () => {
    const at = await world();
    const slow = gate();
    model([{ held: slow.held, text: "Finished after recovery." }]);
    await at.start("t-begun");
    // The restart cuts a real held turn, not dispatch's initial idle state.
    await expect.poll(() => api.openRequests()).toBe(1);
    const request = { task: "t-begun", callId: "progress-cut", text: "Progress before the cut." };
    const dir = crewmatePlacedDir(at.home().paths, request.task);
    const progress = at.home().tasks.noteProgress.bind(at.home().tasks);
    const effect = vi.spyOn(at.home().tasks, "noteProgress").mockImplementation((...args) => {
      // The persisted mark is already readable at the effect's owner.
      expect(readFileSync(join(dir, "begun.jsonl"), "utf8")).toContain(
        JSON.stringify(request.callId),
      );
      return progress(...args);
    });
    await at.home().placed.answer(at.deviceId, "inf:work:progress", request);
    expect(effect).toHaveBeenCalledTimes(1);
    effect.mockRestore();
    expect(readFileSync(join(dir, "begun.jsonl"), "utf8")).toContain(
      JSON.stringify(request.callId),
    );
    expect(
      at
        .home()
        .tasks.timeline(request.task)
        .filter((event) => event.kind === "progress"),
    ).toHaveLength(1);
    // Model the exact cut: the change happened, but calls.jsonl never kept its answer.
    await at.restartHome(() => {
      writeFileSync(join(dir, "calls.jsonl"), "");
      // A report that began, but never answered, must not enter adoption's replay list.
      writeFileSync(
        join(dir, "begun.jsonl"),
        `${readFileSync(join(dir, "begun.jsonl"), "utf8")}\n${JSON.stringify("report-cut")}\n${JSON.stringify("card-cut")}\n${JSON.stringify("reply-cut")}\n`,
      );
    });
    await at.inReach(request.task);
    const home = at.home();
    const before = home.tasks
      .timeline(request.task)
      .filter((event) => event.kind === "progress").length;
    for (let repeat = 0; repeat < 2; repeat++)
      await expect(home.placed.answer(at.deviceId, "inf:work:progress", request)).rejects.toThrow(
        "stopped while recording your progress",
      );
    expect(
      home.tasks.timeline(request.task).filter((event) => event.kind === "progress"),
    ).toHaveLength(before);
    const kept = readFileSync(join(dir, "calls.jsonl"), "utf8");
    expect(kept.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(kept)).toMatchObject({
      callId: request.callId,
      error: expect.stringContaining("Read your task with infinitary-task-axi tasks"),
    });
    expect(JSON.parse(kept).report).toBeUndefined();
    expect(JSON.parse(kept).error).toContain(
      "Read your task with infinitary-task-axi tasks before continuing",
    );
    expect(JSON.parse(kept).error).not.toContain("timeline with infinitary-task-axi tasks");
    expect(JSON.parse(kept).error).not.toMatch(/inf:work:|the destination/);
    await expect(
      home.placed.answer(at.deviceId, "inf:work:report", {
        task: request.task,
        callId: "report-cut",
        text: "Must not replay this report.",
      }),
    ).rejects.toThrow("the report may already be recorded");
    await expect(
      home.placed.answer(at.deviceId, "inf:work:card", {
        task: request.task,
        callId: "card-cut",
        card: {
          title: "Recovery check",
          body: "<p>Check before showing it again.</p>",
          actions: [],
        },
      }),
    ).rejects.toThrow("stopped while showing this card, so it may already be up");
    await expect(
      home.placed.answer(at.deviceId, "inf:work:reply", {
        task: request.task,
        callId: "reply-cut",
        cardId: "card-t-begun",
        text: "Already posted?",
      }),
    ).rejects.toThrow("cannot confirm whether the reply was posted");
    // Reads still run on another ask, rather than acquiring a begun mark.
    const read = { task: request.task, callId: "read-cut", input: {} };
    await home.placed.answer(at.deviceId, "inf:work:tasks", read);
    expect(readFileSync(join(dir, "begun.jsonl"), "utf8")).not.toContain("read-cut");
    expect(home.tasks.get(request.task)?.outcome).toBeNull();
    slow.open();
    // Idle can also describe adoption; the saved outcome witnesses this turn's completion.
    await expect.poll(() => home.tasks.get(request.task)?.outcome).toBe("Finished after recovery.");
    expect(home.tasks.get(request.task)?.activity).toBe("idle");
    console.info("Window 1 recovery:", kept.trim(), "progress count unchanged:", before);
  });

  it("leaves no begun mark when the task conversation is not ready (INF-312)", async () => {
    const at = await world();
    const home = at.home();
    seedTask(home.tasks, {
      id: "t-not-ready",
      title: "Not open",
      status: "running",
      deviceId: at.deviceId,
    });
    await expect(
      home.placed.answer(at.deviceId, "inf:work:progress", {
        task: "t-not-ready",
        callId: "not-ready",
        text: "Not yet.",
      }),
    ).rejects.toThrow("not open");
    expect(existsSync(join(crewmatePlacedDir(home.paths, "t-not-ready"), "begun.jsonl"))).toBe(
      false,
    );
  });

  // Intent: guardrail before the placedSessions.ts split (INF-2625's plan): a
  // quit can cut the last line of the kept answers and of the begun marks;
  // after the restart every whole line still holds, and the cut call, never
  // begun, is done once when asked again. The bug INF-2729 fixed: its answer,
  // kept after the cut, still holds across the next restart.
  it("reads past a last line a quit cut short in the kept answers and the begun marks", async () => {
    const at = await world();
    const slow = gate();
    model([{ held: slow.held, text: "Finished after the cut." }]);
    await at.start("t-torn");
    await expect.poll(() => api.openRequests()).toBe(1);
    const dir = crewmatePlacedDir(at.home().paths, "t-torn");
    const kept = { task: "t-torn", callId: "progress-kept", text: "Kept before the quit." };
    const cut = { task: "t-torn", callId: "progress-cut", text: "Cut by the quit." };
    const answered = await at.home().placed.answer(at.deviceId, "inf:work:progress", kept);
    const progress = () =>
      at
        .home()
        .tasks.timeline("t-torn")
        .filter((event) => event.kind === "progress");
    expect(progress()).toHaveLength(1);
    await at.restartHome(() => {
      writeFileSync(
        join(dir, "calls.jsonl"),
        `${readFileSync(join(dir, "calls.jsonl"), "utf8")}{"callId":"progress-cut","chann`,
      );
      writeFileSync(
        join(dir, "begun.jsonl"),
        `${readFileSync(join(dir, "begun.jsonl"), "utf8")}"progress-c`,
      );
    });
    await at.inReach("t-torn");
    const home = at.home();
    await expect(home.placed.answer(at.deviceId, "inf:work:progress", kept)).resolves.toEqual(
      answered,
    );
    expect(progress()).toHaveLength(1);
    // The cut one was never begun: done now, once, however often it is asked.
    for (let repeat = 0; repeat < 2; repeat++)
      await expect(home.placed.answer(at.deviceId, "inf:work:progress", cut)).resolves.toEqual(
        answered,
      );
    expect(progress()).toHaveLength(2);
    await at.restartHome();
    await at.inReach("t-torn");
    await expect(at.home().placed.answer(at.deviceId, "inf:work:progress", cut)).resolves.toEqual(
      answered,
    );
    expect(progress()).toHaveLength(2);
    slow.open();
  });

  // INF-6032: kept answers the home could not read were read as none, so a
  // change asked again was refused as cut short, and that refusal was kept
  // over its answer once they could be read again.
  it("fails a call asked again while its kept answers cannot be read, and answers it once they can", async () => {
    const at = await world();
    const slow = gate();
    model([{ held: slow.held, text: "Finished after the failed read." }]);
    await at.start("t-unread");
    await expect.poll(() => api.openRequests()).toBe(1);
    const calls = join(crewmatePlacedDir(at.home().paths, "t-unread"), "calls.jsonl");
    const request = { task: "t-unread", callId: "progress-kept", text: "Kept before the quit." };
    const answered = await at.home().placed.answer(at.deviceId, "inf:work:progress", request);
    const progress = () =>
      at
        .home()
        .tasks.timeline("t-unread")
        .filter((event) => event.kind === "progress");
    expect(progress()).toHaveLength(1);
    // A folder where the file belongs cannot be read on macOS, Linux or Windows.
    await at.restartHome(() => {
      renameSync(calls, `${calls}.aside`);
      mkdirSync(calls);
    });
    await at.inReach("t-unread");
    const home = at.home();
    for (let repeat = 0; repeat < 2; repeat++)
      await expect(home.placed.answer(at.deviceId, "inf:work:progress", request)).rejects.toThrow(
        "EISDIR: illegal operation on a directory, read",
      );
    expect(progress()).toHaveLength(1);
    rmSync(calls, { recursive: true });
    renameSync(`${calls}.aside`, calls);
    await expect(home.placed.answer(at.deviceId, "inf:work:progress", request)).resolves.toEqual(
      answered,
    );
    expect(progress()).toHaveLength(1);
    expect(readFileSync(calls, "utf8").trim().split("\n")).toHaveLength(1);
    slow.open();
  });

  // INF-18706: a change's begun mark waits for the disk off the main thread,
  // where the turn goes on sending (docs/helper/kept-answers-off-the-main-thread.md): what
  // happened after the change was asked is still heard after it.
  // The wait for its answers' file to be read again, once words were cleared from it, is the same.
  it.each([
    "begun mark still waits for the disk",
    "answers' file is still being read again",
  ] as const)("takes the turn's next events only after a change whose %s", async (waits) => {
    const at = await world();
    const slow = gate();
    const disk = gate();
    onTestFinished(() => {
      disk.open();
      vi.restoreAllMocks();
    });
    model([{ held: slow.held, text: "Finished while the mark waited." }]);
    await at.start("t-marked");
    await expect.poll(() => api.openRequests()).toBe(1);
    const home = at.home();
    const appendAway = AppendLog.prototype.appendAway;
    vi.spyOn(AppendLog.prototype, "appendAway").mockImplementation(async function (
      this: AppendLog,
      values,
    ) {
      if (waits === "begun mark still waits for the disk" && this.file.endsWith("begun.jsonl"))
        await disk.held;
      return appendAway.call(this, values);
    });
    if (waits === "answers' file is still being read again") {
      const { outlines } = AppendLog.prototype;
      vi.spyOn(AppendLog.prototype, "outlines").mockImplementation(async function (
        this: AppendLog,
        ...asked
      ) {
        await disk.held;
        return outlines.apply(this, asked);
      });
      await home.placed.legacyBrowserGrant("t-marked").rewriteCalls(async () => 1);
    }
    const order: string[] = [];
    const noteProgress = home.tasks.noteProgress.bind(home.tasks);
    vi.spyOn(home.tasks, "noteProgress").mockImplementation((...args) => {
      order.push("progress");
      return noteProgress(...args);
    });
    const take = PlacedSession.prototype.take;
    vi.spyOn(PlacedSession.prototype, "take").mockImplementation(function (
      this: PlacedSession,
      event,
    ) {
      order.push(event.type);
      return take.call(this, event);
    });
    const answered = home.placed.answer(at.deviceId, "inf:work:progress", {
      task: "t-marked",
      callId: "progress-marked",
      text: "Asked before the turn went on.",
    });
    const asks = vi.spyOn(home.placed, "answer");
    slow.open();
    await expect
      .poll(() => asks.mock.calls.some(([, channel]) => channel === "inf:work:events"))
      .toBe(true);
    // Time for the home to take that batch, were it not waiting for the mark.
    for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual([]);
    disk.open();
    await answered;
    await expect.poll(() => home.tasks.get("t-marked")?.activity).toBe("idle");
    expect(order[0]).toBe("progress");
    expect(order).toContain("turn_ended");
  });

  // INF-18729: the place is saved off the main thread, and that computer lets go of
  // each event it is told is kept (docs/helper/kept-answers-off-the-main-thread.md), so
  // one told before the place is in the file would be lost to a restart here.
  it("tells the computer a turn's events are kept only once the home's place is in its file", async () => {
    const at = await world();
    const slow = gate();
    model([{ held: slow.held, text: "Made the footer blue." }]);
    await at.start("t-kept");
    await expect.poll(() => api.openRequests()).toBe(1);
    const home = at.home();
    const disk = holdingPlaces();
    const told: { kept: number; onFile: number }[] = [];
    const answer = home.placed.answer.bind(home.placed);
    const answers = vi.spyOn(home.placed, "answer").mockImplementation((async (
      deviceId,
      channel,
      request,
    ) => {
      const answered = await answer(deviceId, channel, request);
      if (channel === "inf:work:events")
        told.push({
          kept: (answered as { kept: number }).kept,
          onFile: placeAtHome(home, "t-kept").kept,
        });
      return answered;
    }) as typeof home.placed.answer);
    onTestFinished(() => answers.mockRestore());
    slow.open();
    await expect.poll(() => disk.asked()).toBeGreaterThan(0);
    // Time for the home to answer that turn's end, were it not waiting for the place.
    for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
    expect(told.filter(({ kept, onFile }) => kept > onFile)).toEqual([]);
    disk.open();
    await expect.poll(() => told.some(({ kept }) => kept > 0)).toBe(true);
    expect(told.filter(({ kept, onFile }) => kept > onFile)).toEqual([]);
  });

  // A kept answer's sync to disk waits off the main thread (docs/helper.md,
  // "Work requests"): a call asked again meanwhile is answered only once the
  // first ask's answer is kept, never from the callback before it.
  it("answers a call asked again while its first answer is kept only after the first ask", async () => {
    const at = await world();
    const slow = gate();
    model([{ held: slow.held, text: "Finished after the repeat." }]);
    await at.start("t-repeat");
    await expect.poll(() => api.openRequests()).toBe(1);
    const home = at.home();
    const request = { task: "t-repeat", callId: "progress-twice", text: "Asked twice at once." };
    const settled: string[] = [];
    const ask = (name: string) =>
      home.placed.answer(at.deviceId, "inf:work:progress", request).then((answer) => {
        settled.push(name);
        return answer;
      });
    const [first, again] = await Promise.all([ask("first"), ask("again")]);
    expect(again).toEqual(first);
    expect(settled).toEqual(["first", "again"]);
    expect(
      home.tasks.timeline("t-repeat").filter((event) => event.kind === "progress"),
    ).toHaveLength(1);
    slow.open();
  });
});
