import { describe, expect, it } from "vitest";
import { ContainerDriver } from "../../worker-environments/drivers/container/driver.ts";
import { nameOf } from "../../worker-environments/drivers/container/ledger.ts";
import { EnvironmentError, type EnvironmentSpec } from "../../worker-environments/lib/protocol.ts";
import { everyOrder } from "../helpers/everyOrder";
import { MemoryComputer } from "./memoryRuntime";

/**
 * The standard's rules 1, 3 and 4 (worker-environments/README.md, "The
 * driver"), which its approved plan asks to be checked across cases: create
 * is idempotent on the caller's id, destroy removes only its owner's, nothing
 * starts a destroyed id, and a field is refused rather than weakened.
 *
 * Bounded checks on the real driver. Each actor is a driver process of its
 * own; they share one runtime and one ledger, and wait before every
 * operation on either.
 */

const ID = "task-1";
const SPEC: EnvironmentSpec = { base: { image: "tools:1" }, labels: { owner: "mine" } };
const OTHER_SPEC: EnvironmentSpec = { ...SPEC, resources: { cpus: 1 } };
const OTHER_OWNER: EnvironmentSpec = { ...SPEC, labels: { owner: "theirs" } };
const WITH_SETUP: EnvironmentSpec = { ...SPEC, setup: ["make"] };

type Act = (driver: ContainerDriver, computer: MemoryComputer) => Promise<unknown>;
const create =
  (spec: EnvironmentSpec): Act =>
  (driver) =>
    driver.create(ID, spec);
const destroy =
  (owner: string): Act =>
  async (driver, computer) => {
    await driver.destroy(ID, owner);
    computer.events.push({ by: owner, did: "answered", handle: "" });
  };

/** Long enough for another actor's step to go first, so a driver that waits for one sees it move. */
const aTurn = async () => {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
};

type Ended = { value?: unknown; refusedAs?: string | undefined; kind?: string };

/** How an act ended. Anything but a failure of the standard's own shape breaks the check. */
async function ended(act: Promise<unknown>): Promise<Ended> {
  try {
    return { value: await act };
  } catch (error) {
    if (!(error instanceof EnvironmentError)) throw error;
    return { kind: error.failure.kind, refusedAs: error.failure.field };
  }
}

/** Starts beside the id under test, and must come through every order untouched. */
async function withNeighbours(): Promise<MemoryComputer> {
  const computer = new MemoryComputer();
  const driver = new ContainerDriver(computer.runtime("before"), computer.ledger());
  await driver.create("neighbour", SPEC);
  await driver.create("theirs", OTHER_OWNER);
  computer.events.length = 0;
  return computer;
}

function expectNeighbours(computer: MemoryComputer): void {
  for (const id of ["neighbour", "theirs"]) {
    expect(computer.containers.get(nameOf(id))?.running, id).toBe(true);
  }
}

/** Runs the acts at once, in every order with up to three switches of the turn. `before` runs ahead of them. */
function together(
  acts: Record<string, Act>,
  check: (computer: MemoryComputer, ends: Record<string, Ended>) => void | Promise<void>,
  before?: Act,
): Promise<number> {
  // The memory runtime and ledger answer through promises alone, so each choice can skip the event-loop
  // turn: the orders tried are the same, and the case stays inside its time on a busy computer.
  return everyOrder({ switches: 3, settle: "microtasks" }, async (step) => {
    const computer = await withNeighbours();
    await before?.(new ContainerDriver(computer.runtime("before"), computer.ledger()), computer);
    const entries = Object.entries(acts).map(async ([actor, act]) => {
      const wait = () => step(actor);
      const runtime = computer.runtime(actor, wait, { removing: wait });
      const driver = new ContainerDriver(runtime, computer.ledger(wait), aTurn);
      return [actor, await ended(act(driver, computer))] as const;
    });
    await check(computer, Object.fromEntries(await Promise.all(entries)));
    expectNeighbours(computer);
  });
}

const did = (computer: MemoryComputer, what: string) =>
  computer.events.filter((event) => event.did === what);

