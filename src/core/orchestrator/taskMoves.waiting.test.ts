import { HERE, PLACE_SAID } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import type { AppMoveCheck } from "./computerMoves";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-16603's plan, part 3 (the captain's answer: "Yes, at its next safe
// pause, unless you named or kept its computer"): a move the app asks for a
// wait never lands mid-turn, says the wait and both computers when asked and
// when done, and leaves the task free to be moved by the app again.
describe("a move the app asks for a heavy run's wait (INF-16687, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  it("waits for the turn's end, then moves, saying how long the run waited and where", async () => {
    const h = await startedHere();
    // Start now named no computer, so the hours where the app moves it hold again.
    h.tasks.placement.setHoursWatch(h.taskId, { watched: true, startNow: true });
    let standing: Awaited<ReturnType<AppMoveCheck>>;
    h.supervisor.moves.checksAppMoves(async () => standing);
    h.tasks.placement.waitMoveAsked(h.taskId, { cpu: 4, memoryBytes: 8 * 1024 ** 3 });
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { waited: 47 },
    );
    expect(asked.ok).toBe(true);
    await h.supervisor.moves.driveComputerMoves();
    await Promise.all(h.supervisor.moves.operations());
    // The other computer would take it now, so only its running turn keeps it here.
    expect(h.tasks.get(h.taskId)?.deviceId ?? null).toBeNull();
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
      phase: "waiting",
      waited: 47,
    });

    standing = "unread";
    h.crewmate.finishPrompt();
    // With no current reading of that computer it waits, and says so.
    await vi.waitFor(async () => {
      await h.supervisor.moves.driveComputerMoves();
      expect(h.tasks.get(h.taskId)?.shape?.computer_move?.problem).toContain(
        "Kun's Mac mini did not answer",
      );
    }, REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.deviceId ?? null).toBeNull();
    standing = undefined;
    await vi.waitFor(async () => {
      await h.supervisor.moves.driveComputerMoves();
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);

    const lines = h.tasks.timeline(h.taskId).filter((event) => event.actor === "host");
    const askedLine = lines.find((event) => event.text.startsWith("Moves from"));
    const movedLine = lines.find((event) => event.text.startsWith("Moved from"));
    expect(askedLine?.text).toBe(
      `Moves from ${HERE.this} to Kun's Mac mini at its turn's end: its heavy run has waited 47 minutes in line on ${HERE.this}.`,
    );
    expect(movedLine?.text).toBe(
      `Moved from ${HERE.this} to Kun's Mac mini: its heavy run had waited 47 minutes in line on ${HERE.this}.`,
    );
    const shape = h.tasks.get(h.taskId)?.shape;
    expect(shape?.wait_move?.stays).toBeUndefined();
    expect(shape?.wait_move?.landed).toEqual(expect.any(Number));
    expect(shape?.hours_watch).toEqual({ watched: true });
    await h.supervisor.disposeAll();
  });

  // "this machine's automatic routing only takes work during those hours" and
  // "unless you named or kept its computer": both hold when the turn ends too.
  it.each([
    [
      "that computer's hours closed",
      "destination",
      { waited: 47 },
      "Kun's Mac mini could no longer take it",
      { m: "crewmateMoveRefusedNoLonger", a: { computer: "Kun's Mac mini" } },
    ],
    [
      "the task was kept",
      "kept",
      { waited: 47 },
      "The task was kept on",
      { m: "crewmateMoveRefusedKeptHere" },
    ],
    [
      "a move for the hours meets closed hours",
      "destination",
      { workHours: true },
      "Kun's Mac mini could no longer take it",
      { m: "crewmateMoveRefusedNoLonger", a: { computer: "Kun's Mac mini" } },
    ],
  ] as const)(
    "stays where it is when, before its turn ended, %s",
    async (_what, stopped, own, words, reason) => {
      const h = await startedHere();
      h.supervisor.moves.checksAppMoves(async () => stopped);
      const asked = await h.supervisor.moves.requestComputerMove(
        h.taskId,
        MINI,
        "firstmate",
        [],
        false,
        undefined,
        own,
      );
      expect(asked.ok).toBe(true);
      h.crewmate.finishPrompt();
      await vi.waitFor(async () => {
        await h.supervisor.moves.driveComputerMoves();
        expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
      }, REAL_GIT_WAIT);
      expect(h.tasks.get(h.taskId)?.deviceId ?? null).toBeNull();
      const line = h.tasks.timeline(h.taskId).find((event) => event.text.includes(words));
      // INF-17558: Activity words the reason in the window's language, inside the line.
      expect(line?.data?.said).toEqual({
        m: "crewmateMoveNotStarted",
        a: {
          to: { m: "recordMoveNamedComputer", a: { computer: "Kun's Mac mini" } },
          reason,
          from: PLACE_SAID.this,
        },
      });
      const told = h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished");
      expect(told.map(({ wake }) => wake.facts)).toEqual([
        expect.objectContaining("waited" in own ? { waited: true } : { hours: true }),
      ]);
      await h.supervisor.disposeAll();
    },
  );

  // docs/helper/stay-holder.md: a move that ends before its commit gives the
  // stay back, so the task's turns go on and the move can try again.
  it.each<[string, AppMoveCheck, unknown]>([
    [
      "has no current reading",
      async () => "unread",
      { m: "crewmateMoveNoReadingWaiting", a: { computer: "Kun's Mac mini" } },
    ],
    [
      "does not answer",
      () => Promise.reject(new Error("no answer within 30 seconds")),
      {
        m: "crewmateMoveNoAnswerWaiting",
        a: { computer: "Kun's Mac mini", error: "no answer within 30 seconds" },
      },
    ],
  ])(
    "lets the crewmate's turns go on while the computer it goes to %s",
    async (_what, check, said) => {
      const h = await startedHere();
      h.supervisor.moves.checksAppMoves(check);
      const own = { waited: 47 };
      expect(
        (
          await h.supervisor.moves.requestComputerMove(
            h.taskId,
            MINI,
            "firstmate",
            [],
            false,
            undefined,
            own,
          )
        ).ok,
      ).toBe(true);
      h.crewmate.finishPrompt();
      await vi.waitFor(
        () =>
          expect(h.tasks.get(h.taskId)?.shape?.computer_move?.problem).toContain(
            "Kun's Mac mini did not answer",
          ),
        REAL_GIT_WAIT,
      );
      await Promise.all(h.supervisor.moves.operations());

      expect(h.tasks.get(h.taskId)?.shape?.computer_move?.problemSaid).toEqual(said);
      expect(h.tasks.stays.hold(h.taskId).state).toBe("open");
      await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.");
      await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);

      h.supervisor.moves.checksAppMoves(async () => undefined);
      h.crewmate.finishPrompt();
      await vi.waitFor(async () => {
        await h.supervisor.moves.driveComputerMoves();
        expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      }, REAL_GIT_WAIT);
      await h.supervisor.disposeAll();
    },
  );

  it("keeps the task where it is, for later waits too, once the captain cancels it", async () => {
    const h = await startedHere();
    await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { waited: 47 },
    );
    expect((await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).ok).toBe(true);
    const record = h.tasks.get(h.taskId);
    expect(record?.shape?.computer_move).toBeUndefined();
    expect(record?.shape?.wait_move?.stays).toBeNull();
    await h.supervisor.disposeAll();
  });

  it("marks a task the captain moves as theirs to place", async () => {
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.shape?.wait_move?.stays).toBe(MINI);
    await h.supervisor.disposeAll();
  });
});
