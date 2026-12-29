import { describe, expect, it } from "vitest";
import { everyOrder, type OrderBound, type Step } from "./everyOrder";

type Actor = (step: () => Promise<void>, log: (what: string) => void) => Promise<void>;

/** Every order `everyOrder` ran, each as the list of steps the actors took in it. */
async function ordersOf(
  settle: OrderBound["settle"],
  actors: Record<string, Actor>,
): Promise<string[]> {
  const orders: string[] = [];
  await everyOrder({ switches: 3, ...(settle && { settle }) }, async (step: Step) => {
    const taken: string[] = [];
    await Promise.all(
      Object.entries(actors).map(([name, actor]) =>
        actor(
          () => step(name),
          (what) => taken.push(`${name}:${what}`),
        ),
      ),
    );
    orders.push(taken.join(" "));
  });
  return orders;
}

/** Several promise jobs deep, as an awaited chain of async calls is. */
const hops = async (count: number) => {
  for (let hop = 0; hop < count; hop++) await Promise.resolve();
};

describe("everyOrder's settle", () => {
  it("tries the same orders by promise jobs as by event-loop turns", async () => {
    let opened = () => {};
    const open = new Promise<void>((resolve) => {
      opened = resolve;
    });
    const actors: Record<string, Actor> = {
      first: async (step, log) => {
        for (const what of ["a", "b", "c"]) {
          await step();
          await hops(5);
          log(what);
        }
        opened();
      },
      second: async (step, log) => {
        await step();
        log("x");
        // Goes on only once the first has ended, a few jobs after its last step.
        await open;
        await step();
        await hops(3);
        log("y");
      },
    };
    const byTurns = await ordersOf(undefined, actors);
    expect(byTurns.length).toBeGreaterThan(3);
    expect(await ordersOf("microtasks", actors)).toEqual(byTurns);
  });

  it("still lets an actor waiting on the event loop come back", async () => {
    const actors: Record<string, Actor> = {
      first: async (step, log) => {
        await step();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setTimeout(resolve, 1));
        await step();
        log("after the wait");
      },
      second: async (step, log) => {
        await step();
        log("done");
      },
    };
    const orders = await ordersOf("microtasks", actors);
    expect(orders.length).toBeGreaterThan(0);
    for (const order of orders) expect(order).toContain("first:after the wait");
  });
});