describe("the container driver, in every order", () => {
  it("gives two creates of one id one container and one answer", async () => {
    const orders = await together(
      { first: create(SPEC), second: create(SPEC) },
      (computer, { first, second }) => {
        expect(did(computer, "create")).toHaveLength(1);
        expect(first?.value).toMatchObject({ id: ID, owner: "mine", state: "ready" });
        expect(second?.value).toEqual(first?.value);
      },
    );
    expect(orders).toBeGreaterThan(1_000);
  });

  it("lets only one of two specs, or two owners, have an id", async () => {
    for (const other of [OTHER_SPEC, OTHER_OWNER]) {
      await together({ first: create(SPEC), second: create(other) }, (computer, ends) => {
        expect(did(computer, "create")).toHaveLength(1);
        const refusals = Object.values(ends).filter(({ refusedAs }) => refusedAs !== undefined);
        expect(refusals).toEqual([{ kind: "spec", refusedAs: "id" }]);
      });
    }
  });

  it("runs setup once when two processes create one id", async () => {
    await together(
      { first: create(WITH_SETUP), second: create(WITH_SETUP) },
      (computer, { first, second }) => {
        const answers = [first, second].filter((end) => end?.value !== undefined);
        // The one that finds setup running says to ask again, and never runs it too.
        expect(answers.length).toBeGreaterThan(0);
        // One command makes the workspace for each create, and one is the setup.
        expect(did(computer, "run").length).toBeLessThanOrEqual(3);
      },
    );
  });

  it("leaves nothing of an id destroyed while it was being created, and starts nothing after", async () => {
    await together({ first: create(SPEC), second: destroy("mine") }, async (computer, ends) => {
      expect(ends.second).toEqual({ value: undefined });
      expect(computer.containers.has(nameOf(ID))).toBe(false);
      const later = new ContainerDriver(computer.runtime("later"), computer.ledger());
      expect(await ended(later.create(ID, SPEC))).toEqual({ kind: "spec", refusedAs: "id" });
      const answered = computer.events.findIndex((event) => event.did === "answered");
      const after = computer.events.slice(answered).map((event) => event.did);
      expect(after).not.toContain("start");
      expect(after).not.toContain("run");
    });
  });

  it("removes one environment for two callers at once, and answers neither before it is gone", async () => {
    const list: Act = (driver) => driver.list("mine");
    for (const other of [destroy("mine"), list]) {
      await together(
        {
          first: async (driver, computer) => {
            await destroy("mine")(driver, computer);
            expect(computer.containers.has(nameOf(ID))).toBe(false);
          },
          second: other,
        },
        (computer, { first, second }) => {
          expect([first?.kind, second?.kind]).toEqual([undefined, undefined]);
          expect(did(computer, "remove")).toHaveLength(1);
        },
        create(SPEC),
      );
    }
  });

  it("starts a stopped environment again for its owner alone, and never one that was destroyed", async () => {
    const stop = (computer: MemoryComputer) => {
      const one = computer.containers.get(nameOf(ID));
      if (one) one.running = false;
    };
    const stopped: Act = async (driver, computer) => {
      await driver.create(ID, SPEC);
      stop(computer);
      computer.events.length = 0;
    };
    const start =
      (owner: string): Act =>
      (driver) =>
        driver.start(ID, owner);
    await together(
      { first: start("mine"), second: start("mine"), other: start("theirs") },
      (computer, { first, second, other }) => {
        expect([first?.value, second?.value]).toMatchObject([
          { state: "ready" },
          { state: "ready" },
        ]);
        expect(other?.refusedAs).toBe("owner");
        expect(did(computer, "create")).toEqual([]);
      },
      stopped,
    );
    await together(
      { first: start("mine"), second: destroy("mine") },
      (computer, { first, second }) => {
        expect(second).toEqual({ value: undefined });
        // A start the destroy overtook is told so, and not that the runtime failed.
        if (first?.value === undefined) expect(first).toEqual({ kind: "spec", refusedAs: "id" });
        expect(computer.containers.has(nameOf(ID))).toBe(false);
        const answered = computer.events.findIndex((event) => event.did === "answered");
        expect(computer.events.slice(answered).map((event) => event.did)).not.toContain("start");
      },
      stopped,
    );
  });

  it("removes nothing for a caller that is not the owner", async () => {
    await together(
      { first: create(SPEC), second: destroy("theirs") },
      (computer, { first, second }) => {
        // Whoever is first has the id. The other is refused, and removes nothing.
        expect([first, second].filter((end) => end?.refusedAs !== undefined)).toHaveLength(1);
        expect(did(computer, "remove")).toEqual([]);
        expect(computer.containers.has(nameOf(ID))).toBe(first?.refusedAs === undefined);
      },
    );
  });
});

/** Runs `act` in a driver process that is killed before its operation number `after`. */
async function killed(computer: MemoryComputer, act: Act, after: number): Promise<boolean> {
  let left = after;
  let cut = () => {};
  const dead = new Promise<"killed">((resolve) => {
    cut = () => resolve("killed");
  });
  const wait = (): Promise<void> => {
    if (left-- > 0) return Promise.resolve();
    cut();
    return new Promise(() => {});
  };
  const driver = new ContainerDriver(computer.runtime("killed", wait), computer.ledger(wait));
  return (await Promise.race([act(driver, computer), dead])) === "killed";
}

describe("the container driver, killed before any of its operations", () => {
  const fresh = (computer: MemoryComputer) =>
    new ContainerDriver(computer.runtime("next"), computer.ledger());

  /** Tries each point of `act` in turn, until it runs to its end. */
  async function everyCut(act: Act, check: (computer: MemoryComputer) => Promise<void>) {
    let cuts = 0;
    for (; ; cuts++) {
      const computer = await withNeighbours();
      const wasKilled = await killed(computer, act, cuts);
      await check(computer);
      expectNeighbours(computer);
      if (!wasKilled) break;
    }
    expect(cuts).toBeGreaterThan(3);
  }

  it("finishes the one container on the next create", async () => {
    await everyCut(create(SPEC), async (computer) => {
      expect(await fresh(computer).create(ID, SPEC)).toMatchObject({ id: ID, state: "ready" });
      expect(did(computer, "create")).toHaveLength(1);
      expect(did(computer, "start")).toHaveLength(1);
    });
  });

  it("removes what a cut create left, and never starts it", async () => {
    await everyCut(create(SPEC), async (computer) => {
      await fresh(computer).destroy(ID, "mine");
      const before = computer.events.length;
      expect(computer.containers.has(nameOf(ID))).toBe(false);
      expect(await ended(fresh(computer).create(ID, SPEC))).toEqual({
        kind: "spec",
        refusedAs: "id",
      });
      expect(computer.events).toHaveLength(before);
    });
  });

  it("finishes a cut destroy on the next destroy or list", async () => {
    for (const finish of [destroy("mine"), (driver: ContainerDriver) => driver.list("mine")]) {
      let marked = 0;
      await everyCut(
        async (driver, computer) => {
          await fresh(computer).create(ID, SPEC);
          await driver.destroy(ID, "mine");
        },
        async (computer) => {
          await finish(fresh(computer), computer);
          if (!computer.marks.has(`destroyed ${ID}`)) return;
          marked++;
          expect(computer.containers.has(nameOf(ID))).toBe(false);
        },
      );
      expect(marked).toBeGreaterThan(1);
    }
  });
});
