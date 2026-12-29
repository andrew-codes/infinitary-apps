import { HERE } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-14681, the captain's answer 3 on INF-14670's plan ("Move at its
// turn's end; pause if no computer may take it"), read from a computer's own
// work hours since INF-16603's plan: a move the app asks for the hours says
// so in Activity and keeps its quarter hour where it lands; a move the
// captain asks names the computer, so the hours stop.
describe("a move a computer's work hours ask (INF-14681, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  it("says the hours ended when asked and when moved, and keeps the quarter hour it moved in, unpaused, where it lands", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, {
      moved: 1,
      paused: { on: null, workHours: true, at: Date.now() },
    });
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { workHours: true },
    );
    expect(asked.ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);

    const lines = h.tasks
      .timeline(h.taskId)
      .filter((event) => event.actor === "host")
      .map((event) => event.text);
    expect(lines).toContain(
      `Moves from ${HERE.this} to Kun's Mac mini at its turn's end: the hours ${HERE.this} takes work the app sends it have ended.`,
    );
    expect(lines).toContain(
      `Moved from ${HERE.this} to Kun's Mac mini: the hours ${HERE.this} takes work the app sends it had ended.`,
    );
    expect(h.tasks.get(h.taskId)?.shape?.hours_watch).toEqual({ moved: 1 });
    await h.supervisor.disposeAll();
  });

  // The captain's answer on the review of INF-14681: "Cancel keeps it
  // there; the hours never move or pause it again".
  it("keeps a task whose hours move the captain cancels where it is until it closes", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, { moved: 1 });
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { workHours: true },
    );
    expect(asked.ok).toBe(true);
    expect((await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).ok).toBe(true);
    const record = h.tasks.get(h.taskId);
    expect(record?.shape?.computer_move).toBeUndefined();
    // As Start now does, so the next look at the closed hours leaves it.
    expect(record?.shape?.hours_watch).toEqual({ startNow: true });
    // And no later wait in line moves it off either.
    expect(record?.shape?.wait_move?.stays).toBeNull();
    expect(record?.deviceId ?? null).toBeNull();
    await h.supervisor.disposeAll();
  });

  it("drops what the hours kept of a task the captain moves", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, { moved: 1 });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.shape?.hours_watch).toBeUndefined();
    await h.supervisor.disposeAll();
  });
});
