import { afterEach, describe, expect, it } from "vitest";
import { fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "./placedTasks";
import { SessionHost } from "./sessionHost";

/**
 * Formal verification, bounded check (INF-14680; the captain chose to "also
 * hold while background runs continue"): a computer that runs work says work
 * runs there exactly while a crewmate's own continuation, a command its shell
 * left running or a background task its client runs goes on.
 *
 * Every sequence of `BOUND` events runs on one real `SessionHost`, one after
 * the other, so each also starts from what the last one left; after every
 * event what it says is compared with what still runs by the events alone. A
 * prompt's turn, whose start and end the home orders, is in
 * `sessionHost.test.ts`.
 */
const BOUND = 4;
const TASK = "task-hull";
const suite = { id: "bybac1mss", description: "Run the long suite" };

let host: SessionHost | undefined;
afterEach(() => host?.close());

async function computer() {
  let shellRuns = 0;
  const factory = fakeSessionFactory("claude");
  const started = new SessionHost({
    tasks: new PlacedTasks(scratchDir("awake-helper-")),
    factories: { claude: factory },
    bind: async () => ({ backend: "claude", accountId: "test-account" }),
    ask: async () => ({}),
    runningJobCount: () => shellRuns,
  });
  host = started;
  await started.answer("inf:session:open", [
    {
      orderId: "open",
      task: TASK,
      spec: {
        binding: { backend: "claude" },
        thinking: { level: "off" },
        tools: [],
        appCommandTool: true,
        instructions: "Build the hull.",
      },
    },
  ]);
  const session = factory.sessions[0];
  if (!session) throw new Error("No conversation opened.");
  return {
    host: started,
    session,
    shell: (runs: number) => {
      shellRuns = runs;
      started.jobsChanged();
    },
  };
}

describe("a computer that runs work says work runs exactly while some does", () => {
  it(`in every order of ${BOUND} starts and ends of continuations and background runs`, async () => {
    const { host: at, session, shell } = await computer();
    let said: boolean | undefined;
    at.onWorking((working) => {
      said = working;
    });
    const runs = { continuation: false, shell: false, client: false };
    const events: Record<string, () => void> = {
      "continuation starts": () => {
        runs.continuation = true;
        session.emit({ type: "continuation_started" });
      },
      "continuation ends": () => {
        runs.continuation = false;
        session.emit({ type: "continuation_ended" });
      },
      "shell run starts": () => {
        runs.shell = true;
        shell(1);
      },
      "shell run ends": () => {
        runs.shell = false;
        shell(0);
      },
      "client run starts": () => {
        runs.client = true;
        session.emit({ type: "background_work_changed", count: 1, tasks: [suite] });
      },
      "client run ends": () => {
        runs.client = false;
        session.emit({ type: "background_work_changed", count: 0, tasks: [] });
      },
      "client ends": () => {
        runs.client = false;
        session.emit({ type: "background_work_changed", count: undefined });
      },
    };
    const names = Object.keys(events);
    expect(said).toBe(false);
    let cases = 0;
    let broken: string | undefined;
    for (let nth = 0; nth < names.length ** BOUND; nth += 1) {
      cases += 1;
      const order = Array.from(
        { length: BOUND },
        (_, at) => names[Math.floor(nth / names.length ** at) % names.length] as string,
      );
      for (const name of order) {
        events[name]?.();
        const want = runs.continuation || runs.shell || runs.client;
        if (said !== want) broken ??= `${order.join(", ")}: said ${said} after ${name}`;
      }
    }
    expect(broken).toBeUndefined();
    expect(cases).toBe(2401);
  });
});
