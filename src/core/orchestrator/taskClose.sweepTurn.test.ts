/**
 * The sweep a task's close ends with has an event-loop turn of its own
 * (INF-17250): the board update the close set off is due by then, and the
 * two in one turn were the longest stretches a close held the main thread.
 */
import { describe, expect, it } from "vitest";
import { settleWorld, TASK } from "../../../tests/helpers/settleHarness";

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("the sweep after a task's close", () => {
  it("waits for a turn of its own once the close is recorded, and ends the close", async () => {
    let turn: () => void = () => {};
    const sweeps: string[] = [];
    const world = settleWorld({
      swept: (state) => sweeps.push(state),
      ownTurn: () =>
        new Promise((resolve) => {
          turn = resolve;
        }),
    });
    let answered = false;
    const closing = world.settle.settleTask(TASK, "discard").then(() => {
      answered = true;
    });
    await settled();
    expect(world.tasks.get(TASK)?.status).toBe("dropped");
    expect(sweeps).toEqual([]);
    expect(answered).toBe(false);

    turn();
    await closing;
    expect(sweeps).toEqual(["dropped/none"]);
  });

  it("runs once for a merge, which has no folder of the app's own to bring up to date", async () => {
    const sweeps: string[] = [];
    const world = settleWorld({ swept: (state) => sweeps.push(state) });
    await world.settle.settleTask(TASK, "merge-pr", undefined, "captain");
    expect(world.tasks.get(TASK)?.status).toBe("done");
    expect(sweeps).toEqual(["done/none"]);
  });
});
