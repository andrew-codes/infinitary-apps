/**
 * Runs asynchronous code in every order its steps can take. Each step of the
 * code under test waits at `step`, and one waiting step is let through at a
 * time, so an order is a list of choices and every list is tried.
 */

/** Where an actor's code waits its turn. */
export type Step = (actor: string) => Promise<void>;

type Waiting = { actor: string; go: () => void };

export type OrderBound = {
  /** The most times the turn may pass from an actor that could still go on. */
  switches: number;
  /**
   * How long to let the actors run before the next choice. `turn`, the
   * default, waits one turn of the event loop, so timers and real I/O due by
   * then have run. `microtasks` waits only until the promise jobs queued so far
   * have all run, and a turn when no actor is waiting then: for code under test
   * that steps through promises alone, it tries the same orders without paying
   * an event-loop turn, and the system call that goes with it, for each step.
   */
  settle?: "turn" | "microtasks";
};

const aTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
/**
 * Node runs the ticks queued while promise jobs run only once no job is left,
 * jobs queued meanwhile included. The tick is queued from a job, never
 * directly: queued from a timer or from another tick, it would run first.
 */
const promiseJobsRun = () =>
  new Promise<void>((resolve) => queueMicrotask(() => process.nextTick(resolve)));

/**
 * `run` starts the actors, given a fresh `step`, and resolves when they have
 * all ended. It checks its own rule and throws where the rule breaks.
 * Answers how many orders ran.
 */
export async function everyOrder(
  { switches, settle = "turn" }: OrderBound,
  run: (step: Step) => Promise<void>,
): Promise<number> {
  let orders = 0;
  const prefixes: string[][] = [[]];
  for (let prefix = prefixes.pop(); prefix; prefix = prefixes.pop()) {
    orders++;
    const waiting: Waiting[] = [];
    const taken: string[] = [];
    let used = 0;
    let ended = false;
    const running = run((actor) => new Promise((go) => void waiting.push({ actor, go }))).finally(
      () => {
        ended = true;
      },
    );
    // Its failure is thrown below, after the loop that lets it go on.
    running.catch(() => {});
    for (;;) {
      await (settle === "microtasks" ? promiseJobsRun() : aTurn());
      if (settle === "microtasks" && waiting.length === 0 && !ended) await aTurn();
      if (ended) break;
      const last = taken.at(-1);
      const actors = [...new Set(waiting.map(({ actor }) => actor))];
      if (actors.length === 0) continue;
      const planned = prefix[taken.length];
      const stay = last !== undefined && actors.includes(last) ? last : actors[0];
      const chosen = planned ?? (stay as string);
      if (planned === undefined) {
        const costs = last !== undefined && actors.includes(last) ? 1 : 0;
        for (const other of actors) {
          if (other !== chosen && used + costs <= switches) prefixes.push([...taken, other]);
        }
      }
      if (last !== undefined && chosen !== last && actors.includes(last)) used++;
      taken.push(chosen);
      const at = waiting.findIndex(({ actor }) => actor === chosen);
      (waiting.splice(at, 1)[0] as Waiting).go();
    }
    try {
      await running;
    } catch (error) {
      throw new Error(`in the order ${taken.join(" ")}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  return orders;
}
