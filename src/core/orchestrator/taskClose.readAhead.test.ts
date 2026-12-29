/**
 * A task's close waits for its read ahead (INF-17250): the close's own write
 * keeps where the task's time went, and the crewmate's sessions it reads for
 * that are taken in a slice at a time first. The wait comes before the close
 * changes anything, and a close that must record before anything yields has
 * it before its last look at what holds it.
 */
import type { TaskTime } from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import {
  HEAD,
  PR,
  type SettleWorld,
  settleWorld,
  TASK,
} from "../../../tests/helpers/settleHarness";

const DISCARDED = { status: "dropped", closedReason: "discarded" } as const;

/** Holds the close's read ahead until the test lets it go, and counts the close's own read. */
function heldReadAhead(world: SettleWorld) {
  let release: () => void = () => {};
  let fail: (caught: Error) => void = () => {};
  const wait = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  const seen = { ahead: 0, reads: 0 };
  world.tasks.keepTimeAtClose(
    (record): TaskTime => {
      seen.reads += 1;
      return { from: record.createdAt, to: record.closedAt ?? 0, open: false, lanes: [] };
    },
    () => {
      seen.ahead += 1;
      return wait;
    },
  );
  return { seen, release, fail };
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("a close's read ahead", () => {
  it("holds a discard before it stops or records anything", async () => {
    const world = settleWorld();
    const { seen, release } = heldReadAhead(world);
    const closing = world.settle.settleTask(TASK, "discard");
    await settled();
    expect(seen).toEqual({ ahead: 1, reads: 0 });
    expect(world.tasks.get(TASK)?.status).toBe("active");
    expect(world.log.filter((line) => line.includes("runtime"))).toEqual([]);

    release();
    await closing;
    expect(world.tasks.get(TASK)).toMatchObject(DISCARDED);
    expect(seen.reads).toBe(1);
  });

  it("never stops a close by failing", async () => {
    const world = settleWorld();
    const { fail } = heldReadAhead(world);
    const closing = world.settle.settleTask(TASK, "discard");
    fail(new Error("the sessions could not be read"));
    await closing;
    expect(world.tasks.get(TASK)).toMatchObject(DISCARDED);
  });

  it.each([
    { meanwhile: "nothing", ok: true, status: "done" },
    { meanwhile: "a question to the captain", ok: false, status: "active" },
  ])(
    "comes before the first mate's close looks at what holds it, with $meanwhile asked meanwhile",
    async ({ ok, status }) => {
      const world = settleWorld();
      world.live.pull = {
        number: PR,
        state: "closed",
        merged: true,
        mergedSha: "b".repeat(40),
        headSha: HEAD,
        base: "main",
        readiness: "clean",
      };
      const { seen, release } = heldReadAhead(world);
      const closing = world.done.close(TASK, {
        why: "finished",
        evidence: "The meter reads on time on the bench.",
      });
      await settled();
      expect(seen).toEqual({ ahead: 1, reads: 0 });
      expect(world.tasks.get(TASK)?.status).toBe("active");
      if (!ok)
        world.cards.emitCrewmateCard(
          TASK,
          {
            id: "which-scale",
            title: "Which scale should the meter use?",
            body: "<p>Two scales fit the readings.</p>",
            actions: [
              { id: "metric", label: "Metric", default: true },
              { id: "imperial", label: "Imperial" },
            ],
          },
          "Meter",
        );

      release();
      expect(await closing).toMatchObject({ ok });
      expect(world.tasks.get(TASK)?.status).toBe(status);
    },
  );
});
