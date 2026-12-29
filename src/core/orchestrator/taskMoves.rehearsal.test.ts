import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, PLACE_SAID } from "@shared/deviceNames";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { keptLoadRunOf } from "../tasks/keptLoadRuns";
import { git } from "../workspace/git";
import type { LandingCheck } from "../workspace/landingRehearsal";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Intent: INF-15289's approved plan, part 2 (landing rehearsal): the computer a task moves
// to is asked again at the safe pause, before this Mac lets anything go. A refusal then
// leaves the conversation, the working copy and the task where they were, and the first
// mate hears the reason once. What that computer answers is placedMoveRehearsal.test.ts's;
// here it stands in as the order's answer. Keep the real-Git integration budget
// (docs/test-cohorts.md).
describe("a move whose rehearsal refuses at the safe pause (real git)", { timeout: 10_000 }, () => {
  const { startedHere } = computerMoveHome();

  it("lets nothing go, keeps the conversation here and wakes the first mate once with the reason", async () => {
    const rehearsal: { current: LandingCheck | Error } = { current: {} };
    const h = await startedHere({ rehearsal });
    const record = h.tasks.get(h.taskId);
    const head = await git(h.cwd, ["rev-parse", "HEAD"]);
    expect(
      (
        await h.supervisor.moves.requestComputerMove(
          h.taskId,
          MINI,
          "firstmate",
          [],
          false,
          "card-move-meter",
        )
      ).ok,
    ).toBe(true);
    const words =
      "The computer it moves to has 0.2 GB free where the task's working copy goes, and the task's work needs about 1.0 GB. The task moves there once that much is free.";
    const said = { m: "crewmateMoveRefusedSpace", a: { free: "0.2 GB", need: "1.0 GB" } };
    rehearsal.current = { refused: { kind: "space", text: words, said } };
    // A heavy run that waited in this Mac's line left it for the move, as the line reports it.
    const left = randomUUID();
    h.tasks.keepLoadRuns([
      {
        taskId: h.taskId,
        run: keptLoadRunOf(
          {
            id: left,
            taskId: h.taskId,
            how: "left",
            demand: { cpu: 2, memoryBytes: 1024 ** 3 },
            readings: 0,
            endedAgoMs: 0,
            waitedMs: 60_000,
            place: {},
          },
          null,
          Date.now(),
        ),
      },
    ]);

    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );

    expect(h.moveOut).not.toHaveBeenCalled();
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.opened).toEqual([]);
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    // Its run's place goes back to this Mac's line.
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([
      { id: left, due: RUNS_ON_THIS_MAC },
    ]);
    expect(await git(h.cwd, ["rev-parse", "HEAD"])).toBe(head);
    expect(readFileSync(join(h.cwd, "notes.md"), "utf8")).toBe("untracked notes\n");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `Its move to Kun's Mac mini did not start: ${words} It stays on ${HERE.this}.`,
    );
    // INF-17558: Activity words the reason in the window's language, inside the line.
    expect(h.tasks.timeline(h.taskId).map((event) => event.data?.said)).toContainEqual({
      m: "crewmateMoveNotStarted",
      a: {
        to: { m: "recordMoveNamedComputer", a: { computer: "Kun's Mac mini" } },
        reason: said,
        from: PLACE_SAID.this,
      },
    });
    const told = h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished");
    expect(told).toEqual([
      expect.objectContaining({
        ref: h.taskId,
        wake: {
          facts: expect.objectContaining({
            kind: "computer-move-unfinished",
            task: { id: h.taskId, key: record?.key, title: "Fix the meter" },
            from: HERE.this,
            to: "Kun's Mac mini",
            reason: words,
            card: "card-move-meter",
          }),
        },
      }),
    ]);
    // The conversation it kept here takes the next words.
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });

  // Intent: INF-15289's part 2 review: a computer that does not answer the rehearsal never
  // stands for a refusal. Asked, the asker hears it did not answer; at the pause the move
  // keeps waiting with nothing let go, and goes once that computer answers.
  const silent = () => new Error("Kun's Mac mini did not answer within 30 seconds");

  it("answers the asker that the computer did not answer, and records no move", async () => {
    const rehearsal: { current: LandingCheck | Error } = { current: silent() };
    const h = await startedHere({ rehearsal });

    const asked = await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "firstmate");

    expect(asked).toMatchObject({ ok: false });
    expect(asked.text).toContain(
      "Kun's Mac mini did not answer whether it can take the task (Kun's Mac mini did not answer within 30 seconds). Ask again once it answers.",
    );
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    expect(h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished")).toEqual(
      [],
    );
    await h.supervisor.disposeAll();
  });

  it("keeps the move waiting at the pause with nothing let go, and moves once the computer answers", async () => {
    const rehearsal: { current: LandingCheck | Error } = { current: {} };
    const h = await startedHere({ rehearsal });
    const head = await git(h.cwd, ["rev-parse", "HEAD"]);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "firstmate")).ok).toBe(
      true,
    );
    rehearsal.current = silent();

    h.crewmate.finishPrompt();
    await vi.waitFor(
      () =>
        expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
          phase: "waiting",
          problem:
            "Kun's Mac mini did not answer whether it can take the task (Kun's Mac mini did not answer within 30 seconds). The move waits and asks again.",
          problemSaid: {
            m: "crewmateMoveNoAnswerWaiting",
            a: {
              computer: "Kun's Mac mini",
              error: "Kun's Mac mini did not answer within 30 seconds",
            },
          },
        }),
      REAL_GIT_WAIT,
    );
    expect(h.moveOut).not.toHaveBeenCalled();
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(await git(h.cwd, ["rev-parse", "HEAD"])).toBe(head);
    expect(h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished")).toEqual(
      [],
    );

    rehearsal.current = {};
    await h.supervisor.moves.runComputerMove(h.taskId);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI), REAL_GIT_WAIT);
    expect(h.moveIn).toHaveBeenCalledTimes(1);
    await h.supervisor.disposeAll();
  });

  it("keeps the move waiting at the pause when that computer does not answer what it serves, never refusing it for want of an account", async () => {
    const servedFresh: { fails?: Error } = {};
    const h = await startedHere({ rehearsal: { current: {} }, servedFresh });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "firstmate")).ok).toBe(
      true,
    );
    servedFresh.fails = silent();

    h.crewmate.finishPrompt();
    await vi.waitFor(
      () =>
        expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
          phase: "waiting",
          problem:
            "Kun's Mac mini did not answer whether it can take the task (Kun's Mac mini did not answer within 30 seconds). The move waits and asks again.",
          problemSaid: {
            m: "crewmateMoveNoAnswerWaiting",
            a: {
              computer: "Kun's Mac mini",
              error: "Kun's Mac mini did not answer within 30 seconds",
            },
          },
        }),
      REAL_GIT_WAIT,
    );
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished")).toEqual(
      [],
    );
    await h.supervisor.disposeAll();
  });
});
